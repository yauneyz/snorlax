//! launchd integration: the LaunchDaemon plist and bootstrap/bootout helpers.

use std::path::PathBuf;
use std::process::Command;
use std::thread::sleep;
use std::time::{Duration, Instant};

pub const LABEL: &str = "app.talysman.svc";
pub const PLIST_PATH: &str = "/Library/LaunchDaemons/app.talysman.svc.plist";

/// How long `bootout` waits for launchd to finish tearing the old job down.
const UNLOAD_TIMEOUT: Duration = Duration::from_secs(15);
const UNLOAD_POLL: Duration = Duration::from_millis(250);
/// `bootstrap` attempts before falling back to the legacy `load -w`.
const BOOTSTRAP_ATTEMPTS: u32 = 3;
const BOOTSTRAP_RETRY_DELAY: Duration = Duration::from_secs(1);

/// The LaunchDaemon plist. RunAtLoad + KeepAlive make launchd both start the daemon on boot and
/// restart it if it dies — the launchd counterpart of the systemd unit's Restart=always.
/// ThrottleInterval drops launchd's default 10s respawn delay, so a killed daemon is back in ~1s.
pub fn plist_text(svc_exe: &str) -> String {
    let exe = xml_escape(svc_exe);
    let log = xml_escape(
        &crate::paths::data_dir()
            .join("launchd.log")
            .to_string_lossy(),
    );
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>{LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>{exe}</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ThrottleInterval</key>
    <integer>1</integer>
    <key>StandardOutPath</key>
    <string>{log}</string>
    <key>StandardErrorPath</key>
    <string>{log}</string>
</dict>
</plist>
"#
    )
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Whether launchd currently has the daemon's job loaded.
pub fn is_loaded() -> bool {
    Command::new("launchctl")
        .args(["print", &format!("system/{LABEL}")])
        .output()
        .map(|out| out.status.success())
        .unwrap_or(false)
}

/// Stop and unload the daemon, then wait until launchd has actually dropped the job. `bootout`
/// can return while the old job is still being torn down, and a `bootstrap` inside that window
/// fails with "5: Input/output error" -- which would fail the upgrade's reinstall. Best effort:
/// not loaded is not an error.
pub fn bootout() {
    let _ = Command::new("launchctl")
        .args(["bootout", &format!("system/{LABEL}")])
        .output();
    let deadline = Instant::now() + UNLOAD_TIMEOUT;
    while is_loaded() && Instant::now() < deadline {
        sleep(UNLOAD_POLL);
    }
}

/// Load and start the daemon from the installed plist, retrying briefly in case launchd is
/// still settling after a `bootout`. Falls back to the legacy `load -w` for older macOS where
/// `bootstrap` is unavailable.
pub fn bootstrap() -> std::io::Result<bool> {
    for attempt in 0..BOOTSTRAP_ATTEMPTS {
        if attempt > 0 {
            sleep(BOOTSTRAP_RETRY_DELAY);
        }
        let out = Command::new("launchctl")
            .args(["bootstrap", "system", PLIST_PATH])
            .output()?;
        if out.status.success() {
            return Ok(true);
        }
    }
    let legacy = Command::new("launchctl")
        .args(["load", "-w", PLIST_PATH])
        .output()?;
    Ok(legacy.status.success())
}

pub fn plist_path() -> PathBuf {
    PathBuf::from(PLIST_PATH)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plist_has_label_program_and_keepalive() {
        let text = plist_text("/usr/local/libexec/talysman/talysman-svc");
        assert!(text.contains("<string>app.talysman.svc</string>"));
        assert!(text.contains("<string>/usr/local/libexec/talysman/talysman-svc</string>"));
        assert!(text.contains("<key>RunAtLoad</key>\n    <true/>"));
        assert!(text.contains("<key>KeepAlive</key>\n    <true/>"));
        assert!(text.contains("<key>ThrottleInterval</key>\n    <integer>1</integer>"));
        // Must parse as a real plist.
        let parsed: plist::Value = plist::from_bytes(text.as_bytes()).unwrap();
        let dict = parsed.as_dictionary().unwrap();
        assert_eq!(dict.get("Label").unwrap().as_string(), Some(LABEL));
    }

    #[test]
    fn plist_escapes_xml_metacharacters() {
        let text = plist_text("/Apps/A & B <weird>/talysman-svc");
        assert!(text.contains("/Apps/A &amp; B &lt;weird&gt;/talysman-svc"));
        let parsed: plist::Value = plist::from_bytes(text.as_bytes()).unwrap();
        let args = parsed
            .as_dictionary()
            .unwrap()
            .get("ProgramArguments")
            .unwrap()
            .as_array()
            .unwrap();
        assert_eq!(
            args[0].as_string(),
            Some("/Apps/A & B <weird>/talysman-svc")
        );
    }
}
