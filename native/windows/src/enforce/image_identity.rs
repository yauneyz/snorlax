//! Supplement the running name with the executable's version resource. OriginalFilename
//! is an unsigned hint for block rules only. Never use it to authorize an exception.
use std::collections::HashMap;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};

use sysinfo::{Pid, Process, System};
use windows::core::PCWSTR;
use windows::Win32::Storage::FileSystem::{
    GetDriveTypeW, GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
};

#[derive(Default)]
pub(super) struct ImageCache {
    entries: HashMap<Pid, (u64, PathBuf, Option<String>)>,
}

impl ImageCache {
    pub fn prune(&mut self, sys: &System) {
        self.entries.retain(|pid, _| sys.process(*pid).is_some());
    }

    pub fn original(&mut self, process: &Process) -> Option<&str> {
        let path = process.exe()?;
        let start = process.start_time();
        let entry = self.entries.entry(process.pid());
        let cached = entry.or_insert_with(|| (start, path.to_owned(), original_filename(path)));
        if cached.0 != start || cached.1 != path {
            *cached = (start, path.to_owned(), original_filename(path));
        }
        cached.2.as_deref()
    }
}

// VerQueryValue returns a pointer into the version buffer. For Translation the count
// is in bytes, for strings it is in UTF-16 units. Only return checked buffer slices.
fn query<'a>(data: &'a [u32], key: &str, binary: bool) -> Option<&'a [u16]> {
    let key: Vec<_> = key.encode_utf16().chain([0]).collect();
    let mut ptr = std::ptr::null_mut();
    let mut len = 0;
    unsafe {
        VerQueryValueW(
            data.as_ptr().cast(),
            PCWSTR(key.as_ptr()),
            &mut ptr,
            &mut len,
        )
        .ok()
        .ok()?;
    }
    let offset = (ptr as usize).checked_sub(data.as_ptr() as usize)?;
    let units = if binary { len / 2 } else { len } as usize;
    if offset % 2 != 0 || offset.checked_add(units * 2)? > std::mem::size_of_val(data) {
        return None;
    }
    // The allocation is u32-aligned, initialized, and the aligned range was checked above.
    Some(unsafe { std::slice::from_raw_parts(data.as_ptr().cast::<u16>().add(offset / 2), units) })
}

fn original_filename(path: &Path) -> Option<String> {
    // Avoid looking up resources on network shares from the service.
    let name: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    if !path.is_absolute() || name.get(1) != Some(&(b':' as u16)) {
        return None;
    }
    let root = [name[0], b':' as u16, b'\\' as u16, 0];
    let file = PCWSTR(name.as_ptr());
    let data = unsafe {
        if GetDriveTypeW(PCWSTR(root.as_ptr())) != 3 {
            // DRIVE_FIXED
            return None;
        }
        let size = GetFileVersionInfoSizeW(file, None);
        if size == 0 || size > 1024 * 1024 {
            return None;
        }
        let mut data = vec![0u32; size.div_ceil(4) as usize];
        GetFileVersionInfoW(file, 0, size, data.as_mut_ptr().cast()).ok()?;
        data
    };
    let translations = query(&data, r"\VarFileInfo\Translation", true)?;
    for pair in translations.chunks_exact(2).take(16) {
        let key = format!(
            r"\StringFileInfo\{:04x}{:04x}\OriginalFilename",
            pair[0], pair[1]
        );
        let Some(value) = query(&data, &key, false) else {
            continue;
        };
        let value = String::from_utf16(value.strip_suffix(&[0]).unwrap_or(value)).ok()?;
        if value.to_ascii_lowercase().ends_with(".exe") && !value.contains(['/', '\\', '\0']) {
            return Some(value);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_original_name_from_a_renamed_copy() {
        let path = PathBuf::from(std::env::var_os("SystemRoot").unwrap())
            .join("System32")
            .join("robocopy.exe");
        let copy = std::env::temp_dir().join(format!("fixture-{}.exe", rand::random::<u64>()));
        std::fs::copy(path, &copy).unwrap();
        let original = original_filename(&copy);
        std::fs::remove_file(copy).unwrap();
        assert!(
            original
                .as_deref()
                .is_some_and(|name| name.eq_ignore_ascii_case("robocopy.exe")),
            "{original:?}"
        );
        assert_eq!(
            original_filename(Path::new(r"\\server\share\app.exe")),
            None
        );
    }
}
