//! Frames exchanged between the native-messaging host (talysman-natmsg) and the browser
//! extension, shared by the Unix and Windows hosts so both speak exactly one protocol.
//!
//! The host tracks the daemon's blocking state ([`Blocking`]) and, per extension connection, what
//! that extension build can enforce ([`ExtensionCaps`], from its `hello`). [`state_frame`] then
//! resolves the policy into the frame the extension applies:
//!
//! - `judge` actions are pre-resolved to the judge's fallback when AI filtering isn't available,
//!   so the extension never waits on a judge that can't answer;
//! - every enabled site the extension's catalog doesn't know is hard-blocked (its hosts are folded
//!   into `blockedDomains`), so a daemon with a newer catalog fails closed on an older extension.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{json, Value};

use crate::natmsg_legacy;
use crate::model::ConfirmWhenOff;
use crate::policy::{DefaultAction, JudgePolicy, Policy, RuleAction};
use crate::site_catalog::CatalogSite;

/// The site-rule protocol generation this host speaks. Extensions advertise theirs as
/// `siteCapability`; anything older gets the legacy frame (see `natmsg_legacy`).
pub const SITE_CAPABILITY: u64 = 3;

/// The daemon state the host mirrors from `getState` and pushed events.
#[derive(Clone, Default, PartialEq)]
pub struct Blocking {
    pub active: bool,
    pub policy: Policy,
    pub handshake_enabled: bool,
    pub smart_filtering_enabled: bool,
    /// The "are you sure?" prompt while focus is off (`ServiceState.confirm`).
    pub confirm: Option<ConfirmWhenOff>,
}

impl Blocking {
    /// Replace the policy from a `getState` result or `policyChanged` payload. A payload that
    /// doesn't parse keeps the previous policy — never fall open to an empty one.
    pub fn apply_policy_json(&mut self, policy: &Value) {
        match serde_json::from_value::<Policy>(policy.clone()) {
            Ok(policy) => self.policy = policy,
            Err(error) => eprintln!("talysman-natmsg: ignoring unparseable policy: {error}"),
        }
    }

    /// Replace the prompt from a `getState` result or `confirmChanged` payload (`null` clears it).
    /// One that doesn't parse clears it too: unlike the policy, this only ever adds friction.
    pub fn apply_confirm_json(&mut self, confirm: &Value) {
        self.confirm = serde_json::from_value(confirm.clone()).unwrap_or_else(|error| {
            if !confirm.is_null() {
                eprintln!("talysman-natmsg: ignoring unparseable confirm prompt: {error}");
            }
            None
        });
    }

    /// The judge policy, if AI filtering can actually answer right now.
    pub fn available_judge(&self) -> Option<&JudgePolicy> {
        self.policy
            .judge
            .as_ref()
            .filter(|judge| self.smart_filtering_enabled && !judge.tasks.is_empty())
    }

    /// Resolve `judge` to the judge's fallback when no judge can answer.
    pub fn resolve(&self, action: RuleAction) -> RuleAction {
        if action != RuleAction::Judge || self.available_judge().is_some() {
            return action;
        }
        self.policy.judge.as_ref().map_or(DefaultAction::Allow, |judge| judge.fallback).into()
    }

    /// Site rules resolved for the extension: sites `enforceable` accepts get their effective
    /// feature actions; every other enabled site is returned as hosts to hard-block.
    pub fn resolve_sites(
        &self,
        enforceable: impl Fn(&CatalogSite, &crate::policy::SiteRule) -> bool,
    ) -> (BTreeMap<String, BTreeMap<String, RuleAction>>, Vec<String>) {
        let mut sites = BTreeMap::new();
        let mut hard_blocked = Vec::new();
        for (site, rule) in self.policy.catalog_sites() {
            if enforceable(site, rule) {
                let features = site
                    .effective(Some(rule))
                    .into_iter()
                    .map(|(feature, action)| (feature, self.resolve(action)))
                    .collect();
                sites.insert(site.id.clone(), features);
            } else {
                hard_blocked.extend(site.hosts.iter().cloned());
            }
        }
        (sites, hard_blocked)
    }

    /// Site rules need the extension's handshake: without it nothing enforces them in the page.
    pub fn handshake_required(&self) -> bool {
        self.handshake_enabled || self.policy.universal_soft_block || self.policy.catalog_sites().next().is_some()
    }
}

/// What one connected extension build can enforce, from its `hello` frame.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ExtensionCaps {
    pub site_capability: u64,
    /// Catalog site ids the extension build knows.
    pub site_ids: BTreeSet<String>,
    /// LEGACY-COMPAT(v5): the pre-v5 `softBlockCapability`.
    pub legacy_soft_capability: u64,
}

impl ExtensionCaps {
    pub fn from_hello(hello: &Value) -> Self {
        ExtensionCaps {
            site_capability: hello.get("siteCapability").and_then(Value::as_u64).unwrap_or(0),
            site_ids: hello
                .get("siteIds")
                .and_then(Value::as_array)
                .map(|ids| ids.iter().filter_map(Value::as_str).map(str::to_string).collect())
                .unwrap_or_default(),
            legacy_soft_capability: hello.get("softBlockCapability").and_then(Value::as_u64).unwrap_or(0),
        }
    }

    pub fn speaks_site_rules(&self) -> bool {
        self.site_capability >= SITE_CAPABILITY
    }
}

/// The `state` frame for one extension.
pub fn state_frame(blocking: &Blocking, caps: &ExtensionCaps) -> Value {
    if !caps.speaks_site_rules() {
        return natmsg_legacy::legacy_state_frame(blocking, caps); // LEGACY-COMPAT(v5)
    }
    let (sites, hard_blocked) = blocking.resolve_sites(|site, _| caps.site_ids.contains(&site.id));
    let mut blocked_domains = blocking.policy.blocked_domains.clone();
    blocked_domains.extend(hard_blocked);
    let sites: BTreeMap<String, Value> = sites
        .into_iter()
        .map(|(id, features)| (id, json!({ "features": features })))
        .collect();
    json!({
        "type": "state",
        "active": blocking.active,
        "blockedDomains": blocked_domains,
        "allowedDomains": blocking.policy.allowed_domains,
        "defaultAction": blocking.resolve(blocking.policy.default_action),
        "enabledPremadeLists": blocking.policy.enabled_premade_lists,
        "premadeExceptions": blocking.policy.premade_exceptions,
        "sites": sites,
        "universalSoftBlock": blocking.policy.universal_soft_block && blocking.smart_filtering_enabled,
        "judge": blocking.available_judge(),
        "handshakeEnabled": blocking.handshake_required(),
        "confirm": confirm_frame(blocking),
    })
}

/// The extension's "are you sure?" interstitial while focus is off: plain block/allow, which its
/// `decide()` evaluates the same way as the active policy. Soft-blocked sites ask too, so their
/// hosts are folded into `blockedDomains` — with focus off nothing hides features in the page, so
/// the whole site is the thing to ask about. Premade lists are static DNR rulesets the extension
/// can only toggle, not query, so they aren't part of it.
fn confirm_frame(blocking: &Blocking) -> Value {
    match &blocking.confirm {
        Some(confirm) if !blocking.active => json!({
            "blockedDomains": confirm
                .policy
                .blocked_domains
                .iter()
                .cloned()
                .chain(confirm.policy.catalog_sites().flat_map(|(site, _)| site.hosts.iter().cloned()))
                .collect::<Vec<_>>(),
            "allowedDomains": confirm.policy.allowed_domains,
            "defaultAction": confirm.policy.default_action,
            "message": confirm.message,
        }),
        _ => Value::Null,
    }
}

/// `judgeRequest` RPC params from the extension's `judge-request` frame. The daemon attaches the
/// judge policy; the extension only describes the page.
pub fn judge_request_params(frame: &Value) -> Value {
    let content = frame
        .get("content")
        .cloned()
        .unwrap_or_else(|| natmsg_legacy::legacy_judge_content(frame)); // LEGACY-COMPAT(v5)
    let mut params = json!({
        "requestId": frame.get("requestId").cloned().unwrap_or(Value::Null),
        "url": frame.get("url").cloned().unwrap_or(Value::Null),
        "title": frame.get("title").cloned().unwrap_or_else(|| json!("")),
        "content": content,
    });
    if let Some(context) = frame.get("context").filter(|context| context.is_object()) {
        params["context"] = json!({
            "site": context.get("site").cloned().unwrap_or(Value::Null),
            "feature": context.get("feature").cloned().unwrap_or(Value::Null),
        });
    }
    if frame.get("purpose").and_then(Value::as_str) == Some("universal") {
        params["purpose"] = json!("universal");
    }
    params
}

/// The outbound `judge-result` frame for a `judgeResult` event. Pure relay.
pub fn judge_result_frame(payload: &Value, caps: &ExtensionCaps) -> Value {
    let mut frame = json!({
        "type": "judge-result",
        "requestId": payload.get("requestId").cloned().unwrap_or(Value::Null),
        "url": payload.get("url").cloned().unwrap_or(Value::Null),
        "verdict": payload.get("verdict").cloned().unwrap_or(Value::Null),
        "reason": payload.get("reason").cloned().unwrap_or(Value::Null),
    });
    if let Some(regions) = payload.get("regions") {
        frame["regions"] = regions.clone();
    }
    if !caps.speaks_site_rules() {
        natmsg_legacy::add_legacy_judge_result_fields(&mut frame); // LEGACY-COMPAT(v5)
    }
    frame
}

/// Service calls the extension may make through the host, for the blocked page's unlock popup:
/// read-only popup info, the *keyless* pool-unlock commands, the write-only blocked-visit count
/// (never `getStats`, so a page can't read the user's history back), and `enableFocus` for the
/// "are you sure?" page's "turn on focus mode instead" (it only ever adds blocking). Everything else
/// (overrides, config edits, emergency unlocks) stays in the desktop app, so a compromised page can
/// at most spend the user's own daily pool budget.
const RELAYED_COMMANDS: &[&str] = &["requestPoolUnlock", "confirmPoolUnlock", "cancelPoolUnlock"];

/// Validate an extension `service-request` frame (`{requestId, method, params}`) against the
/// allowlist. Returns the extension's request id and the RPC `(method, params)` to send.
pub fn relay_request(frame: &Value) -> Option<(Value, String, Value)> {
    let request_id = frame.get("requestId").filter(|id| id.is_string() || id.is_number())?.clone();
    let method = frame.get("method")?.as_str()?;
    let params = frame.get("params").cloned().unwrap_or(Value::Null);
    let allowed = match method {
        "getPopupInfo" => params.pointer("/target/kind").and_then(Value::as_str) == Some("url"),
        // Write-only: the service drops it unless the user opted in to blocked-site stats.
        "recordBlockedSite" => params.get("host").is_some_and(Value::is_string),
        "enableFocus" => true,
        "applyCommand" => {
            params.get("dryRun").is_none()
                && params
                    .pointer("/command/type")
                    .and_then(Value::as_str)
                    .is_some_and(|t| RELAYED_COMMANDS.contains(&t))
        }
        _ => false,
    };
    allowed.then(|| (request_id, method.to_string(), params))
}

/// The `service-response` frame answering a relayed request.
pub fn relay_response_frame(request_id: &Value, response: &Value) -> Value {
    if response.get("ok").and_then(Value::as_bool) == Some(true) {
        json!({ "type": "service-response", "requestId": request_id, "ok": true, "result": response.get("result").cloned().unwrap_or(Value::Null) })
    } else {
        json!({
            "type": "service-response",
            "requestId": request_id,
            "ok": false,
            "code": response.get("code").cloned().unwrap_or_else(|| json!("INTERNAL")),
            "message": response.get("message").cloned().unwrap_or_else(|| json!("Request failed")),
        })
    }
}

/// A `service-response` refusing a request the host won't relay.
pub fn relay_refused_frame(frame: &Value) -> Value {
    json!({
        "type": "service-response",
        "requestId": frame.get("requestId").cloned().unwrap_or(Value::Null),
        "ok": false,
        "code": "BAD_REQUEST",
        "message": "The extension may not make that request.",
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::policy::{JudgeTask, SiteRule};

    fn caps(ids: &[&str]) -> ExtensionCaps {
        ExtensionCaps {
            site_capability: SITE_CAPABILITY,
            site_ids: ids.iter().map(|id| id.to_string()).collect(),
            legacy_soft_capability: 1,
        }
    }

    fn judge() -> JudgePolicy {
        JudgePolicy {
            tasks: vec![JudgeTask { id: "a".into(), title: "Write the thesis".into(), notes: None }],
            avoid: vec!["sports".into()],
            fallback: DefaultAction::Block,
        }
    }

    fn blocking() -> Blocking {
        let mut policy = Policy::default();
        policy.blocked_domains = vec!["example.com".into()];
        policy.default_action = RuleAction::Judge;
        policy.judge = Some(judge());
        policy.sites.insert("reddit".into(), SiteRule { features: [("content".to_string(), RuleAction::Judge)].into() });
        policy.sites.insert("youtube".into(), SiteRule::default());
        policy.sites.insert("from-the-future".into(), SiteRule::default());
        Blocking { active: true, policy, handshake_enabled: false, smart_filtering_enabled: true, confirm: None }
    }

    #[test]
    fn universal_flag_and_regions_survive_native_transport() {
        let mut blocking = Blocking { active: true, smart_filtering_enabled: true,
            policy: Policy { universal_soft_block: true, ..Default::default() }, ..Default::default() };
        assert_eq!(state_frame(&blocking, &caps(&[]))["universalSoftBlock"], true);
        blocking.smart_filtering_enabled = false;
        assert_eq!(state_frame(&blocking, &caps(&[]))["universalSoftBlock"], false);
        let params = judge_request_params(&json!({ "requestId": "u", "purpose": "universal", "content": "{}" }));
        assert_eq!(params["purpose"], "universal");
        let result = judge_result_frame(&json!({ "requestId": "u", "regions": [1, 2] }), &caps(&[]));
        assert_eq!(result["regions"], json!([1, 2]));
    }

    #[test]
    fn resolves_site_features_and_hard_blocks_sites_the_extension_does_not_know() {
        let frame = state_frame(&blocking(), &caps(&["reddit"]));
        assert_eq!(frame["sites"]["reddit"]["features"]["content"], "judge");
        assert_eq!(frame["sites"]["reddit"]["features"]["feed"], "block");
        assert!(frame["sites"].get("youtube").is_none());
        assert!(frame["sites"].get("from-the-future").is_none());
        assert_eq!(frame["blockedDomains"], json!(["example.com", "youtube.com", "youtu.be"]));
        assert_eq!(frame["defaultAction"], "judge");
        assert_eq!(frame["judge"]["tasks"][0]["title"], "Write the thesis");
        assert_eq!(frame["handshakeEnabled"], true);
        assert!(frame.get("softBlockedSites").is_none());
        assert!(frame.get("intent").is_none());
    }

    #[test]
    fn judge_actions_fall_back_when_ai_filtering_is_unavailable() {
        let mut b = blocking();
        b.smart_filtering_enabled = false;
        let frame = state_frame(&b, &caps(&["reddit", "youtube"]));
        assert!(frame["judge"].is_null());
        assert_eq!(frame["defaultAction"], "block");
        assert_eq!(frame["sites"]["reddit"]["features"]["content"], "block");
        assert_eq!(frame["sites"]["youtube"]["features"]["content"], "allow");
    }

    #[test]
    fn tasks_without_judge_rules_enforce_exactly_like_ai_filtering_off() {
        let mut policy = Policy::default();
        policy.blocked_domains = vec!["example.com".into()];
        policy.judge = Some(judge());
        policy.sites.insert("reddit".into(), SiteRule::default());
        let on = Blocking { active: true, policy, handshake_enabled: false, smart_filtering_enabled: true, confirm: None };
        let off = Blocking { smart_filtering_enabled: false, ..on.clone() };
        let caps = caps(&["reddit"]);
        let (mut on_frame, mut off_frame) = (state_frame(&on, &caps), state_frame(&off, &caps));
        // The task list rides along for a future judge rule, but nothing in the frame acts on it.
        on_frame.as_object_mut().unwrap().remove("judge");
        off_frame.as_object_mut().unwrap().remove("judge");
        assert_eq!(on_frame, off_frame);
    }

    #[test]
    fn relays_judge_requests_and_results() {
        let params = judge_request_params(&json!({
            "type": "judge-request", "requestId": "r1", "url": "https://a.test/", "title": "A",
            "content": "text", "context": { "site": "reddit", "feature": "content", "extra": 1 },
        }));
        assert_eq!(params, json!({
            "requestId": "r1", "url": "https://a.test/", "title": "A", "content": "text",
            "context": { "site": "reddit", "feature": "content" },
        }));
        let frame = judge_result_frame(&json!({ "requestId": "r1", "url": "u", "verdict": "block", "reason": "off-task" }), &caps(&[]));
        assert_eq!(frame["verdict"], "block");
        assert!(frame.get("relevant").is_none());
    }

    #[test]
    fn the_confirm_prompt_is_sent_only_while_focus_is_off() {
        let mut policy = Policy::default();
        policy.blocked_domains = vec!["reddit.com".into()];
        let mut blocking = Blocking::default();
        blocking.apply_confirm_json(&json!({ "policy": policy, "message": "Really?" }));
        let caps = ExtensionCaps { site_capability: SITE_CAPABILITY, ..Default::default() };
        let frame = state_frame(&blocking, &caps);
        assert_eq!(frame["confirm"]["blockedDomains"], json!(["reddit.com"]));
        assert_eq!(frame["confirm"]["defaultAction"], json!("allow"));
        assert_eq!(frame["confirm"]["message"], json!("Really?"));

        // A soft-blocked site asks about the whole site.
        let mut soft = policy.clone();
        soft.sites.insert("youtube".into(), SiteRule::default());
        blocking.apply_confirm_json(&json!({ "policy": soft, "message": "Really?" }));
        let hosts = state_frame(&blocking, &caps)["confirm"]["blockedDomains"].clone();
        assert_eq!(hosts[0], json!("reddit.com"));
        assert!(hosts.as_array().unwrap().contains(&json!("youtube.com")), "{hosts}");
        blocking.apply_confirm_json(&json!({ "policy": policy, "message": "Really?" }));

        blocking.active = true;
        assert!(state_frame(&blocking, &caps)["confirm"].is_null());

        blocking.active = false;
        blocking.apply_confirm_json(&Value::Null);
        assert!(state_frame(&blocking, &caps)["confirm"].is_null());
    }

    #[test]
    fn keeps_the_previous_policy_when_a_payload_does_not_parse() {
        let mut b = blocking();
        b.apply_policy_json(&json!({ "defaultAction": "sideways" }));
        assert_eq!(b.policy.default_action, RuleAction::Judge);
    }

    #[test]
    fn only_popup_info_and_keyless_pool_commands_are_relayed() {
        let ok = |frame: Value| relay_request(&frame).is_some();
        assert!(ok(json!({ "requestId": 1, "method": "getPopupInfo", "params": { "target": { "kind": "url", "url": "https://x.com" } } })));
        assert!(ok(json!({ "requestId": "a", "method": "applyCommand", "params": { "command": { "type": "requestPoolUnlock", "pools": [] } } })));
        assert!(!ok(json!({ "requestId": 1, "method": "applyCommand", "params": { "command": { "type": "emergencyUnlock" } } })));
        assert!(!ok(json!({ "requestId": 1, "method": "applyCommand", "params": { "command": { "type": "startOverrideAll" } } })));
        assert!(!ok(json!({ "requestId": 1, "method": "applyCommand", "params": { "command": { "type": "confirmPoolUnlock" }, "dryRun": true } })));
        assert!(!ok(json!({ "requestId": 1, "method": "getPopupInfo", "params": { "target": { "kind": "app", "app": {} } } })));
        assert!(ok(json!({ "requestId": 1, "method": "recordBlockedSite", "params": { "host": "reddit.com" } })));
        assert!(ok(json!({ "requestId": 1, "method": "enableFocus", "params": null })));
        assert!(!ok(json!({ "requestId": 1, "method": "disableFocus", "params": null })));
        assert!(!ok(json!({ "requestId": 1, "method": "getStats", "params": {} })));
        assert!(!ok(json!({ "requestId": 1, "method": "clearBlockedSiteStats", "params": {} })));
        assert!(!ok(json!({ "requestId": 1, "method": "pairKey", "params": {} })));
        assert!(!ok(json!({ "method": "getPopupInfo", "params": { "target": { "kind": "url", "url": "x" } } })));
        let refused = relay_response_frame(&json!(7), &json!({ "ok": false, "code": "POOL_EXHAUSTED", "message": "none left" }));
        assert_eq!(refused["code"], "POOL_EXHAUSTED");
        assert_eq!(relay_response_frame(&json!(7), &json!({ "ok": true, "result": { "a": 1 } }))["result"]["a"], 1);
    }
}
