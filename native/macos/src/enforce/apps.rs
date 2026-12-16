//! macOS app blocking via process termination.

use sysinfo::System;

use crate::bundle;
use crate::model::{AppRef, Policy};
use crate::policy_match::blocked_app;

/// Kill every running blocked app; returns the blocklist entries that were closed.
pub fn enforce_snapshot(sys: &System, policy: &Policy) -> Vec<AppRef> {
    let mut closed: Vec<AppRef> = Vec::new();
    for process in sys.processes().values() {
        let name = process.name();
        if let Some(app) = match_process(policy, name, process.exe()) {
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

fn match_process<'a>(
    policy: &'a Policy,
    name: &str,
    exe: Option<&std::path::Path>,
) -> Option<&'a AppRef> {
    // A nested helper may have a completely different identifier from its owner.
    // Check each enclosing bundle, without changing browser classification.
    if let Some(path) = exe {
        let mut cursor = path;
        while let Some(root) = bundle::bundle_root(cursor) {
            if let Some(id) = bundle::cached_bundle_id(root) {
                if let Some(app) = blocked_app(policy, "", Some(&id)) {
                    return Some(app);
                }
            }
            cursor = root;
        }
        if let Some(file) = path.file_name().and_then(|n| n.to_str()) {
            if let Some(app) = blocked_app(policy, file, None) {
                return Some(app);
            }
        }
    }
    blocked_app(policy, name, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_helper_with_unrelated_id_matches_renamed_parent() {
        let dir = std::env::temp_dir().join(format!("talysman-{}", rand::random::<u64>()));
        let root = dir.join("Renamed.app");
        let helper = root.join("Contents/Helpers/Worker.app");
        for (app, id) in [(&root, "com.example.game"), (&helper, "org.vendor.worker")] {
            std::fs::create_dir_all(app.join("Contents")).unwrap();
            let mut dict = plist::Dictionary::new();
            dict.insert("CFBundleIdentifier".into(), id.into());
            plist::to_file_xml(app.join("Contents/Info.plist"), &dict).unwrap();
        }
        let mut policy = Policy::default();
        policy.apps.push(AppRef {
            mac_bundle_id: Some(" COM.EXAMPLE.GAME ".into()),
            ..Default::default()
        });
        let exe = helper.join("Contents/MacOS/Worker");
        assert!(match_process(&policy, "Worker", Some(&exe)).is_some());
        assert!(match_process(&policy, "Worker", None).is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
