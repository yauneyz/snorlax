//! Pure domain matching against a [`Policy`], shared by every native backend. Mirrors
//! `packages/core/src/policyNormalize.ts` (authoring) and `apps/extension/src/domain-pattern.js`
//! (the extension's copy of [`host_matches`]).
//!
//! This is the half of policy matching that depends on the *policy schema* rather than on the OS,
//! so it lives beside the model in [`crate::policy`]. Each backend still owns the parts that are
//! genuinely platform-specific — the browser image-name table and app matching, which differ by
//! executable naming convention (`chrome.exe` vs `google-chrome`).

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use regex_lite::{Regex, RegexBuilder};

use crate::policy::{AppRef, Policy, RuleAction};
use crate::premade_lists;

/// How a `blockedDomains` / `allowedDomains` entry matches hosts. Every kind covers subdomains:
/// an entry matches a host when it matches the host itself or any of its parent domains.
///
/// - `Domain`: "reddit.com" or "*.reddit.com" (the leading `*.` is redundant but accepted).
/// - `Glob`: any other `*`, which matches any run of characters, dots included ("reddit.*",
///   "*bet*.com", "news.*.org").
/// - `Regex`: "/…/", a case-insensitive, unanchored regular expression over the host. Authoring is
///   opt-in (Settings); enforcement always honors one that is in the policy.
///
/// Only `Domain` entries name concrete hosts, so only they reach the DNS sinkholes and the IP
/// backstops (see [`is_plain_domain`]). Patterns are enforced by the per-query layers: the browser
/// extension, Windows' DNS interception, Android, and the engine's own decisions.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PatternKind {
    Domain,
    Glob,
    Regex,
}

/// The source of a `/…/` regex entry, without its slashes.
pub fn regex_source(pattern: &str) -> Option<&str> {
    let p = pattern.trim();
    (p.len() > 2 && p.starts_with('/') && p.ends_with('/')).then(|| &p[1..p.len() - 1])
}

pub fn pattern_kind(pattern: &str) -> PatternKind {
    if regex_source(pattern).is_some() {
        PatternKind::Regex
    } else if pattern.trim().trim_start_matches("*.").contains('*') {
        PatternKind::Glob
    } else {
        PatternKind::Domain
    }
}

/// Does this entry name one concrete domain (plus its subdomains)? Only these can be fed to a
/// DNS sinkhole or resolved to IPs.
pub fn is_plain_domain(pattern: &str) -> bool {
    pattern_kind(pattern) == PatternKind::Domain
}

/// The domain a plain entry names ("*.Reddit.com." → "reddit.com").
pub fn domain_base(pattern: &str) -> String {
    pattern.trim().trim_start_matches("*.").trim_end_matches('.').to_ascii_lowercase()
}

/// A canonical spelling for comparing entries: regex source is case-sensitive (`\D` ≠ `\d`), the
/// rest is not.
pub fn pattern_key(pattern: &str) -> String {
    match pattern_kind(pattern) {
        PatternKind::Regex => pattern.trim().to_string(),
        PatternKind::Glob => glob_body(pattern),
        PatternKind::Domain => domain_base(pattern),
    }
}

/// A glob, lowercased, with runs of `*` collapsed and the redundant leading `*.` dropped (every
/// entry already covers subdomains).
fn glob_body(pattern: &str) -> String {
    let lower = pattern.trim().trim_end_matches('.').to_ascii_lowercase();
    let mut out = String::with_capacity(lower.len());
    for c in lower.trim_start_matches("*.").chars() {
        if !(c == '*' && out.ends_with('*')) {
            out.push(c);
        }
    }
    out
}

/// A concrete host `pattern` certainly matches, for sampling restrictiveness: the domain itself,
/// or a glob with each `*` filled in. `None` for a regex.
pub fn pattern_witness(pattern: &str) -> Option<String> {
    match pattern_kind(pattern) {
        PatternKind::Domain => Some(domain_base(pattern)).filter(|d| !d.is_empty()),
        PatternKind::Glob => Some(glob_body(pattern).replace('*', "x")),
        PatternKind::Regex => None,
    }
}

/// Iterative `*` glob match (no other metacharacters), linear-ish with single backtrack point.
fn glob_match(glob: &[u8], text: &[u8]) -> bool {
    let (mut g, mut t) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while t < text.len() {
        if g < glob.len() && glob[g] == b'*' {
            star = Some((g, t));
            g += 1;
        } else if g < glob.len() && glob[g] == text[t] {
            g += 1;
            t += 1;
        } else if let Some((sg, st)) = star {
            g = sg + 1;
            t = st + 1;
            star = Some((sg, st + 1));
        } else {
            return false;
        }
    }
    glob[g..].iter().all(|&c| c == b'*')
}

const REGEX_CACHE_MAX: usize = 1024;

/// Compiled `/…/` entries, shared across calls (DNS interception matches every query against the
/// whole list). `None` caches a source that failed to compile, which then matches nothing; the
/// authoring side rejects those before they reach a policy.
fn compiled_regex(source: &str) -> Option<Arc<Regex>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<Arc<Regex>>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    let mut cache = cache.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(hit) = cache.get(source) {
        return hit.clone();
    }
    if cache.len() >= REGEX_CACHE_MAX {
        cache.clear();
    }
    let compiled = RegexBuilder::new(source).case_insensitive(true).build().ok().map(Arc::new);
    cache.insert(source.to_string(), compiled.clone());
    compiled
}

/// Is `source` a regex the engine can enforce?
pub fn regex_compiles(source: &str) -> bool {
    compiled_regex(source).is_some()
}

/// `host` and each parent domain of it, longest first ("a.b.com", "b.com", "com").
fn host_and_parents(host: &str) -> impl Iterator<Item = &str> {
    std::iter::once(host).chain(host.match_indices('.').map(move |(i, _)| &host[i + 1..]))
}

/// Does `host` match `pattern` (see [`PatternKind`])? Every kind covers subdomains: "reddit.com"
/// matches "old.reddit.com", and so do "reddit.*" and "/^reddit\.com$/".
pub fn host_matches(host: &str, pattern: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    match pattern_kind(pattern) {
        PatternKind::Domain => {
            let base = domain_base(pattern);
            !base.is_empty() && (host == base || host.ends_with(&format!(".{base}")))
        }
        PatternKind::Glob => {
            let glob = glob_body(pattern);
            host_and_parents(&host).any(|h| glob_match(glob.as_bytes(), h.as_bytes()))
        }
        PatternKind::Regex => {
            let Some(re) = regex_source(pattern).and_then(compiled_regex) else {
                return false;
            };
            host_and_parents(&host).any(|h| re.is_match(h))
        }
    }
}

/// Is `host` served by an enabled site rule (the site's own hosts or its asset domains)?
pub fn is_site_network_host(policy: &Policy, host: &str) -> bool {
    policy
        .catalog_sites()
        .any(|(site, _)| site.all_domains().any(|domain| host_matches(host, domain)))
}

/// Should a DNS query for `host` be blocked under `policy`? This is the host-level projection of
/// the layer order every enforcer shares (see apps/extension/src/site-engine.js):
///
/// 1. `blockedDomains` — hard block.
/// 2. Site rules — an enabled catalog site's hosts and asset domains pass; the extension enforces
///    the site's per-feature rules page by page.
/// 3. `allowedDomains` — hard allow.
/// 4. `enabledPremadeLists` — block unless a premade exception matches.
/// 5. `defaultAction` — `judge` lets the page load so the AI judge can read it; its fallback
///    applies later, per page (see `platform_core::sweep_expired_judges`), not here.
pub fn is_host_blocked(policy: &Policy, host: &str) -> bool {
    if policy.blocked_domains.iter().any(|p| host_matches(host, p)) {
        return true;
    }
    if is_site_network_host(policy, host) {
        return false;
    }
    if policy.allowed_domains.iter().any(|p| host_matches(host, p)) {
        return false;
    }
    if premade_blocks_host(policy, host) {
        return true;
    }
    policy.default_action == RuleAction::Block
}

// DNS backends visit every listed host. Index the normalized exceptions once per
// rebuild so importing many exceptions does not multiply the cost of large lists.
pub fn premade_exception_matcher(policy: &Policy) -> impl Fn(&str) -> bool {
    let exceptions: std::collections::HashSet<_> =
        policy.premade_exceptions.iter().map(|d| domain_base(d)).collect();
    move |host| !exceptions.is_empty() && host_and_parents(host).any(|h| exceptions.contains(h))
}

fn is_premade_exception(policy: &Policy, host: &str) -> bool {
    policy.premade_exceptions.iter().any(|domain| host_matches(host, domain))
}

pub fn premade_blocks_host(policy: &Policy, host: &str) -> bool {
    premade_lists::is_blocked_by_premade(&policy.enabled_premade_lists, host)
        && !is_premade_exception(policy, host)
}

/// A dot-less host that matches no realistic domain pattern (only an exact-equality pattern for
/// this exact string could match it). It stands in for the "matches nothing listed" class when
/// comparing block coverage.
const NO_MATCH_SENTINEL: &str = "talysmannomatchsentinelhost";

/// Shared by desktop enforcement and the edit gate. Strip exactly one suffix.
fn app_stem(name: &str) -> &str {
    let name = name.trim();
    match name.get(name.len().saturating_sub(4)..) {
        Some(ext) if ext.eq_ignore_ascii_case(".exe") => &name[..name.len() - 4],
        _ => name,
    }
}

fn norm_app_field(value: &Option<String>) -> Option<String> {
    value.as_deref().map(app_stem).filter(|v| !v.is_empty()).map(str::to_ascii_lowercase)
}

pub fn executable_name_matches(rule: &str, image: &str) -> bool {
    let rule = app_stem(rule);
    !rule.is_empty() && rule.eq_ignore_ascii_case(app_stem(image))
}

/// Unix rules prefer the authored Linux name. An empty name must not mask the
/// Windows fallback, since the edit gate treats empty fields as absent.
pub fn unix_name_matches(app: &AppRef, name: &str) -> bool {
    app.linux_process_name.as_deref()
        .filter(|n| !app_stem(n).is_empty())
        .or(app.windows_image_name.as_deref())
        .is_some_and(|rule| executable_name_matches(rule, name))
}

// Bundle identifiers are not filenames. A final ".exe" is significant.
fn identifier(value: &Option<String>) -> Option<String> {
    value.as_deref().map(str::trim).filter(|v| !v.is_empty()).map(str::to_ascii_lowercase)
}

/// Do two app references identify the same executable (ignoring the human label)?
pub fn same_app(a: &AppRef, b: &AppRef) -> bool {
    norm_app_field(&a.linux_process_name) == norm_app_field(&b.linux_process_name)
        && norm_app_field(&a.windows_image_name) == norm_app_field(&b.windows_image_name)
        && identifier(&a.mac_bundle_id) == identifier(&b.mac_bundle_id)
        && norm_app_field(&a.android_package) == norm_app_field(&b.android_package)
}

/// Does `app` (a blocklist entry) identify the running `target`? Unlike [`same_app`], only the
/// fields the target actually carries are compared, so a desktop entry that names both a Windows
/// image and a Linux process still matches a Linux process by name alone.
pub fn app_matches(app: &AppRef, target: &AppRef) -> bool {
    let pairs = [
        (&app.android_package, &target.android_package),
        (&app.linux_process_name, &target.linux_process_name),
        (&app.windows_image_name, &target.windows_image_name),
    ];
    pairs.iter().any(|(a, t)| {
        let (a, t) = (norm_app_field(a), norm_app_field(t));
        a.is_some() && a == t
    }) || identifier(&app.mac_bundle_id).is_some_and(|id| identifier(&target.mac_bundle_id).as_ref() == Some(&id))
}

/// Whether `next` blocks at least everything `prev` blocked. Domains: every host `prev` sinkholes,
/// `next` must sinkhole too — checked over the base of each listed pattern plus a non-matching
/// sentinel, which is a sound and complete witness set for `is_host_blocked`. Apps: `next` must
/// still block every app `prev` blocked. Site rules: every feature of every site `prev` rules
/// must be at least as restricted in `next` (block > judge > allow), unless `next` hard-blocks the
/// whole site. The AI judge: `defaultAction` may not weaken (block > judge > allow), and the judge
/// may not be removed while `prev` relies on it — but editing tasks is not a relaxation, since
/// users must be able to update what they're working on mid-session. Equal or stricter policies
/// return true; any relaxation returns false. Mirrored in TS by
/// packages/core/src/restrictiveness.ts.
///
/// Glob and regex entries have no finite witness set, so they're compared conservatively instead:
/// removing one from `blockedDomains`, or adding one to `allowedDomains` while something it could
/// exempt is in force (a blocking default or a premade list), is a relaxation (see
/// [`removed_patterns`], [`added_exempting_patterns`]). A glob's filled-in sample still joins the
/// witnesses, so plain entries are checked against it.
///
/// This is what gates un-keyed policy edits: loosening enforcement requires the USB key, so a
/// false here is what forces the prompt.
pub fn is_at_least_as_restrictive(prev: &Policy, next: &Policy) -> bool {
    if prev.universal_soft_block && (!next.universal_soft_block
        || next.sites.keys().any(|id| !prev.sites.contains_key(id))
        || next.allowed_domains.iter().any(|host| !prev.allowed_domains.contains(host))) {
        return false;
    }
    if added_premade_exceptions(prev, next).next().is_some() {
        return false;
    }
    if !removed_patterns(prev, next).is_empty() || !added_exempting_patterns(prev, next).is_empty() {
        return false;
    }
    let mut hosts: Vec<String> = Vec::new();
    for pattern in prev
        .blocked_domains
        .iter()
        .chain(prev.allowed_domains.iter())
        .chain(next.blocked_domains.iter())
        .chain(next.allowed_domains.iter())
    {
        hosts.extend(pattern_witness(pattern));
    }
    hosts.extend(prev.site_network_domains());
    hosts.extend(next.site_network_domains());
    hosts.push(NO_MATCH_SENTINEL.to_string());

    for host in &hosts {
        if is_host_blocked(prev, host) && !is_host_blocked(next, host) {
            return false;
        }
    }

    if !prev
        .apps
        .iter()
        .all(|app| next.apps.iter().any(|candidate| same_app(candidate, app)))
    {
        return false;
    }

    // Loosening or removing a site rule opens feeds even though both policies let the hostname
    // through. Hard-blocking the site's primary host instead is at least as restrictive.
    for (site, rule) in prev.catalog_sites() {
        let hard_blocked = site
            .hosts
            .first()
            .is_some_and(|host| next.blocked_domains.iter().any(|domain| host_matches(host, domain)));
        if hard_blocked {
            continue;
        }
        match next.sites.get(&site.id) {
            Some(after) if site.at_least_as_restrictive(Some(rule), Some(after)) => {}
            _ => return false,
        }
    }

    if next.default_action.rank() < prev.default_action.rank() {
        return false;
    }
    if prev.judge.is_some() && next.judge.is_none() && prev.uses_judge() {
        return false;
    }

    // Direct set comparison rather than sampling hosts from each list: the lists are fixed and
    // shipped with the app (not user-editable subsets), so "every list prev had enabled is still
    // enabled in next" is exactly the restrictiveness condition — turning one off always frees
    // traffic, turning one on never does.
    prev.enabled_premade_lists
        .iter()
        .all(|id| next.enabled_premade_lists.contains(id))
}

// Check additions even on builds without embedded lists. A parent exception can also
// free listed descendants without the parent itself being listed.
pub fn added_premade_exceptions<'a>(prev: &'a Policy, next: &'a Policy) -> impl Iterator<Item = &'a String> {
    next.premade_exceptions.iter().filter(|domain| {
        !prev.enabled_premade_lists.is_empty() && !is_premade_exception(prev, domain)
    })
}

/// Glob/regex entries `prev` blocks that `next` no longer lists. Matched sets of patterns can't be
/// compared, so dropping or rewriting one always counts as unblocking it.
pub fn removed_patterns<'a>(prev: &'a Policy, next: &Policy) -> Vec<&'a String> {
    let kept: std::collections::HashSet<String> = next.blocked_domains.iter().map(|p| pattern_key(p)).collect();
    prev.blocked_domains
        .iter()
        .filter(|p| !is_plain_domain(p) && !kept.contains(&pattern_key(p)))
        .collect()
}

/// Glob/regex entries `next` newly allows while something they could exempt is in force: a
/// blocking default, or an enabled premade list.
pub fn added_exempting_patterns<'a>(prev: &Policy, next: &'a Policy) -> Vec<&'a String> {
    if next.default_action != RuleAction::Block && next.enabled_premade_lists.is_empty() {
        return Vec::new();
    }
    let had: std::collections::HashSet<String> = prev.allowed_domains.iter().map(|p| pattern_key(p)).collect();
    next.allowed_domains
        .iter()
        .filter(|p| !is_plain_domain(p) && !had.contains(&pattern_key(p)))
        .collect()
}

/// Domains a DNS-layer sinkhole (dnsmasq on Linux, the `/etc/hosts` splice on macOS) should
/// refuse: the user's own plain `blockedDomains` plus every domain in an enabled premade list,
/// minus anything exempted by `allowedDomains`. Glob/regex entries name no concrete host, so they
/// are left to the per-query layers (see [`PatternKind`]). Deliberately NOT fed into the
/// IP-resolution backstops (pf/nftables/WinDivert IP tables) — those resolve every entry to an IP
/// on a timer, and doing that for tens of thousands of premade-list domains would be prohibitively
/// expensive; premade lists rely on the DNS layer alone.
pub fn effective_dns_sinkhole_domains(policy: &Policy) -> std::collections::BTreeSet<String> {
    let mut out: std::collections::BTreeSet<String> =
        policy.blocked_domains.iter().filter(|p| is_plain_domain(p)).cloned().collect();
    let excepted = premade_exception_matcher(policy);
    for domain in premade_lists::expand_enabled(&policy.enabled_premade_lists) {
        if policy
            .allowed_domains
            .iter()
            .any(|p| host_matches(&domain, p))
            || excepted(&domain)
            || is_site_network_host(policy, &domain)
        {
            continue;
        }
        out.insert(domain);
    }
    out
}

/// Hostnames a DNS sinkhole must refuse while focus is active, independent of the user's policy,
/// because they exist to bypass local DNS filtering.
pub const DOH_BYPASS_HOSTS: &[&str] = &[
    "use-application-dns.net", // Firefox canary
    "dns.google",
    "dns.google.com",
    "cloudflare-dns.com",
    "one.one.one.one",
    "dns.quad9.net",
    "dns9.quad9.net",
    "dns10.quad9.net",
    "dns11.quad9.net",
    "doh.opendns.com",
    "familyshield.opendns.com",
    "adguard-dns.com",
    "dns.nextdns.io",
    "doh.cleanbrowsing.org",
    "dns.mullvad.net",
    "doh.xfinity.com",
    "dns0.eu",
    "doh.dns.sb",
    "dns.brave.com",
    "doh.pub",
    "dns.alidns.com",
];

/// Is `host` a DoH endpoint / canary that must be sinkholed while focus is active?
pub fn is_doh_bypass_host(host: &str) -> bool {
    DOH_BYPASS_HOSTS.iter().any(|p| host_matches(host, p))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::policy::DefaultAction;

    fn policy(blocked: &[&str], allowed: &[&str], default_action: RuleAction) -> Policy {
        Policy {
            blocked_domains: blocked.iter().map(|s| (*s).into()).collect(),
            allowed_domains: allowed.iter().map(|s| (*s).into()).collect(),
            default_action,
            judge: None,
            apps: Vec::new(),
            enabled_premade_lists: Vec::new(),
            sites: Default::default(),
            premade_exceptions: Vec::new(),
            universal_soft_block: false,
        }
    }

    fn with_site(mut p: Policy, id: &str, features: &[(&str, RuleAction)]) -> Policy {
        p.sites.insert(
            id.into(),
            crate::policy::SiteRule { features: features.iter().map(|(f, a)| ((*f).into(), *a)).collect() },
        );
        p
    }

    #[test]
    fn universal_setting_round_trips_and_exemptions_need_the_key() {
        let enabled = Policy { universal_soft_block: true, ..Default::default() };
        let round_trip: Policy = serde_json::from_value(serde_json::to_value(&enabled).unwrap()).unwrap();
        assert!(round_trip.universal_soft_block);
        assert!(!is_at_least_as_restrictive(&enabled, &Policy::default()));
        let mut exempt = enabled.clone();
        exempt.allowed_domains.push("example.com".into());
        assert!(!is_at_least_as_restrictive(&enabled, &exempt));
        exempt = enabled.clone();
        exempt.sites.insert("youtube".into(), Default::default());
        assert!(!is_at_least_as_restrictive(&enabled, &exempt));
        assert!(is_at_least_as_restrictive(&Policy::default(), &enabled));
    }

    #[test]
    fn a_site_rule_is_a_key_gated_relaxation_of_a_hard_block() {
        let hard = policy(&["reddit.com"], &[], RuleAction::Allow);
        let soft = with_site(policy(&[], &[], RuleAction::Allow), "reddit", &[]);
        assert!(!is_at_least_as_restrictive(&hard, &soft));
        assert!(is_at_least_as_restrictive(&soft, &hard));
        assert!(!is_at_least_as_restrictive(&soft, &policy(&[], &[], RuleAction::Allow)));
    }

    #[test]
    fn site_rules_let_site_and_asset_hosts_through_default_deny_and_premade_lists() {
        let mut p = with_site(policy(&[], &[], RuleAction::Block), "youtube", &[]);
        p.enabled_premade_lists = vec![PremadeListId::Social];
        assert!(!is_host_blocked(&p, "www.youtube.com"));
        assert!(!is_host_blocked(&p, "i.ytimg.com"));
        assert!(is_host_blocked(&p, "example.com"));
        p.blocked_domains = vec!["youtube.com".into()];
        assert!(is_host_blocked(&p, "www.youtube.com"));
    }

    #[test]
    fn loosening_any_feature_is_a_relaxation_and_tightening_is_not() {
        let base = with_site(policy(&[], &[], RuleAction::Allow), "youtube", &[]);
        let open_feed = with_site(policy(&[], &[], RuleAction::Allow), "youtube", &[("feed", RuleAction::Allow)]);
        let judged_feed = with_site(policy(&[], &[], RuleAction::Allow), "youtube", &[("feed", RuleAction::Judge)]);
        let blocked_content = with_site(policy(&[], &[], RuleAction::Allow), "youtube", &[("content", RuleAction::Block)]);
        assert!(!is_at_least_as_restrictive(&base, &open_feed));
        assert!(!is_at_least_as_restrictive(&base, &judged_feed));
        assert!(is_at_least_as_restrictive(&judged_feed, &base));
        assert!(is_at_least_as_restrictive(&base, &blocked_content));
        assert!(!is_at_least_as_restrictive(&blocked_content, &base));
        // Locked features can't be loosened by an override.
        let essentials = with_site(policy(&[], &[], RuleAction::Allow), "youtube", &[("essentials", RuleAction::Block)]);
        assert!(is_at_least_as_restrictive(&essentials, &base));
    }

    #[test]
    fn weakening_the_default_or_dropping_the_judge_is_a_relaxation() {
        let judge = crate::policy::JudgePolicy {
            tasks: vec![crate::policy::JudgeTask { id: "a".into(), title: "thesis".into(), notes: None }],
            avoid: vec![],
            fallback: DefaultAction::Allow,
        };
        let mut judged = policy(&[], &[], RuleAction::Judge);
        judged.judge = Some(judge.clone());
        assert!(!is_at_least_as_restrictive(&judged, &policy(&[], &[], RuleAction::Allow)));
        assert!(is_at_least_as_restrictive(&policy(&[], &[], RuleAction::Allow), &judged));
        assert!(!is_at_least_as_restrictive(&policy(&[], &[], RuleAction::Block), &judged));
        let mut dropped = judged.clone();
        dropped.judge = None;
        assert!(!is_at_least_as_restrictive(&judged, &dropped));
        // Editing tasks mid-session is allowed.
        let mut edited = judged.clone();
        edited.judge.as_mut().unwrap().tasks[0].title = "chapter two".into();
        assert!(is_at_least_as_restrictive(&judged, &edited));
    }

    use crate::policy::PremadeListId;

    #[test]
    fn enabling_a_premade_list_blocks_its_domains() {
        let p = policy(&[], &[], RuleAction::Allow);
        assert!(!is_host_blocked(&p, "amazon.com"));

        let mut with_shopping = p.clone();
        with_shopping.enabled_premade_lists = vec![PremadeListId::Shopping];
        assert!(is_host_blocked(&with_shopping, "amazon.com"));
        assert!(is_host_blocked(&with_shopping, "www.amazon.com"));
        // Not a subdomain wildcard: AWS console/login live under the same apex but must not be
        // collaterally blocked by the "shopping" list.
        assert!(!is_host_blocked(&with_shopping, "console.aws.amazon.com"));
        assert!(!is_host_blocked(&with_shopping, "signin.aws.amazon.com"));
    }

    #[test]
    fn premade_exceptions_fall_through_and_are_key_gated() {
        let mut before = policy(&[], &[], RuleAction::Allow);
        before.enabled_premade_lists = vec![PremadeListId::Shopping];
        let mut p = before.clone();
        p.premade_exceptions.push("amazon.com".into());
        assert!(!is_at_least_as_restrictive(&before, &p));
        assert!(is_at_least_as_restrictive(&p, &before));
        assert!(!is_host_blocked(&p, "www.amazon.com"));
        assert!(is_host_blocked(&p, "ebay.com"));
        assert!(!effective_dns_sinkhole_domains(&p).contains("amazon.com"));
        p.default_action = RuleAction::Block;
        assert!(is_host_blocked(&p, "amazon.com"));
        p.default_action = RuleAction::Allow;
        p.blocked_domains.push("amazon.com".into());
        assert!(is_host_blocked(&p, "amazon.com"));
        assert!(effective_dns_sinkhole_domains(&p).contains("amazon.com"));
    }

    #[test]
    fn allowed_domains_exempt_a_host_from_an_enabled_premade_list() {
        let mut p = policy(&[], &["amazon.com"], RuleAction::Allow);
        p.enabled_premade_lists = vec![PremadeListId::Shopping];
        assert!(!is_host_blocked(&p, "amazon.com"));
        // Other shopping domains stay blocked.
        assert!(is_host_blocked(&p, "ebay.com"));
    }

    #[test]
    fn enabling_a_premade_list_is_more_restrictive_and_disabling_one_is_a_relaxation() {
        let mut off = policy(&[], &[], RuleAction::Allow);
        let mut on = off.clone();
        on.enabled_premade_lists = vec![PremadeListId::Shopping];
        assert!(is_at_least_as_restrictive(&off, &on));
        assert!(!is_at_least_as_restrictive(&on, &off));

        off.enabled_premade_lists = vec![PremadeListId::Shopping, PremadeListId::Social];
        on.enabled_premade_lists = vec![PremadeListId::Shopping];
        assert!(!is_at_least_as_restrictive(&off, &on));
    }

    #[test]
    fn widening_the_allow_list_under_a_premade_list_is_a_relaxation() {
        let mut prev = policy(&[], &[], RuleAction::Allow);
        prev.enabled_premade_lists = vec![PremadeListId::Shopping];
        let mut next = prev.clone();
        next.allowed_domains = vec!["amazon.com".into()];
        assert!(!is_at_least_as_restrictive(&prev, &next));
        assert!(is_at_least_as_restrictive(&next, &prev));
    }

    #[test]
    fn host_matching_covers_subdomains_and_wildcards() {
        assert!(host_matches("reddit.com", "reddit.com"));
        assert!(host_matches("www.reddit.com", "reddit.com"));
        assert!(host_matches("a.b.reddit.com", "*.reddit.com"));
        assert!(host_matches("reddit.com", "*.reddit.com"));
        assert!(host_matches("REDDIT.COM", "reddit.com"));
        assert!(host_matches("reddit.com.", "reddit.com"));
        assert!(!host_matches("notreddit.com", "reddit.com"));
        assert!(!host_matches("reddit.com.evil.com", "reddit.com"));
    }

    #[test]
    fn globs_match_any_run_of_characters_and_cover_subdomains() {
        assert_eq!(pattern_kind("reddit.*"), PatternKind::Glob);
        assert_eq!(pattern_kind("*.reddit.com"), PatternKind::Domain);
        assert!(host_matches("reddit.com", "reddit.*"));
        assert!(host_matches("reddit.co.uk", "reddit.*"));
        assert!(host_matches("old.reddit.com", "reddit.*"));
        assert!(!host_matches("notreddit.com", "reddit.*"));
        assert!(host_matches("sportsbet.com", "*bet*.com"));
        assert!(host_matches("www.betfair.com", "*bet*.com"));
        assert!(!host_matches("example.com", "*bet*.com"));
        assert!(host_matches("news.ycombinator.com", "news.*.com"));
        assert!(host_matches("a.news.foo.com", "*.news.*.com"));
        assert!(host_matches("news.foo.com", "*.news.*.com"));
        assert!(host_matches("WWW.REDDIT.COM", "Reddit.*"));
    }

    #[test]
    fn regexes_are_case_insensitive_unanchored_and_cover_subdomains() {
        assert_eq!(pattern_kind("/bet/"), PatternKind::Regex);
        assert!(host_matches("sportsbet.io", "/bet/"));
        assert!(host_matches("www.reddit.com", r"/^reddit\.com$/"));
        assert!(!host_matches("reddit.com.evil.net", r"/^reddit\.com$/"));
        assert!(host_matches("CASINO.example", "/casino/"));
        assert!(host_matches("a1.cdn.net", r"/^a\d+\./"));
        assert!(!host_matches("ab.cdn.net", r"/^a\d+\./"));
        // An uncompilable regex matches nothing rather than panicking.
        assert!(!host_matches("anything.com", "/(/"));
    }

    #[test]
    fn only_plain_domains_reach_the_dns_sinkhole() {
        let p = policy(&["reddit.com", "*.x.com", "*bet*.com", "/casino/"], &[], RuleAction::Allow);
        let sinkhole = effective_dns_sinkhole_domains(&p);
        assert!(sinkhole.contains("reddit.com"));
        assert!(sinkhole.contains("*.x.com"));
        assert_eq!(sinkhole.len(), 2);
        assert!(is_host_blocked(&p, "sportsbet.com"));
        assert!(is_host_blocked(&p, "onlinecasino.org"));
    }

    #[test]
    fn dropping_or_narrowing_a_pattern_is_a_relaxation() {
        let prev = policy(&["*bet*.com", "/casino/"], &[], RuleAction::Allow);
        assert!(is_at_least_as_restrictive(&prev, &prev));
        assert!(is_at_least_as_restrictive(&prev, &policy(&["*BET*.com", "/casino/", "x.com"], &[], RuleAction::Allow)));
        assert!(!is_at_least_as_restrictive(&prev, &policy(&["/casino/"], &[], RuleAction::Allow)));
        assert!(!is_at_least_as_restrictive(&prev, &policy(&["x*.com", "/casino/"], &[], RuleAction::Allow)));
        assert!(!is_at_least_as_restrictive(&prev, &policy(&["*bet*.com", "/CASINO/"], &[], RuleAction::Allow)));
        // Replacing a plain domain with a glob that covers it is fine.
        assert!(is_at_least_as_restrictive(&policy(&["reddit.com"], &[], RuleAction::Allow), &policy(&["reddit.*"], &[], RuleAction::Allow)));
        assert!(!is_at_least_as_restrictive(&policy(&["reddit.com"], &[], RuleAction::Allow), &policy(&["redd.*"], &[], RuleAction::Allow)));
    }

    #[test]
    fn allowing_a_pattern_is_a_relaxation_only_when_it_can_exempt_something() {
        let open = policy(&[], &[], RuleAction::Allow);
        assert!(is_at_least_as_restrictive(&open, &policy(&[], &["*.edu"], RuleAction::Allow)));
        let closed = policy(&[], &["docs.rs"], RuleAction::Block);
        assert!(!is_at_least_as_restrictive(&closed, &policy(&[], &["docs.rs", "*.edu"], RuleAction::Block)));
        assert!(!is_at_least_as_restrictive(&closed, &policy(&[], &["docs.rs", "/wiki/"], RuleAction::Block)));
        let mut premade = open.clone();
        premade.enabled_premade_lists = vec![PremadeListId::Shopping];
        let mut exempted = premade.clone();
        exempted.allowed_domains = vec!["amazon.*".into()];
        assert!(!is_at_least_as_restrictive(&premade, &exempted));
        assert!(is_at_least_as_restrictive(&exempted, &premade));
    }

    #[test]
    fn blocked_list_wins_and_allow_list_exempts() {
        let p = policy(&["reddit.com"], &["docs.reddit.com"], RuleAction::Allow);
        assert!(is_host_blocked(&p, "reddit.com"));
        // Block wins when a host matches both lists — the normalizer is expected to prevent this,
        // but enforcement must fail safe if it ever slips through.
        assert!(is_host_blocked(&p, "docs.reddit.com"));
        assert!(!is_host_blocked(&p, "example.com"));
    }

    #[test]
    fn default_action_governs_hosts_on_neither_list() {
        let open = policy(&[], &[], RuleAction::Allow);
        assert!(!is_host_blocked(&open, "example.com"));

        let closed = policy(&[], &["docs.rs"], RuleAction::Block);
        assert!(is_host_blocked(&closed, "example.com"));
        assert!(!is_host_blocked(&closed, "docs.rs"));
        assert!(!is_host_blocked(&closed, "sub.docs.rs"));
    }

    /// `defaultAction: judge` must not sinkhole unlisted hosts at the DNS layer — that would
    /// stop the page from ever loading, so the extension's `judgeRequest` (which is what's
    /// actually supposed to decide unlisted hosts) never runs.
    #[test]
    fn a_judged_default_lets_unlisted_hosts_through() {
        let mut smart = policy(&[], &[], RuleAction::Judge);
        assert!(!is_host_blocked(&smart, "example.com"));
        // Hard lists still win under a judged default.
        smart.blocked_domains = vec!["evil.com".into()];
        assert!(is_host_blocked(&smart, "evil.com"));
    }

    #[test]
    fn adding_a_blocked_domain_is_more_restrictive() {
        let prev = policy(&["reddit.com"], &[], RuleAction::Allow);
        let next = policy(&["reddit.com", "x.com"], &[], RuleAction::Allow);
        assert!(is_at_least_as_restrictive(&prev, &next));
        assert!(!is_at_least_as_restrictive(&next, &prev));
    }

    #[test]
    fn switching_the_default_to_block_is_more_restrictive() {
        let open = policy(&[], &[], RuleAction::Allow);
        let closed = policy(&[], &[], RuleAction::Block);
        assert!(is_at_least_as_restrictive(&open, &closed));
        assert!(!is_at_least_as_restrictive(&closed, &open));
    }

    /// Widening an allow list under a block-by-default policy frees traffic, so it must be
    /// treated as a relaxation and require the key.
    #[test]
    fn widening_an_allow_list_is_a_relaxation() {
        let prev = policy(&[], &["docs.rs"], RuleAction::Block);
        let next = policy(&[], &["docs.rs", "reddit.com"], RuleAction::Block);
        assert!(!is_at_least_as_restrictive(&prev, &next));
        assert!(is_at_least_as_restrictive(&next, &prev));
    }

    #[test]
    fn an_identical_policy_is_at_least_as_restrictive() {
        let p = policy(&["reddit.com"], &["docs.rs"], RuleAction::Block);
        assert!(is_at_least_as_restrictive(&p, &p));
    }

    #[test]
    fn dropping_a_blocked_app_is_a_relaxation() {
        let app = |name: &str| AppRef {
            windows_image_name: Some(name.into()),
            linux_process_name: None,
            mac_bundle_id: None,
            android_package: None,
            label: name.into(),
        };
        let mut prev = policy(&[], &[], RuleAction::Allow);
        prev.apps = vec![app("chrome.exe")];
        let next = policy(&[], &[], RuleAction::Allow);
        assert!(!is_at_least_as_restrictive(&prev, &next));
        assert!(is_at_least_as_restrictive(&next, &prev));
    }

    #[test]
    fn bundle_ids_are_not_executable_names() {
        let app = AppRef { mac_bundle_id: Some("com.example.game".into()), ..Default::default() };
        let changed = AppRef { mac_bundle_id: Some("com.example.game.exe".into()), ..Default::default() };
        assert!(!same_app(&app, &changed));
        assert!(!app_matches(&app, &changed));
    }

    #[test]
    fn windows_matching_agrees_with_edits() {
        assert!(executable_name_matches(" Chrome.EXE ", "chrome"));
        assert!(executable_name_matches("chrome", "Chrome.exe"));
        assert!(!executable_name_matches("chrome.exe.exe", "chrome.exe"));
        assert!(!executable_name_matches("chrome", "chrome-helper.exe"));
        assert!(!executable_name_matches("", ".exe"));
    }

    /// `.exe` is stripped when comparing, so the same app authored from different platforms is
    /// recognized as the same executable and does not read as a relaxation.
    #[test]
    fn app_identity_ignores_the_exe_suffix_and_label() {
        let mut prev = policy(&[], &[], RuleAction::Allow);
        prev.apps = vec![AppRef {
            windows_image_name: Some("Chrome.EXE".into()),
            linux_process_name: None,
            mac_bundle_id: None,
            android_package: None,
            label: "Chrome".into(),
        }];
        let mut next = policy(&[], &[], RuleAction::Allow);
        next.apps = vec![AppRef {
            windows_image_name: Some("chrome".into()),
            linux_process_name: None,
            mac_bundle_id: None,
            android_package: None,
            label: "Google Chrome".into(),
        }];
        assert!(is_at_least_as_restrictive(&prev, &next));
    }

    #[test]
    fn doh_endpoints_and_the_firefox_canary_are_bypass_hosts() {
        assert!(is_doh_bypass_host("dns.google"));
        assert!(is_doh_bypass_host("use-application-dns.net"));
        assert!(is_doh_bypass_host("chrome.cloudflare-dns.com"));
        assert!(!is_doh_bypass_host("example.com"));
    }
}
