//! Recovery only. Capture the original values once, before the first Windows write.
//! A checkpoint means "already verified". Never replay it on a later settings retry.
use super::{
    dacl_backup_file, marker_file, paths, safeboot_key, to_wide, BA_DENY_MASK, READ_CONTROL,
    SERVICE_NAME, WRITE_DAC,
};
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};
use windows::{
    core::{PCWSTR, PWSTR},
    Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND},
        Security::{DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR},
        System::{Registry::*, Services::*},
    },
};

const GROUPS: [&str; 2] = ["Minimal", "Network"];
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
enum Entry {
    Missing,
    NoDefault,
    Value(u32, Vec<u8>),
}

#[derive(Serialize, Deserialize)]
struct Journal {
    version: u8,
    descriptor: Vec<u8>,
    start: u32,
    entries: [Entry; 2],
    done: [bool; 4],
}

fn file() -> PathBuf {
    paths::data_dir().join("removal-recovery.json")
}
pub(super) fn pending() -> bool {
    [
        file(),
        marker_file(),
        dacl_backup_file(),
        marker_file().with_extension("review"),
    ]
    .iter()
    .any(|p| p.try_exists().unwrap_or(true))
}
fn remove(p: &Path) -> Result<()> {
    match fs::remove_file(p) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        result => Ok(result?),
    }
}
impl Journal {
    fn save(&self, path: &Path) -> Result<()> {
        let tmp = path.with_extension("json.tmp");
        let mut f = fs::File::create(&tmp)?;
        f.write_all(&serde_json::to_vec(self)?)?;
        f.sync_all()?;
        drop(f);
        fs::rename(tmp, path)?;
        Ok(())
    }
    fn load(path: &Path) -> Result<Self> {
        let j: Self = serde_json::from_slice(&fs::read(path)?)?;
        ensure!(
            j.version == 1 && (2..=4).contains(&j.start),
            "invalid recovery record"
        );
        acl(&j.descriptor)?;
        Ok(j)
    }
}

// Keep the existing DACL backup point. Never take a second baseline from a
// partially modified installation or reuse a backup from the previous draft.
pub(super) fn backup(svc: SC_HANDLE, descriptor: &[u8]) -> Result<()> {
    let path = file();
    if path.try_exists()? {
        let j = Journal::load(&path)?;
        ensure!(!j.done.contains(&true), "recovery is in progress");
        return Ok(());
    }
    ensure!(
        !pending(),
        "legacy backup needs review before a fresh baseline can be recorded"
    );
    acl(descriptor)?;
    let start = read_start(svc)?;
    ensure!((2..=4).contains(&start), "unsupported original start type");
    Journal {
        version: 1,
        descriptor: descriptor.to_vec(),
        start,
        entries: [read_entry(0)?, read_entry(1)?],
        done: [false; 4],
    }
    .save(&path)
}

// Compare the ACEs, ignoring unused space after the last ACE. Only restore a
// descriptor when removing exactly the draft's extra ACE yields the saved ACL.
fn acl(sd: &[u8]) -> Result<Vec<&[u8]>> {
    use windows::Wdk::System::SystemServices::RtlValidRelativeSecurityDescriptor;
    ensure!((20..=8192).contains(&sd.len()), "invalid descriptor length");
    let mut aligned = vec![0u32; sd.len().div_ceil(4)];
    unsafe {
        std::ptr::copy_nonoverlapping(sd.as_ptr(), aligned.as_mut_ptr().cast(), sd.len());
        ensure!(
            RtlValidRelativeSecurityDescriptor(
                PSECURITY_DESCRIPTOR(aligned.as_mut_ptr().cast()),
                sd.len() as u32,
                DACL_SECURITY_INFORMATION.0
            )
            .as_bool(),
            "invalid saved descriptor"
        );
    }
    let offset = u32::from_le_bytes(sd[16..20].try_into()?) as usize;
    ensure!(offset >= 20 && offset <= sd.len() - 8, "missing DACL");
    let a = &sd[offset..];
    let mut rest = &a[8..];
    let mut entries = Vec::new();
    for _ in 0..u16::from_le_bytes([a[4], a[5]]) {
        ensure!(rest.len() >= 4, "truncated ACE");
        let size = u16::from_le_bytes([rest[2], rest[3]]) as usize;
        ensure!(size >= 4 && size <= rest.len(), "invalid ACE length");
        entries.push(&rest[..size]);
        rest = &rest[size..];
    }
    Ok(entries)
}
fn needs_restore(saved: &[u8], current: &[u8]) -> Result<bool> {
    let old = acl(saved)?;
    let now = acl(current)?;
    if now == old {
        return Ok(false);
    }
    let (first, remaining) = now.split_first().context("current DACL changed")?;
    ensure!(
        remaining == old
            && first.len() == 24
            && first[..4] == [1, 0, 24, 0]
            && first[4..8] == BA_DENY_MASK.to_le_bytes()
            && first[8..] == [1, 2, 0, 0, 0, 0, 0, 5, 32, 0, 0, 0, 32, 2, 0, 0],
        "service permissions changed independently; preserving current permissions"
    );
    Ok(true)
}

trait Restore {
    fn permissions(&mut self, saved: &[u8]) -> Result<()>;
    fn startup(&mut self, start: u32) -> Result<()>;
    fn registry(&mut self, index: usize, entry: &Entry) -> Result<()>;
}
fn replay(path: &Path, marker: &Path, legacy: &Path, os: &mut impl Restore) -> Result<()> {
    if !path.try_exists()? {
        ensure!(
            !marker.with_extension("review").try_exists()?,
            "previous version did not save startup or Safe Mode settings; manual review required"
        );
        if legacy.try_exists()? {
            let saved = fs::read(legacy)?;
            acl(&saved)?;
            os.permissions(&saved)?;
            // A legacy backup has no startup or registry history. Keep the
            // evidence for manual review but never replay this DACL again.
            fs::rename(legacy, marker.with_extension("review"))?;
        }
        ensure!(
            !marker.try_exists()? && !marker.with_extension("review").try_exists()?,
            "previous version did not save startup or Safe Mode settings; manual review required"
        );
        return Ok(());
    }
    ensure!(
        !legacy.try_exists()? && !marker.with_extension("review").try_exists()?,
        "conflicting recovery records; manual review required"
    );
    let mut j = Journal::load(path)?;
    let mut errors = Vec::new();
    for i in 0..4 {
        if j.done[i] {
            continue;
        }
        let result = match i {
            0 => os.permissions(&j.descriptor),
            1 => os.startup(j.start),
            _ => os.registry(i - 2, &j.entries[i - 2]),
        };
        match result {
            Ok(()) => {
                j.done[i] = true;
                j.save(path)?;
            }
            Err(e) => errors.push(format!(
                "{}: {e:#}",
                ["permissions", "startup", "Minimal", "Network"][i]
            )),
        }
    }
    ensure!(errors.is_empty(), "{}", errors.join(", "));
    remove(marker)?;
    remove(path)
}
pub(super) fn undo() -> Result<()> {
    replay(&file(), &marker_file(), &dacl_backup_file(), &mut Windows)
}

struct Handle(SC_HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseServiceHandle(self.0);
        }
    }
}
fn open(access: u32) -> Result<Handle> {
    let name = to_wide(SERVICE_NAME);
    unsafe {
        let scm = Handle(OpenSCManagerW(None, None, SC_MANAGER_CONNECT)?);
        Ok(Handle(OpenServiceW(scm.0, PCWSTR(name.as_ptr()), access)?))
    }
}
fn read_start(svc: SC_HANDLE) -> Result<u32> {
    let mut buf = [0usize; 8192 / std::mem::size_of::<usize>()];
    let mut needed = 0;
    let cfg = buf.as_mut_ptr().cast::<QUERY_SERVICE_CONFIGW>();
    unsafe {
        QueryServiceConfigW(svc, Some(cfg), 8192, &mut needed)?;
        Ok((*cfg).dwStartType.0)
    }
}
fn read_sd(svc: SC_HANDLE) -> Result<Vec<u8>> {
    let mut buf = vec![0u8; 8192];
    let mut len = 0;
    unsafe {
        QueryServiceObjectSecurity(
            svc,
            DACL_SECURITY_INFORMATION.0,
            PSECURITY_DESCRIPTOR(buf.as_mut_ptr().cast()),
            8192,
            &mut len,
        )?;
    }
    // The size out-parameter is only required on insufficient buffer.
    let actual = unsafe {
        windows::Win32::Security::GetSecurityDescriptorLength(PSECURITY_DESCRIPTOR(
            buf.as_mut_ptr().cast(),
        ))
    };
    ensure!(
        actual > 0 && actual as usize <= buf.len(),
        "invalid service descriptor length"
    );
    buf.truncate(actual as usize);
    Ok(buf)
}

struct Key(HKEY);
impl Drop for Key {
    fn drop(&mut self) {
        unsafe {
            let _ = RegCloseKey(self.0);
        }
    }
}
fn reg_path(i: usize) -> Vec<u16> {
    to_wide(
        safeboot_key(GROUPS[i])
            .strip_prefix(r"HKLM\")
            .expect("fixed HKLM path"),
    )
}
fn key(i: usize, access: REG_SAM_FLAGS) -> Result<Option<Key>> {
    let mut k = HKEY::default();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            PCWSTR(reg_path(i).as_ptr()),
            0,
            access,
            &mut k,
        )
    };
    if status == ERROR_FILE_NOT_FOUND || status == ERROR_PATH_NOT_FOUND {
        return Ok(None);
    }
    status.ok()?;
    Ok(Some(Key(k)))
}
fn read_entry(i: usize) -> Result<Entry> {
    let Some(k) = key(i, KEY_QUERY_VALUE)? else {
        return Ok(Entry::Missing);
    };
    let mut ty = REG_VALUE_TYPE::default();
    let mut len = 0;
    unsafe {
        let status = RegQueryValueExW(k.0, None, None, Some(&mut ty), None, Some(&mut len));
        if status == ERROR_FILE_NOT_FOUND {
            return Ok(Entry::NoDefault);
        }
        status.ok()?;
        ensure!(len <= 1024 * 1024, "oversized registry value");
        let mut data = vec![0u8; len as usize];
        RegQueryValueExW(
            k.0,
            None,
            None,
            Some(&mut ty),
            Some(data.as_mut_ptr()),
            Some(&mut len),
        )
        .ok()?;
        data.truncate(len as usize);
        Ok(Entry::Value(ty.0, data))
    }
}
fn is_draft_value(entry: &Entry) -> bool {
    let expected = "Service"
        .encode_utf16()
        .chain(std::iter::once(0))
        .flat_map(u16::to_le_bytes)
        .collect();
    *entry == Entry::Value(REG_SZ.0, expected)
}

struct Windows;
impl Restore for Windows {
    fn permissions(&mut self, saved: &[u8]) -> Result<()> {
        let svc = open(READ_CONTROL)?;
        if !needs_restore(saved, &read_sd(svc.0)?)? {
            return Ok(());
        }
        let writer = open(WRITE_DAC)?;
        if !needs_restore(saved, &read_sd(svc.0)?)? {
            return Ok(());
        }
        let mut bytes = saved.to_vec();
        unsafe {
            SetServiceObjectSecurity(
                writer.0,
                DACL_SECURITY_INFORMATION,
                PSECURITY_DESCRIPTOR(bytes.as_mut_ptr().cast()),
            )?;
        }
        ensure!(
            !needs_restore(saved, &read_sd(svc.0)?)?,
            "permission verification failed"
        );
        Ok(())
    }
    fn startup(&mut self, start: u32) -> Result<()> {
        let svc = open(SERVICE_QUERY_CONFIG)?;
        let current = read_start(svc.0)?;
        if current == start {
            return Ok(());
        }
        ensure!(
            current == SERVICE_AUTO_START.0,
            "startup changed independently"
        );
        let writer = open(SERVICE_CHANGE_CONFIG)?;
        ensure!(
            read_start(svc.0)? == current,
            "startup changed during cleanup"
        );
        unsafe {
            ChangeServiceConfigW(
                writer.0,
                ENUM_SERVICE_TYPE(SERVICE_NO_CHANGE),
                SERVICE_START_TYPE(start),
                SERVICE_ERROR(SERVICE_NO_CHANGE),
                None,
                None,
                None,
                None,
                None,
                None,
                None,
            )?;
        }
        ensure!(read_start(svc.0)? == start, "startup verification failed");
        Ok(())
    }
    fn registry(&mut self, i: usize, original: &Entry) -> Result<()> {
        let current = read_entry(i)?;
        if &current == original {
            return Ok(());
        }
        ensure!(
            is_draft_value(&current),
            "registry value changed independently"
        );
        let k = key(i, KEY_QUERY_VALUE | KEY_SET_VALUE)?.context("key disappeared")?;
        ensure!(
            read_entry(i)? == current,
            "registry value changed during cleanup"
        );
        unsafe {
            match original {
                Entry::Value(ty, data) => {
                    RegSetValueExW(k.0, None, 0, REG_VALUE_TYPE(*ty), Some(data)).ok()?
                }
                Entry::NoDefault => RegDeleteValueW(k.0, None).ok()?,
                Entry::Missing => {
                    let (mut children, mut values) = (0, 0);
                    RegQueryInfoKeyW(
                        k.0,
                        PWSTR::null(),
                        None,
                        None,
                        Some(&mut children),
                        None,
                        None,
                        Some(&mut values),
                        None,
                        None,
                        None,
                        None,
                    )
                    .ok()?;
                    ensure!(children == 0 && values == 1, "key has unrelated contents");
                    RegDeleteKeyW(HKEY_LOCAL_MACHINE, PCWSTR(reg_path(i).as_ptr())).ok()?;
                }
            }
        }
        drop(k);
        ensure!(&read_entry(i)? == original, "registry verification failed");
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[derive(Default)]
    struct Fake {
        calls: [usize; 4],
        fail: Option<usize>,
        start: u32,
        entries: [Option<Entry>; 2],
    }
    impl Fake {
        fn step(&mut self, i: usize) -> Result<()> {
            self.calls[i] += 1;
            ensure!(self.fail != Some(i), "injected failure");
            Ok(())
        }
    }
    impl Restore for Fake {
        fn permissions(&mut self, saved: &[u8]) -> Result<()> {
            acl(saved)?;
            self.step(0)
        }
        fn startup(&mut self, start: u32) -> Result<()> {
            self.step(1)?;
            self.start = start;
            Ok(())
        }
        fn registry(&mut self, i: usize, e: &Entry) -> Result<()> {
            self.step(i + 2)?;
            self.entries[i] = Some(e.clone());
            Ok(())
        }
    }
    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "recovery-{}-{:?}",
                std::process::id(),
                std::thread::current().id()
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn run(&self, os: &mut Fake) -> Result<()> {
            replay(
                &self.0.join("journal"),
                &self.0.join("marker"),
                &self.0.join("legacy"),
                os,
            )
        }
        fn seed(&self, start: u32, entries: [Entry; 2]) {
            Journal {
                version: 1,
                descriptor: descriptor(),
                start,
                entries,
                done: [false; 4],
            }
            .save(&self.0.join("journal"))
            .unwrap();
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            for name in [
                "journal",
                "journal.json.tmp",
                "marker",
                "legacy",
                "marker.review",
            ] {
                let _ = remove(&self.0.join(name));
            }
            let _ = fs::remove_dir(&self.0);
        }
    }
    fn descriptor() -> Vec<u8> {
        // Self-relative SECURITY_DESCRIPTOR with an empty DACL, in memory only.
        vec![
            1, 0, 4, 128, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 20, 0, 0, 0, 2, 0, 8, 0, 0, 0, 0, 0,
        ]
    }
    #[test]
    fn preserve_different_registry_types_and_bytes() {
        let bytes: Vec<u8> = "Service\0"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        assert!(is_draft_value(&Entry::Value(REG_SZ.0, bytes.clone())));
        assert!(!is_draft_value(&Entry::Value(REG_BINARY.0, bytes)));
        assert!(!is_draft_value(&Entry::NoDefault));
        assert!(!is_draft_value(&Entry::Value(REG_SZ.0, vec![0, 0])));
    }
    #[test]
    fn only_the_exact_known_delta_is_reversible() {
        let original = descriptor();
        assert!(!needs_restore(&original, &original).unwrap());
        let mut current = original.clone();
        current[22] = 32;
        current[24] = 1;
        current.extend([1, 0, 24, 0]);
        current.extend(BA_DENY_MASK.to_le_bytes());
        current.extend([1, 2, 0, 0, 0, 0, 0, 5, 32, 0, 0, 0, 32, 2, 0, 0]);
        assert!(needs_restore(&original, &current).unwrap());
        current[32] ^= 1;
        assert!(needs_restore(&original, &current).is_err());
        assert!(needs_restore(&[0; 20], &current).is_err());
    }
    #[test]
    fn two_cycles_preserve_start_type_and_distinct_registry_states() {
        let dir = Temp::new();
        let mut os = Fake::default();
        for (start, entries) in [
            (3, [Entry::Missing, Entry::Value(3, vec![0, 42, 0])]),
            (4, [Entry::NoDefault, Entry::Value(1, vec![])]),
        ] {
            dir.seed(start, entries.clone());
            fs::write(dir.0.join("marker"), "ok").unwrap();
            dir.run(&mut os).unwrap();
            assert_eq!(os.start, start);
            assert_eq!(os.entries, entries.map(Some));
            assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
        }
        assert_eq!(os.calls, [2; 4]);
    }
    #[test]
    fn each_failed_step_resumes_without_replaying_successful_writes() {
        for i in 0..4 {
            let dir = Temp::new();
            dir.seed(3, [Entry::Missing, Entry::NoDefault]);
            let mut os = Fake {
                fail: Some(i),
                ..Default::default()
            };
            assert!(dir.run(&mut os).is_err());
            assert_eq!(os.calls, [1; 4]);
            os.fail = None;
            dir.run(&mut os).unwrap();
            dir.run(&mut os).unwrap();
            let mut expected = [1; 4];
            expected[i] = 2;
            assert_eq!(os.calls, expected);
        }
    }
    #[test]
    fn legacy_keeps_unknown_settings_and_never_replays_verified_permissions() {
        let dir = Temp::new();
        let mut os = Fake::default();
        fs::write(dir.0.join("legacy"), descriptor()).unwrap();
        for _ in 0..2 {
            assert!(dir.run(&mut os).is_err());
        }
        assert_eq!(os.calls, [1, 0, 0, 0]);
        assert!(dir.0.join("marker.review").exists());
    }
    #[test]
    fn missing_or_invalid_evidence_never_writes_defaults() {
        let dir = Temp::new();
        let mut os = Fake::default();
        dir.run(&mut os).unwrap();
        for name in ["marker", "legacy", "journal"] {
            fs::write(dir.0.join(name), b"bad").unwrap();
            assert!(dir.run(&mut os).is_err());
            assert_eq!(os.calls, [0; 4]);
        }
    }
}
