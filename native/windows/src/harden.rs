//! Removal-Resistant Mode hardening (Windows only; see removal-resistant-mode.md).
//!
//! While the mode is on, the service (LocalSystem) makes itself hard to remove from inside
//! Windows:
//!
//! 1. **Service DACL** — the `TalysmanSvc` object's DACL gets a deny ACE for the local
//!    Administrators group (S-1-5-32-544) covering STOP / PAUSE-CONTINUE / CHANGE-CONFIG /
//!    DELETE / WRITE_DAC / WRITE_OWNER / QUERY-CONFIG, so `sc stop`, services.msc and
//!    `sc delete` all fail with ACCESS_DENIED for a logged-in admin. SYSTEM keeps full
//!    control; every other existing allow ACE is preserved (the deny ACE is prepended to a
//!    copy of the original DACL, never replaces it).
//! 2. **SafeBoot registration** — `HKLM\SYSTEM\CurrentControlSet\Control\SafeBoot\{Minimal,
//!    Network}\TalysmanSvc` (default value "Service") so the service — and its self-heal —
//!    also runs in Safe Mode. Plain safe mode stops being an easy escape; bootable recovery
//!    media (offline) remains the only realistic removal path, which is the honest ceiling.
//! 3. **Self-heal** — `service.rs::serve` spawns a task that calls [`apply`] every cycle
//!    while the mode is on (idempotent re-assertion) and [`undo`] when the mode is off but
//!    hardening lingers (a half-failed apply, or a state edit).
//!
//! Cleanup failures must remain visible. An emergency default DACL can recover access
//! without reproducing the original permissions. Treat that as incomplete restoration.
//!
//! Deliberately NOT here (v1): file ACL hardening — electron-updater replaces the binaries
//! elevated, and denying Administrators write to the install dir would break auto-update.
//! Also not here: PPL/ELAM (needs Microsoft attestation) and RtlSetProcessIsCritical (BSOD on
//! kill = malware pattern). An in-OS admin with SeDebugPrivilege can still force-kill; this
//! raises activation energy, it is not an absolute barrier.

use std::ffi::c_void;
use std::path::PathBuf;
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};

use anyhow::{Context, Result};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{BOOL, FALSE, TRUE};
use windows::Win32::Security::{
    AddAccessAllowedAce, AddAccessDeniedAce, AllocateAndInitializeSid, FreeSid,
    GetSecurityDescriptorDacl, InitializeAcl, InitializeSecurityDescriptor, MakeSelfRelativeSD,
    SetSecurityDescriptorDacl, ACL, ACL_REVISION, DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR,
    PSID, SECURITY_DESCRIPTOR, SID_IDENTIFIER_AUTHORITY,
};
use windows::Win32::System::Services::{
    ChangeServiceConfigW, CloseServiceHandle, OpenSCManagerW, OpenServiceW, QUERY_SERVICE_CONFIGW,
    QueryServiceConfigW, QueryServiceObjectSecurity, SetServiceObjectSecurity, SC_HANDLE,
    SERVICE_AUTO_START, SERVICE_CHANGE_CONFIG, SERVICE_PAUSE_CONTINUE, SERVICE_QUERY_CONFIG,
    SERVICE_STOP,
};
use windows::Win32::System::SystemInformation::{
    FIRMWARE_TYPE, FirmwareTypeBios, FirmwareTypeUefi, GetFirmwareType,
};

use crate::constants::SERVICE_NAME;
use crate::paths;
use crate::run::run_command;

// Standard access rights (winnt.h). Defined locally: the windows crate does not re-export
// the generic ones under Win32_Security, and these are ABI-stable constants.
const DELETE: u32 = 0x0001_0000;
const READ_CONTROL: u32 = 0x0002_0000;
const WRITE_DAC: u32 = 0x0004_0000;
const WRITE_OWNER: u32 = 0x0008_0000;

/// What the Administrators group is denied while the mode is on: stop/pause the service,
/// change its config (including start type), delete it, rewrite its security descriptor, or
/// even read its config (`sc qc` reveals nothing to a casual admin). START/QUERY_STATUS stay
/// allowed so the elevated svcctl can still start/observe the service.
const BA_DENY_MASK: u32 = DELETE
    | SERVICE_QUERY_CONFIG
    | SERVICE_CHANGE_CONFIG
    | SERVICE_STOP
    | SERVICE_PAUSE_CONTINUE
    | WRITE_DAC
    | WRITE_OWNER;

/// SYSTEM full control (SERVICE_ALL_ACCESS) — the restore path and self-heal need it.
const SYSTEM_FULL: u32 = 0x000F_01FF;

/// ACL header size: AclRevision(u8) Sbz1(u8) AclSize(u16) AceCount(u16) Sbz2(u16).
const ACL_HEADER: usize = 8;
/// Generic ACE header size: AceType(u8) AceFlags(u8) AceSize(u16).
const ACE_HEADER: usize = 4;
/// Access-mask field size inside an ACE.
const ACE_MASK: usize = 4;

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

// Disable waits for any in-flight background operation before undoing its effects.
pub(crate) static TRANSITION: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn marker_file() -> PathBuf {
    paths::data_dir().join("harden.marker")
}

/// One-time backup of the service's original (self-relative) security descriptor, taken
/// before the first harden so [`undo`] can restore exactly what was there.
fn dacl_backup_file() -> PathBuf {
    paths::data_dir().join("service-dacl.bak")
}

/// True when hardening is (believed to be) currently applied — the marker [`apply`] writes.
/// Only the self-heal loop and [`undo`] consult it; it is never the source of truth for the
/// *intent* (that is `Settings::removal_resistant_mode`).
pub fn is_hardened() -> bool {
    marker_file().exists()
}

// ---------------------------------------------------------------------------
// SIDs
// ---------------------------------------------------------------------------

/// SECURITY_NT_AUTHORITY = {0,0,0,0,0,5}. Constructed locally: the crate does not export the
/// well-known authority constant.
fn nt_authority() -> SID_IDENTIFIER_AUTHORITY {
    SID_IDENTIFIER_AUTHORITY {
        Value: [0, 0, 0, 0, 0, 5],
    }
}

/// Allocate a well-known SID. `subauthorities` are the SID values after the 1-5 prefix
/// (SYSTEM = S-1-5-18 → [18]; Administrators = S-1-5-32-544 → [32, 544]).
///
/// # Safety
/// Caller must `FreeSid` the returned PSID.
unsafe fn alloc_sid(subauthorities: &[u32]) -> Result<PSID> {
    let auth = nt_authority();
    let mut sid = PSID::default();
    let mut args = [0u32; 8];
    args[..subauthorities.len()].copy_from_slice(subauthorities);
    unsafe {
        AllocateAndInitializeSid(
            &auth,
            subauthorities.len() as u8,
            args[0],
            args[1],
            args[2],
            args[3],
            args[4],
            args[5],
            args[6],
            args[7],
            &mut sid,
        )
    }
    .context("allocate well-known SID")?;
    Ok(sid)
}

/// Byte size of a SID with the given subauthority count: 8-byte header (revision + count +
/// 6-byte NT authority) plus 4 bytes per subauthority.
fn sid_size(subauthorities: usize) -> usize {
    8 + 4 * subauthorities
}

/// Byte size of an ACE granting/denying a mask to a SID with `subs` subauthorities.
fn ace_size(subs: usize) -> usize {
    ACE_HEADER + ACE_MASK + sid_size(subs)
}

// ---------------------------------------------------------------------------
// DACL construction
// ---------------------------------------------------------------------------

/// Wrap an absolute SD whose DACL points into `acl_buf` and convert it to the self-relative
/// form `SetServiceObjectSecurity` expects.
///
/// # Safety
/// `acl_buf` must outlive the returned buffer and hold a valid ACL.
unsafe fn absolutize_dacl(acl_buf: &[u8]) -> Result<Vec<u8>> {
    let mut sd = SECURITY_DESCRIPTOR::default();
    // SAFETY: `sd` is a valid zeroed SECURITY_DESCRIPTOR for the call's duration.
    unsafe {
        let sd_ptr = PSECURITY_DESCRIPTOR((&mut sd as *mut SECURITY_DESCRIPTOR).cast::<c_void>());
        InitializeSecurityDescriptor(sd_ptr, 1 /* SECURITY_DESCRIPTOR_REVISION */)?;
        SetSecurityDescriptorDacl(sd_ptr, TRUE, Some(acl_buf.as_ptr() as *const ACL), FALSE)?;
    }

    // Ask for the required self-relative size, then fill it.
    let sd_abs = PSECURITY_DESCRIPTOR((&mut sd as *mut SECURITY_DESCRIPTOR).cast::<c_void>());
    let mut needed = 0u32;
    // SAFETY: a null output buffer is the documented way to query the required length; the
    // call fails with ERROR_INSUFFICIENT_BUFFER and sets `needed`.
    let _ = unsafe { MakeSelfRelativeSD(sd_abs, PSECURITY_DESCRIPTOR(ptr::null_mut()), &mut needed) };
    let mut rel = vec![0u8; needed.max(64) as usize];
    // SAFETY: `rel` is `needed` bytes, the size MakeSelfRelativeSD reported.
    unsafe {
        MakeSelfRelativeSD(
            sd_abs,
            PSECURITY_DESCRIPTOR(rel.as_mut_ptr().cast::<c_void>()),
            &mut needed,
        )
    }
    .context("MakeSelfRelativeSD")?;
    Ok(rel)
}

/// Build a fresh ACL: one deny ACE for Administrators (BA_DENY_MASK), then — if `orig_aces`
/// is non-null — a verbatim copy of the original DACL's ACEs (all existing allows preserved;
/// the deny ACE sorts first so it wins over any later BA allow). If there was no original
/// DACL (pathological null-DACL case), falls back to allow-SYSTEM-full + allow-BA-full so
/// the service stays manageable.
///
/// # Safety
/// `orig_aces`, when non-null, must point at a valid ACL of at least `orig_acl_size` bytes.
unsafe fn build_hardened_acl(
    ba_sid: PSID,
    orig_aces: *mut ACL,
    orig_acl_size: u16,
) -> Result<Vec<u8>> {
    let deny_len = ace_size(2); // S-1-5-32-544 has two subauthorities
    let has_orig = !orig_aces.is_null();
    let orig_len = if has_orig {
        (orig_acl_size as usize).max(ACL_HEADER)
    } else {
        0
    };
    let orig_count = if has_orig {
        unsafe { (*orig_aces).AceCount }
    } else {
        0
    };
    // Fallback allows only when there was no original DACL to copy.
    let fallback_len = if has_orig { 0 } else { ace_size(1) + ace_size(2) };

    let total = ACL_HEADER + deny_len + (orig_len - ACL_HEADER) + fallback_len;
    let mut out = vec![0u8; total];

    // SAFETY: `out` is a zeroed buffer of exactly `total` bytes, well-formed for InitializeAcl.
    unsafe {
        InitializeAcl(out.as_mut_ptr() as *mut ACL, total as u32, ACL_REVISION)?;
        AddAccessDeniedAce(
            out.as_mut_ptr() as *mut ACL,
            ACL_REVISION,
            BA_DENY_MASK,
            ba_sid,
        )?;

        if has_orig {
            // Copy the original ACEs verbatim (skip the original 8-byte ACL header).
            let src = orig_aces as *const u8;
            let dst = out.as_mut_ptr().add(ACL_HEADER + deny_len);
            ptr::copy_nonoverlapping(src.add(ACL_HEADER), dst, orig_len - ACL_HEADER);
        } else {
            // No original DACL: construct the SCM-default equivalent (SYSTEM + BA full).
            let system_sid = alloc_sid(&[18])?; // S-1-5-18
            AddAccessAllowedAce(
                out.as_mut_ptr() as *mut ACL,
                ACL_REVISION,
                SYSTEM_FULL,
                system_sid,
            )?;
            FreeSid(system_sid);
            AddAccessAllowedAce(
                out.as_mut_ptr() as *mut ACL,
                ACL_REVISION,
                SYSTEM_FULL,
                ba_sid,
            )?;
        }

        // InitializeAcl + AddAccessDeniedAce already counted the deny ACE; add the rest.
        let hdr = out.as_mut_ptr() as *mut ACL;
        (*hdr).AceCount += if has_orig { orig_count } else { 2 };
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Service DACL apply/restore
// ---------------------------------------------------------------------------

/// True when the DACL already leads with the Administrators deny ACE. Idempotence guard:
/// the self-heal loop re-asserts every cycle, and without this check each pass would prepend
/// *another* deny ACE (the new ACL is built on top of the current one), growing the ACL
/// without bound.
///
/// # Safety
/// `dacl`, when non-null, must point at a valid ACL; `ba_sid` a valid SID.
unsafe fn dacl_leads_with_ba_deny(dacl: *mut ACL, ba_sid: PSID) -> bool {
    if dacl.is_null() {
        return false;
    }
    // SAFETY: caller guarantees `dacl` is a valid ACL.
    let ace_count = unsafe { (*dacl).AceCount };
    if ace_count == 0 {
        return false;
    }
    // The first ACE starts right after the 8-byte ACL header: AceType(u8) AceFlags(u8)
    // AceSize(u16), then the 4-byte mask, then the SID.
    // SAFETY: offsets are within the first ACE of a valid ACL.
    let (ace_type, ace_size) = unsafe {
        let base = dacl as *const u8;
        (
            *base.add(ACL_HEADER),
            ptr::read_unaligned(base.add(ACL_HEADER + 2)) as usize,
        )
    };
    if ace_type != 1 /* ACCESS_DENIED_ACE_TYPE */ {
        return false;
    }
    // Compare the ACE's SID against the canonical BA SID, byte for byte.
    // SAFETY: `ba_sid` is a valid SID; offsets are checked against the ACE size below.
    let sid_len = unsafe {
        let ba = ba_sid.0 as *const u8;
        let count = *ba.add(1) as usize;
        8 + 4 * count
    };
    let sid_off = ACL_HEADER + ACE_HEADER + ACE_MASK;
    if sid_off + sid_len > ACL_HEADER + ace_size {
        return false;
    }
    // SAFETY: both SID byte ranges are within their objects.
    unsafe {
        let ace_sid = (dacl as *const u8).add(sid_off);
        let ba = ba_sid.0 as *const u8;
        (0..sid_len).all(|i| *ace_sid.add(i) == *ba.add(i))
    }
}

/// Open the SCM and the TalysmanSvc object with the rights hardening needs. Returns
/// (scm, service); both handles must be closed by the caller.
fn open_service_for_harden() -> Result<(SC_HANDLE, SC_HANDLE)> {
    // SAFETY: SCM connect needs no machine/database strings; access mask is a constant.
    let scm = unsafe { OpenSCManagerW(None, None, 0x0000_0001 /* SC_MANAGER_CONNECT */) }
        .context("OpenSCManager")?;
    let name = to_wide(SERVICE_NAME);
    let access = READ_CONTROL | WRITE_DAC | SERVICE_QUERY_CONFIG | SERVICE_CHANGE_CONFIG;
    // SAFETY: `name` is a valid null-terminated UTF-16 string for the call's duration.
    let svc = unsafe { OpenServiceW(scm, PCWSTR(name.as_ptr()), access) }
        .context("OpenService(TalysmanSvc)")?;
    Ok((scm, svc))
}

/// Apply the hardened DACL: back up the original once, then prepend the BA deny ACE to a
/// copy of whatever DACL is there now (or construct a sane default if there is none).
fn harden_service_dacl(svc: SC_HANDLE) -> Result<()> {
    // Query the current self-relative security descriptor (DACL only).
    let mut needed = 0u32;
    // SAFETY: a null buffer queries the required size; the call is expected to fail here.
    let _ = unsafe {
        QueryServiceObjectSecurity(
            svc,
            DACL_SECURITY_INFORMATION.0,
            PSECURITY_DESCRIPTOR(ptr::null_mut()),
            0,
            &mut needed,
        )
    };
    let mut sd_buf = vec![0u8; needed.max(1024) as usize];
    // SAFETY: `sd_buf` is at least `needed` bytes; QueryServiceObjectSecurity fills it.
    unsafe {
        QueryServiceObjectSecurity(
            svc,
            DACL_SECURITY_INFORMATION.0,
            PSECURITY_DESCRIPTOR(sd_buf.as_mut_ptr().cast::<c_void>()),
            sd_buf.len() as u32,
            &mut needed,
        )
    }
    .context("QueryServiceObjectSecurity")?;

    // Back up the original exactly once — never overwrite the true original.
    if !dacl_backup_file().exists() {
        std::fs::write(dacl_backup_file(), &sd_buf).context("back up original service DACL")?;
        tracing::info!("saved original service DACL backup");
    }

    // SAFETY: caller frees the SID below.
    let ba_sid = unsafe { alloc_sid(&[32, 544]) }.context("allocate Administrators SID")?;

    // Extract the current DACL pointer (it points into `sd_buf`).
    let mut dacl_present = BOOL::default();
    let mut dacl: *mut ACL = ptr::null_mut();
    let mut dacl_defaulted = BOOL::default();
    // SAFETY: `sd_buf` holds a valid self-relative SD; out-params are valid locals.
    unsafe {
        GetSecurityDescriptorDacl(
            PSECURITY_DESCRIPTOR(sd_buf.as_ptr().cast::<c_void>()),
            &mut dacl_present,
            &mut dacl,
            &mut dacl_defaulted,
        )
    }
    .context("GetSecurityDescriptorDacl")?;

    let (orig_aces, orig_size) = if dacl_present.0 != 0 && !dacl.is_null() && dacl_defaulted.0 == 0
    {
        (dacl, unsafe { (*dacl).AclSize })
    } else {
        (ptr::null_mut(), 0)
    };

    // Idempotence: if the DACL already leads with the Administrators deny ACE, hardening is
    // already in place — skip the rebuild. (The self-heal loop re-runs this every cycle;
    // prepending again on top of the current DACL would stack duplicate deny ACEs.)
    if dacl_present.0 != 0 && !dacl.is_null() && unsafe { dacl_leads_with_ba_deny(dacl, ba_sid) } {
        return Ok(());
    }

    // SAFETY: `orig_aces` (when non-null) is a valid ACL inside `sd_buf`, alive for the
    // whole build; `ba_sid` is valid until freed below.
    let acl_buf = unsafe { build_hardened_acl(ba_sid, orig_aces, orig_size) }?;
    unsafe { FreeSid(ba_sid) };
    let rel = unsafe { absolutize_dacl(&acl_buf) }?;

    // SAFETY: `rel` is a valid self-relative SD; SYSTEM holds WRITE_DAC on its own service.
    unsafe {
        SetServiceObjectSecurity(
            svc,
            DACL_SECURITY_INFORMATION,
            PSECURITY_DESCRIPTOR(rel.as_ptr().cast::<c_void>()),
        )
    }
    .context("SetServiceObjectSecurity")?;
    tracing::info!("service DACL hardened (Administrators denied STOP/DELETE/CONFIG/WRITE_DAC)");
    Ok(())
}

/// Restore the original permissions when possible. A fallback requires manual review.
fn restore_service_dacl() -> Result<()> {
    // Recovery does not need to read or change the service start configuration.
    let scm = unsafe { OpenSCManagerW(None, None, 1) }.context("OpenSCManager for recovery")?;
    let name = to_wide(SERVICE_NAME);
    let opened = unsafe { OpenServiceW(scm, PCWSTR(name.as_ptr()), WRITE_DAC) };
    unsafe { let _ = CloseServiceHandle(scm); }
    let svc = opened.context("OpenService for permission recovery")?;
    let result = (|| -> Result<()> {
        use windows::Wdk::System::SystemServices::RtlValidRelativeSecurityDescriptor;
        if let Ok(mut bytes) = std::fs::read(dacl_backup_file()) {
            let descriptor = PSECURITY_DESCRIPTOR(bytes.as_mut_ptr().cast::<c_void>());
            // Validate offsets against the actual file length before passing an unbounded
            // descriptor pointer to the service manager. A relative header is 20 bytes.
            if bytes.len() >= 20 && unsafe {
                RtlValidRelativeSecurityDescriptor(
                    descriptor,
                    u32::try_from(bytes.len())?,
                    DACL_SECURITY_INFORMATION.0,
                ).as_bool()
            } {
                unsafe { SetServiceObjectSecurity(svc, DACL_SECURITY_INFORMATION, descriptor) }
                    .context("restore original service permissions")?;
                return Ok(());
            }
        }
        // Constructed default: allow SYSTEM full + allow Administrators full.
        // SAFETY: caller frees both SIDs below.
        let system_sid = unsafe { alloc_sid(&[18]) }?;
        let ba_sid = unsafe { alloc_sid(&[32, 544]) }?;
        let total = ACL_HEADER + ace_size(1) + ace_size(2);
        let mut acl = vec![0u8; total];
        // SAFETY: `acl` is a zeroed buffer of `total` bytes.
        unsafe {
            InitializeAcl(acl.as_mut_ptr() as *mut ACL, total as u32, ACL_REVISION)?;
            AddAccessAllowedAce(
                acl.as_mut_ptr() as *mut ACL,
                ACL_REVISION,
                SYSTEM_FULL,
                system_sid,
            )?;
            AddAccessAllowedAce(
                acl.as_mut_ptr() as *mut ACL,
                ACL_REVISION,
                SYSTEM_FULL,
                ba_sid,
            )?;
        }
        let restored = unsafe { absolutize_dacl(&acl) }.and_then(|mut rel| {
            unsafe {
                SetServiceObjectSecurity(
                    svc,
                    DACL_SECURITY_INFORMATION,
                    PSECURITY_DESCRIPTOR(rel.as_mut_ptr().cast::<c_void>()),
                )
            }
            .context("SetServiceObjectSecurity(default)")
        });
        unsafe { FreeSid(system_sid) };
        unsafe { FreeSid(ba_sid) };
        restored?;
        anyhow::bail!("Default permissions applied. Original permissions unavailable for verification.")
    })();
    unsafe {
        let _ = CloseServiceHandle(svc);
    }
    result
}

// ---------------------------------------------------------------------------
// Service config + SafeBoot
// ---------------------------------------------------------------------------

/// Re-assert the service start type as Automatic (the value the installer sets). Only
/// touches the SCM when the start type actually differs.
fn assert_service_config(svc: SC_HANDLE) -> Result<()> {
    let mut needed = 0u32;
    // SAFETY: a null buffer queries the required size.
    let _ = unsafe { QueryServiceConfigW(svc, None, 0, &mut needed) };
    let mut buf = vec![0u8; needed.max(1024) as usize];
    // SAFETY: `buf` is at least `needed` bytes.
    unsafe {
        QueryServiceConfigW(
            svc,
            Some(buf.as_mut_ptr().cast::<QUERY_SERVICE_CONFIGW>()),
            buf.len() as u32,
            &mut needed,
        )
    }
    .context("QueryServiceConfigW")?;
    // SAFETY: `buf` holds a valid QUERY_SERVICE_CONFIGW.
    let cfg = unsafe { *(buf.as_ptr() as *const QUERY_SERVICE_CONFIGW) };
    if cfg.dwStartType == SERVICE_AUTO_START {
        return Ok(());
    }
    tracing::warn!("service start type is not Automatic; re-asserting");
    let bin = PCWSTR(cfg.lpBinaryPathName.0);
    let group = PCWSTR(cfg.lpLoadOrderGroup.0);
    let deps = PCWSTR(cfg.lpDependencies.0);
    let account = PCWSTR(cfg.lpServiceStartName.0);
    let display = PCWSTR(cfg.lpDisplayName.0);
    let mut tag = cfg.dwTagId;
    // SAFETY: all PCWSTRs point into `buf` (alive for the call); passing the queried values
    // back preserves every field but the start type.
    unsafe {
        ChangeServiceConfigW(
            svc,
            cfg.dwServiceType,
            SERVICE_AUTO_START,
            cfg.dwErrorControl,
            bin,
            group,
            Some(&mut tag),
            deps,
            account,
            PCWSTR(ptr::null()),
            display,
        )
    }
    .context("ChangeServiceConfigW(start type)")?;
    Ok(())
}

fn safeboot_key(group: &str) -> String {
    format!(r"HKLM\SYSTEM\CurrentControlSet\Control\SafeBoot\{group}\{SERVICE_NAME}")
}

/// Register the service under SafeBoot\Minimal and SafeBoot\Network so it (and its
/// self-heal) also runs in Safe Mode. `reg add` is idempotent.
fn ensure_safeboot_keys() -> Result<()> {
    for group in ["Minimal", "Network"] {
        let key = safeboot_key(group);
        if !run_command(
            "reg",
            &["add", &key, "/ve", "/d", "Service", "/f"],
            &format!("SafeBoot {group} key"),
        ) {
            anyhow::bail!("failed to register SafeBoot {group} key");
        }
    }
    Ok(())
}

/// Missing entries are already clean. Preserve errors for retry and avoid recursive deletion.
fn remove_safeboot_keys() -> Result<()> {
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND};
    use windows::Win32::System::Registry::{RegDeleteKeyW, HKEY_LOCAL_MACHINE};
    let mut failures = Vec::new();
    for group in ["Minimal", "Network"] {
        let key = safeboot_key(group);
        let path = to_wide(key.strip_prefix(r"HKLM\").context("invalid registry path")?);
        let status = unsafe { RegDeleteKeyW(HKEY_LOCAL_MACHINE, PCWSTR(path.as_ptr())) };
        if status != ERROR_FILE_NOT_FOUND && status != ERROR_PATH_NOT_FOUND {
            if let Err(e) = status.ok() {
                failures.push(format!("{group}: {e}"));
            }
        }
    }
    anyhow::ensure!(failures.is_empty(), "Safe Mode cleanup failed: {}", failures.join(", "));
    Ok(())
}

// ---------------------------------------------------------------------------
// Secure Boot detection (diagnostic)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum SecureBoot {
    On,
    Off,
    /// Firmware type unknown or the PowerShell probe failed. Never treated as tampered —
    /// a false positive here would mean a bogus alarm (or worse, a lockout) on honest machines.
    Unknown,
}

/// Whether Secure Boot is enabled. UEFI firmware → probe via `Confirm-SecureBootUEFI`;
/// legacy BIOS → Off (Secure Boot requires UEFI); anything else → Unknown.
pub fn secure_boot_status() -> SecureBoot {
    let mut fw = FIRMWARE_TYPE(0);
    // SAFETY: `fw` is a valid out-param.
    match unsafe { GetFirmwareType(&mut fw) } {
        Ok(()) if fw.0 == FirmwareTypeUefi.0 => powershell_secure_boot(),
        Ok(()) if fw.0 == FirmwareTypeBios.0 => SecureBoot::Off,
        _ => SecureBoot::Unknown,
    }
}

fn powershell_secure_boot() -> SecureBoot {
    let out = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "if (Confirm-SecureBootUEFI) { 'on' } else { 'off' }",
        ])
        .output();
    match out {
        Ok(o) if o.status.success() => match String::from_utf8_lossy(&o.stdout).trim() {
            "on" => SecureBoot::On,
            "off" => SecureBoot::Off,
            _ => SecureBoot::Unknown,
        },
        _ => SecureBoot::Unknown,
    }
}

/// Log the Secure Boot state at most once per process (the self-heal loop calls `apply`
/// every cycle; spawning PowerShell every minute would be wasteful).
fn log_secure_boot_once() {
    static LOGGED: AtomicBool = AtomicBool::new(false);
    if LOGGED.swap(true, Ordering::Relaxed) {
        return;
    }
    match secure_boot_status() {
        SecureBoot::On => tracing::debug!("secure boot: on"),
        SecureBoot::Off => tracing::warn!(
            "secure boot is OFF while Removal-Resistant Mode is on — tamper signal; firmware \
             protections cannot be enforced from user mode"
        ),
        SecureBoot::Unknown => tracing::info!("secure boot: unknown (not treated as tampered)"),
    }
}

// ---------------------------------------------------------------------------
// Public entry points (called by the Core setter and the self-heal task)
// ---------------------------------------------------------------------------

/// Idempotently assert all hardening: service DACL, start type, SafeBoot keys, then the
/// marker. Called by `setRemovalResistantMode(true)` and by the self-heal loop every cycle
/// while the mode is on.
pub fn apply() -> Result<()> {
    paths::ensure_data_dir().context("ensure data dir")?;
    let (scm, svc) = open_service_for_harden()?;
    let result = (|| -> Result<()> {
        harden_service_dacl(svc)?;
        assert_service_config(svc)?;
        ensure_safeboot_keys()
    })();
    // SAFETY: both handles are valid SCM handles.
    unsafe {
        let _ = CloseServiceHandle(svc);
        let _ = CloseServiceHandle(scm);
    }
    result?;
    std::fs::write(marker_file(), b"removal-resistant hardening applied\n")
        .context("write harden marker")?;
    log_secure_boot_once();
    tracing::info!("removal-resistant hardening applied");
    Ok(())
}

/// Undo all hardening, in reversibility order: restore the original DACL (backup, else
/// constructed default) → remove SafeBoot keys → remove the marker. Idempotent and safe to
/// call when hardening was never applied. This is the path that keeps the mode reversible —
/// it runs as LocalSystem through the IPC setter, which is why the pipe (not svcctl) is the
/// escape hatch.
pub fn undo() -> Result<()> {
    let permissions = restore_service_dacl();
    let registry = remove_safeboot_keys();
    permissions?;
    registry?;
    match std::fs::remove_file(marker_file()) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e).context("remove harden marker"),
    }
    tracing::info!("removal-resistant hardening undone");
    Ok(())
}
