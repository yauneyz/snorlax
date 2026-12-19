// Shared by every platform's `enforce::resolve` via `include!`; resolves `crate::paths` and
// `crate::enforce::{EnforceShared, ResolvedClass}` in the including crate.
//
// The resolver's IP sets used to live only in memory. After a kill or a reboot the service
// re-armed with *empty* sets and enforced that (nftables/pf/WinDivert drop rules with no blocked
// IPs) until the first DNS pass finished — seconds after a kill, and at boot not until the
// network was up. Pooled connections and browser-cached DNS answers to blocked sites went straight
// through in that window. The last pass is now persisted and loaded before the rule managers
// start, so a restart re-arms with the IPs it had a moment ago.
//
// It stores raw host→IP pairs, not the classified sets, so the cache is reclassified against
// whatever policy is live at boot; hosts no longer on either list simply classify as Ignore.

const RESOLVER_CACHE_FILE: &str = "resolver-cache.json";

fn resolver_cache_path() -> std::path::PathBuf {
    crate::paths::data_dir().join(RESOLVER_CACHE_FILE)
}

/// Split resolved pairs into the blocked/allowed IP sets for the live policy.
fn classify_pairs(
    shared: &EnforceShared,
    pairs: &[(String, std::net::IpAddr)],
) -> (
    std::collections::HashSet<std::net::IpAddr>,
    std::collections::HashSet<std::net::IpAddr>,
) {
    let mut blocked = std::collections::HashSet::new();
    let mut allowed = std::collections::HashSet::new();
    for (host, ip) in pairs {
        match shared.classify_resolved(host) {
            ResolvedClass::Blocked => {
                blocked.insert(*ip);
            }
            ResolvedClass::Allowed => {
                allowed.insert(*ip);
            }
            ResolvedClass::Ignore => {}
        }
    }
    (blocked, allowed)
}

/// Persist a successful resolver pass. Best-effort: a failed write only costs the head start on
/// the next restart. Skips the write when nothing changed, so the 5-minute ticker doesn't churn
/// the disk.
fn save_resolver_cache(pairs: &[(String, std::net::IpAddr)]) {
    let mut sorted = pairs.to_vec();
    sorted.sort();
    sorted.dedup();
    let Ok(json) = serde_json::to_vec(&sorted) else {
        return;
    };
    let path = resolver_cache_path();
    if std::fs::read(&path).is_ok_and(|existing| existing == json) {
        return;
    }
    let tmp = path.with_extension("json.tmp");
    if let Err(e) = std::fs::write(&tmp, &json).and_then(|_| std::fs::rename(&tmp, &path)) {
        tracing::warn!("resolver: could not persist IP cache: {e}");
        let _ = std::fs::remove_file(&tmp);
    }
}

fn load_resolver_cache() -> Vec<(String, std::net::IpAddr)> {
    let Ok(bytes) = std::fs::read(resolver_cache_path()) else {
        return Vec::new();
    };
    serde_json::from_slice(&bytes).unwrap_or_else(|e| {
        tracing::warn!("resolver: ignoring unreadable IP cache: {e}");
        Vec::new()
    })
}

/// Load the last resolver pass into `shared`. Call after boot re-arm has set the policy and
/// before the rule managers start, so their first ruleset already carries real IPs.
pub fn seed_from_cache(shared: &EnforceShared) {
    let pairs = load_resolver_cache();
    if pairs.is_empty() {
        return;
    }
    let (blocked, allowed) = classify_pairs(shared, &pairs);
    tracing::info!(
        "resolver: seeded {} blocked / {} allowed IPs from cache",
        blocked.len(),
        allowed.len()
    );
    shared.set_blocked_ips(blocked);
    shared.set_allowed_ips(allowed);
}
