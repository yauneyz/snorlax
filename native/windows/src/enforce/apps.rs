//! While focus is active, match the running image first, then its cached OriginalFilename.
//! Return the configured entry so the unlock popup refers to the user's rule.

use super::image_identity::ImageCache;
use sysinfo::System;

use crate::model::{AppRef, Policy};
use crate::policy_match::blocked_app;

/// Kill every running blocked app; returns the blocklist entries that were closed.
pub(super) fn enforce_snapshot(
    sys: &System,
    policy: &Policy,
    cache: &mut ImageCache,
) -> Vec<AppRef> {
    cache.prune(sys);
    let mut closed: Vec<AppRef> = Vec::new();
    for process in sys.processes().values() {
        let name = process.name();
        let matched = blocked_app(policy, name).or_else(|| {
            cache
                .original(process)
                .and_then(|original| blocked_app(policy, original))
        });
        if let Some(app) = matched {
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
