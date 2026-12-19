//! Serde types mirroring packages/shared/src/{policy,schedule,protocol,events}.ts. Field
//! names are camelCase to match the TS wire format exactly.

use serde::{Deserialize, Serialize};

/// The policy model is defined once in `talysman_common::policy` and re-exported here so every
/// backend accepts and emits byte-identical JSON. Re-exported (rather than referenced through
/// its full path) to keep `crate::model::Policy` working for the rest of this crate.
pub use crate::policy::{AppRef, DefaultAction, JudgePolicy, Policy, PremadeListId, RuleAction, SiteRule};

/// A named policy the user can switch between (mirrors packages/shared/src/profile.ts). Focus
/// enforces exactly one profile at a time; schedule windows may switch which one.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    #[serde(default = "default_profile_color")]
    pub color: String,
    #[serde(default)]
    pub policy: Policy,
}

pub const DEFAULT_PROFILE_ID: &str = "profile-default";
pub const DEFAULT_PROFILE_NAME: &str = "Default";
include!(concat!(env!("OUT_DIR"), "/palette.rs"));
/// Mirrors MAX_PROFILE_NAME_LENGTH in packages/shared/src/profile.ts.
pub const MAX_PROFILE_NAME_LENGTH: usize = 40;

fn default_profile_color() -> String {
    DEFAULT_PROFILE_COLOR.to_string()
}

impl Default for Profile {
    fn default() -> Self {
        Profile {
            id: DEFAULT_PROFILE_ID.to_string(),
            name: DEFAULT_PROFILE_NAME.to_string(),
            color: DEFAULT_PROFILE_COLOR.to_string(),
            policy: Policy::default(),
        }
    }
}

impl Profile {
    /// Wrap a bare policy as the default profile (used when migrating pre-profile state).
    pub fn from_policy(policy: Policy) -> Self {
        Profile {
            policy,
            ..Profile::default()
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleWindow {
    pub id: String,
    pub days: Vec<String>,
    pub start: String,
    pub end: String,
    /// Blocking profile this window switches to; `None` keeps whatever is already active.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub locked: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Schedule {
    #[serde(default)]
    pub windows: Vec<ScheduleWindow>,
}

/// Optional, opt-in enforcement settings (mirrors packages/shared/src/settings.ts).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// Browser handshake dead-man's switch. Default off. Turning it off is key-gated.
    #[serde(default)]
    pub browser_handshake_enabled: bool,
    /// Whether the tray helper should show its icon. Purely cosmetic — never key-gated. Default on.
    #[serde(default = "default_true")]
    pub tray_icon_enabled: bool,
    /// Whether UIs show the streak badge. Display-only (the streak is still recorded) — never
    /// key-gated. Default on.
    #[serde(default = "default_true")]
    pub streak_badge_enabled: bool,
    /// Runtime/product capability. Production keeps this false and uses classic filtering.
    #[serde(default)]
    pub smart_filtering_enabled: bool,
    /// Opt-in: count blocked site visits per day for the Stats page. Kept on this machine only.
    /// Default off; turning it off deletes what was recorded. Never key-gated.
    #[serde(default)]
    pub blocked_site_stats_enabled: bool,
    /// While focus is off, the browser extension asks "are you sure?" before opening a website the
    /// default profile hard- or soft-blocks. Never key-gated.
    #[serde(default)]
    pub confirm_when_off_enabled: bool,
    /// Custom text for that prompt; empty means the default "Are you sure?".
    #[serde(default)]
    pub confirm_message: String,
    /// Authoring opt-in: block/allow list entries written as `/…/` are taken as regular
    /// expressions. Enforcement honors a regex entry either way, so turning this off never
    /// loosens anything. Never key-gated. Default off.
    #[serde(default)]
    pub regex_domain_patterns_enabled: bool,
    /// Windows-only, opt-in hardening (see removal-resistant-mode.md): while on, the service
    /// re-asserts its service DACL, SafeBoot registration, file ACLs, and firewall rules on a
    /// self-heal tick, so `sc stop`, services.msc, Task Manager, and Safe Mode all stop being
    /// one-step removal paths. Default off; turning it off (or uninstalling) fully reverses every
    /// hardening change. Windows enforcement only — other platforms ignore this field.
    #[serde(default)]
    pub removal_resistant_mode: bool,
    /// Consent was revoked, but Windows cleanup has not been confirmed.
    #[serde(default)]
    pub removal_recovery_pending: bool,
}

fn default_true() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            browser_handshake_enabled: false,
            tray_icon_enabled: true,
            streak_badge_enabled: true,
            smart_filtering_enabled: false,
            blocked_site_stats_enabled: false,
            confirm_when_off_enabled: false,
            confirm_message: String::new(),
            regex_domain_patterns_enabled: false,
            removal_resistant_mode: false,
            removal_recovery_pending: false,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PairedKey {
    pub id: String,
    pub label: String,
    pub serial_ambiguous: bool,
    pub paired_at: u64,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FocusSource {
    #[serde(alias = "recover")]
    User,
    Schedule,
    Boot,
}

impl Default for FocusSource {
    fn default() -> Self {
        FocusSource::Boot
    }
}

/// Mirrors `TransitionKind` in packages/shared/src/protocol.ts (architecture §7/Phase 7).
/// `camelCase` (not `lowercase`) so multi-word variants serialize as `scheduleFired` /
/// `keyPresent` rather than collapsing to one unreadable token.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TransitionKind {
    FocusOn,
    FocusOff,
    ScheduleFired,
    KeyPresent,
    KeyAbsent,
}

/// One entry in the exact-usage transition log (`PersistentState::usage_log`), drained by the
/// `drainUsage` RPC and mirrored by `UsageTransition` in packages/shared/src/protocol.ts.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UsageTransition {
    /// Monotonically increasing per device; the drain cursor.
    pub seq: u64,
    /// Epoch ms.
    pub at: u64,
    pub kind: TransitionKind,
    pub source: FocusSource,
}

/// The authoritative snapshot returned by `getState` and broadcast on changes (protocol 6).
///
/// `focusActive` and `policy` keep their v5 meaning for the natmsg hosts, tray, and CLIs: whether
/// anything is enforced, and the single flat policy the network layer and the extension enforce
/// (see `talysman_engine::effective::flatten_network`). Everything about profiles, schedules,
/// overrides, pools, and the streak is in `engine`.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceState {
    pub protocol_version: u32,
    pub service_version: String,
    pub focus_active: bool,
    pub focus_source: FocusSource,
    pub policy: Policy,
    pub engine: talysman_engine::EngineSnapshot,
    pub settings: Settings,
    pub paired_keys: Vec<PairedKey>,
    pub key_present: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub present_key_id: Option<String>,
    /// Some active profile is held by a locked window.
    pub schedule_locked: bool,
    /// What to ask about while focus is off (`Settings::confirm_when_off_enabled`); `None` otherwise.
    pub confirm: Option<ConfirmWhenOff>,
}

/// The extension's "are you sure?" prompt while focus is off: the default profile's website
/// blocking (hard blocks, and site rules that restrict something), minus the AI judge and apps,
/// plus the prompt text.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConfirmWhenOff {
    pub policy: Policy,
    pub message: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_recovery_focus_source_migrates_to_user() {
        let source: FocusSource = serde_json::from_str("\"recover\"").unwrap();
        assert_eq!(source, FocusSource::User);
        assert_eq!(serde_json::to_string(&source).unwrap(), "\"user\"");
    }

    #[test]
    fn smart_filtering_is_disabled_by_default() {
        assert!(!Settings::default().smart_filtering_enabled);
    }
}
