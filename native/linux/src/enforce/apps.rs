//! Linux app blocking via process termination.

use sysinfo::System;

use crate::model::{AppRef, Policy};
use crate::policy_match::blocked_app;

/// Enforce the app policy against an already-refreshed process snapshot. The browser watchdog
/// owns the single process scan shared by both protections.
/// Returns the blocklist entries that were closed.
pub fn enforce_snapshot(sys: &System, policy: &Policy) -> Vec<AppRef> {
    let mut closed: Vec<AppRef> = Vec::new();
    for process in sys.processes().values() {
        let name = process.name();
        let exe = process.exe().and_then(|path| path.file_name()?.to_str());
        if let Some(app) = match_process(policy, name, exe) {
            if process.kill() {
                tracing::info!("terminated blocked app {name}");
                if !closed.contains(app) {
                    closed.push(app.clone());
                }
            } else {
                tracing::warn!("failed to terminate {name}");
            }
        }
    }
    closed
}

// Linux comm can be truncated or changed. Prefer the full executable basename,
// including Nix's .<name>-wrapped convention, while retaining process-name rules.
fn match_process<'a>(policy: &'a Policy, name: &str, exe: Option<&str>) -> Option<&'a AppRef> {
    exe.and_then(|file| {
        let file = file.strip_suffix(" (deleted)").unwrap_or(file);
        blocked_app(policy, file).or_else(|| {
            let wrapped = file.strip_prefix('.')?.strip_suffix("-wrapped")?;
            blocked_app(policy, wrapped)
        })
    })
    .or_else(|| blocked_app(policy, name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_full_and_wrapped_names_without_prefix_guessing() {
        let mut policy = Policy::default();
        policy.apps.push(AppRef {
            windows_image_name: Some("LongApplicationName.EXE".into()),
            linux_process_name: Some(" ".into()),
            ..Default::default()
        });
        for exe in [
            "longapplicationname",
            ".longapplicationname-wrapped",
            "longapplicationname (deleted)",
        ] {
            assert!(match_process(&policy, "longapplication", Some(exe)).is_some());
        }
        assert!(match_process(&policy, "longapplication", Some("longapplicationother")).is_none());
        assert!(match_process(&policy, "LongApplicationName", None).is_some());
    }
}
