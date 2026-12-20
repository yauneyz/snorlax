// Shared authoritative core: holds state + secure store + enforcement handles, dispatches RPCs,
// and guards every key-gated path. Wrapped in an async Mutex and shared by every IPC connection.
//
// All decisions about profiles, schedules, overrides, pools, emergency unlocks and the streak are
// made by `talysman_engine::Engine`; this shell supplies the clock, verifies the USB key when the
// engine asks for one (`Gate::NeedsKey`), persists state, and pushes the engine's effective policy
// into the platform enforcers as one flat network policy.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use rand::RngCore;
use serde_json::{json, Value};
use talysman_engine::engine::{Command, Gate, PopupTarget};
use talysman_engine::{Auth, Ctx, Engine, EngineError, Tick};
use talysman_common::active_ping;
use talysman_common::blocked_sites::BlockedSites;
use tokio::sync::{broadcast, watch, Mutex};

use crate::constants::{err, PROTOCOL_VERSION, SERVICE_VERSION};
use crate::enforce::EnforceShared;
use crate::model::{ConfirmWhenOff, DefaultAction, FocusSource, PairedKey, Policy, RuleAction, ServiceState, TransitionKind};
use crate::pairing;
use crate::secure_store::{KeySecret, SecureStore};
use crate::state::{local_now, AnalyticsIdentity, PersistentState};
use crate::usb;

/// The extension waits 12 seconds, leaving room for this authoritative fallback to arrive first.
const JUDGE_TIMEOUT: Duration = Duration::from_secs(8);

/// Bounds on `judgeRequest` params; mirrors `JUDGE_LIMITS` in packages/shared/src/judge.ts.
const JUDGE_MAX_REQUEST_ID: usize = 128;
const JUDGE_MAX_URL: usize = 4096;
const JUDGE_MAX_TITLE: usize = 300;
const JUDGE_MAX_CONTENT: usize = 4000;

/// The engine never wants to sleep longer than an hour; clamp anyway so a clock jump can't
/// park the schedule task for days.
const MAX_TICK_DELAY: Duration = Duration::from_secs(60 * 60);

/// How often the DAU-protected ping loop re-checks. Protection is detected from the transition
/// log, not sampled, so this only bounds how late in the day the ping lands (and retries).
const PROTECTED_PING_INTERVAL: Duration = Duration::from_secs(5 * 60);

/// The "are you sure?" prompt text when the user hasn't written their own.
const DEFAULT_CONFIRM_MESSAGE: &str = "Are you sure?";
/// Longest custom prompt text kept; mirrors `CONFIRM_MESSAGE_MAX` in packages/shared/src/settings.ts.
const CONFIRM_MESSAGE_MAX: usize = 280;

/// A `judgeRequest` awaiting `submitJudgeVerdict`. The judge policy is captured at request time
/// so the timeout sweep answers with the requesting profile's fallback, and so a verdict computed
/// against since-edited tasks is discarded.
#[derive(Clone)]
struct PendingJudge {
    requested_at: Instant,
    url: String,
    judge: crate::model::JudgePolicy,
    universal_policy: Option<Policy>,
}

fn verdict_for(action: DefaultAction) -> &'static str {
    match action {
        DefaultAction::Allow => "allow",
        DefaultAction::Block => "block",
    }
}

/// An RPC error mapped to the wire `{ ok:false, code, message }`.
pub struct RpcError {
    pub code: String,
    pub message: String,
}

impl RpcError {
    fn new(code: &str, message: impl Into<String>) -> Self {
        RpcError {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl From<EngineError> for RpcError {
    fn from(e: EngineError) -> Self {
        RpcError { code: e.code, message: e.message }
    }
}

pub struct Core {
    instance_id: String,
    started: Instant,
    pub previous_unclean: Option<bool>,
    end_reason: &'static str,
    pub state: PersistentState,
    pub engine: Engine,
    pub store: SecureStore,
    pub shared: Arc<EnforceShared>,
    pub key_present: bool,
    pub present_key_id: Option<String>,
    pub events: broadcast::Sender<Value>,
    extension_event_at: HashMap<u32, Instant>,
    /// Judge requests relayed to Electron via `judgeRequested`, awaiting `submitJudgeVerdict`.
    /// Swept on a timer (see `sweep_expired_judges`) so a request is always eventually answered.
    pending_judges: HashMap<String, PendingJudge>,
    /// The flat policy last pushed to the enforcers (and reported as `ServiceState.policy`).
    network_policy: Policy,
    /// Whether any profile was enforced at the last effective-policy push.
    active: bool,
    focus_source: FocusSource,
    /// Opt-in blocked-site counts (`Settings::blocked_site_stats_enabled`), persisted on their own
    /// in `blocked-sites.json` — never in `state.json`, whose `.bak` would outlive a delete.
    blocked_sites: BlockedSites,
    /// The "are you sure?" prompt last announced (`confirmChanged`).
    confirm: Option<ConfirmWhenOff>,
    /// Tests stand in for USB enumeration with this.
    #[cfg(test)]
    pub test_present_key: Option<String>,
}

// A missing clean stop is evidence of interruption, not proof of a crash.
impl Core {
    pub fn mark_started(&mut self) {
        use std::io::Write;
        let path = crate::paths::state_file().with_file_name("daemon.running");
        self.previous_unclean = path.try_exists().ok();
        if self.previous_unclean == Some(true) {
            let _ = std::fs::remove_file(&path);
        }
        let result = std::fs::File::create_new(path).and_then(|mut f| {
            writeln!(f, "{} {} {:?}", self.instance_id, SERVICE_VERSION, std::time::SystemTime::now())
        });
        if let Err(e) = result {
            tracing::warn!("could not record daemon start: {e}");
        }
    }

    pub fn mark_stopped(&self) {
        let path = crate::paths::state_file().with_file_name("daemon.running");
        if std::fs::read_to_string(&path).is_ok_and(|v| v.starts_with(&self.instance_id)) {
            let _ = std::fs::remove_file(path);
        }
    }

    pub fn new(mut state: PersistentState, store: SecureStore, shared: Arc<EnforceShared>) -> Self {
        let (events, _) = broadcast::channel(64);
        let engine = Engine::new(state.engine_state());
        state.engine = None;
        let blocked_sites = if state.settings.blocked_site_stats_enabled {
            load_blocked_sites()
        } else {
            // A file left behind with tracking off (e.g. a crash mid-delete) is removed, not read.
            delete_blocked_sites_file();
            BlockedSites::default()
        };
        Core {
            instance_id: format!("{:016x}", rand::random::<u64>()),
            started: Instant::now(),
            previous_unclean: None,
            end_reason: "completed",
            state,
            engine,
            store,
            shared,
            key_present: false,
            present_key_id: None,
            events,
            extension_event_at: HashMap::new(),
            pending_judges: HashMap::new(),
            network_policy: Policy::default(),
            active: false,
            focus_source: FocusSource::Boot,
            blocked_sites,
            confirm: None,
            #[cfg(test)]
            test_present_key: None,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Value> {
        self.events.subscribe()
    }

    pub fn has_paired_keys(&self) -> bool {
        !self.state.paired_keys.is_empty()
    }

    fn ctx(&self) -> Ctx {
        Ctx {
            now: local_now(),
            has_paired_keys: self.has_paired_keys(),
            limits: Default::default(),
        }
    }

    pub fn focus_active(&self) -> bool {
        self.active
    }

    fn emit(&self, event: &str, payload: Value) {
        let _ = self
            .events
            .send(json!({ "kind": "event", "event": event, "payload": payload }));
    }

    pub fn snapshot(&self) -> ServiceState {
        let ctx = self.ctx();
        let engine = self.engine.snapshot(&ctx);
        ServiceState {
            protocol_version: PROTOCOL_VERSION,
            service_version: SERVICE_VERSION.to_string(),
            focus_active: self.active,
            focus_source: self.focus_source,
            policy: self.network_policy.clone(),
            schedule_locked: engine
                .profiles
                .iter()
                .any(|p| p.activation.active && p.activation.locked_until_ms.is_some()),
            engine,
            settings: self.state.settings.clone(),
            paired_keys: self.state.paired_keys.clone(),
            key_present: self.key_present,
            present_key_id: self.present_key_id.clone(),
            confirm: self.confirm.clone(),
        }
    }

    /// What the browser extension asks about while focus is off: the default profile — what "turn
    /// on focus mode" would enforce. Hard blocks and soft blocks (site rules that restrict at least
    /// one feature) both prompt; the AI judge needs focus on, so a judged default lets pages through.
    /// Apps aren't asked about at all.
    fn compute_confirm(&self) -> Option<ConfirmWhenOff> {
        let settings = &self.state.settings;
        if !settings.confirm_when_off_enabled || self.active {
            return None;
        }
        let profile_id = self.default_profile_id()?;
        let profile = self.engine.state.profiles.iter().find(|p| p.id == profile_id)?;
        let mut policy = talysman_engine::effective::materialize(profile, &[]).policy;
        policy.apps.clear();
        policy.sites.retain(|id, rule| {
            talysman_engine::site_catalog::site(id)
                .is_some_and(|site| site.effective(Some(rule)).values().any(|action| *action != RuleAction::Allow))
        });
        policy.judge = None;
        policy.universal_soft_block = false;
        if policy.default_action == RuleAction::Judge {
            policy.default_action = RuleAction::Allow;
        }
        let message = settings.confirm_message.trim();
        let message = if message.is_empty() { DEFAULT_CONFIRM_MESSAGE } else { message };
        Some(ConfirmWhenOff { policy, message: message.to_string() })
    }

    /// Recompute the prompt after anything it depends on (settings, profiles, focus) may have
    /// changed, and announce it to the native-messaging hosts.
    fn refresh_confirm(&mut self) {
        let confirm = self.compute_confirm();
        if confirm == self.confirm {
            return;
        }
        self.confirm = confirm;
        self.emit("confirmChanged", json!({ "confirm": self.confirm }));
    }

    fn try_save(&mut self) -> Result<(), RpcError> {
        self.try_save_with(PersistentState::save)
    }

    fn try_save_with(
        &mut self,
        save: fn(&PersistentState) -> anyhow::Result<()>,
    ) -> Result<(), RpcError> {
        self.state.engine = Some(self.engine.state.clone());
        let result = save(&self.state);
        self.state.engine = None;
        result.map_err(|e| {
            tracing::error!("state save failed: {e}");
            RpcError::new(err::INTERNAL, "Could not save your settings. Check disk access and retry.")
        })
    }

    fn save(&mut self) {
        let _ = self.try_save();
    }

    fn persist_state(&mut self) {
        self.refresh_confirm();
        self.save();
        self.emit("stateChanged", json!({ "state": self.snapshot() }));
    }

    fn persist_all(&mut self) {
        self.save();
        if let Err(e) = self.store.save() {
            tracing::error!("secure store save failed: {e}");
        }
        self.emit("stateChanged", json!({ "state": self.snapshot() }));
    }

    /// Append one entry to the exact-usage transition log (architecture §7/Phase 7). Does not
    /// save on its own — every caller persists right after.
    fn record_transition(&mut self, kind: TransitionKind, source: FocusSource) {
        self.state.push_transition(kind, source);
    }

    /// The DAU-protected ping owed for today, if any: the desktop app has handed over an
    /// identity, focus was on at some point this UTC day (on now, or a `FocusOn` recorded today),
    /// and today's ping hasn't been accepted yet.
    pub fn protected_ping_due(&self) -> Option<(AnalyticsIdentity, String)> {
        let identity = self.state.analytics.clone()?;
        let today = utc_date(now_ms());
        if self.state.last_protected_ping.as_deref() == Some(today.as_str()) {
            return None;
        }
        let protected_today = self.active
            || self
                .state
                .usage_log
                .iter()
                .rev()
                .any(|t| t.kind == TransitionKind::FocusOn && utc_date(t.at) == today);
        protected_today.then_some((identity, today))
    }

    /// Record that the server accepted `date`'s ping. Not user-visible, so no `stateChanged`.
    pub fn mark_protected_ping(&mut self, date: String) {
        self.state.last_protected_ping = Some(date);
        self.save();
    }

    /// Re-enumerate USB and update the cached presence; emits keyPresenceChanged on a change.
    pub fn recompute_presence(&mut self) {
        #[cfg(test)]
        let ids: Vec<String> = self.test_present_key.clone().into_iter().collect();
        #[cfg(not(test))]
        let ids = usb::present_key_ids(&self.store);
        let present = !ids.is_empty();
        let present_id = ids.into_iter().next();
        if present != self.key_present || present_id != self.present_key_id {
            self.key_present = present;
            self.present_key_id = present_id.clone();
            self.record_transition(
                if present {
                    TransitionKind::KeyPresent
                } else {
                    TransitionKind::KeyAbsent
                },
                FocusSource::Boot,
            );
            self.emit(
                "keyPresenceChanged",
                json!({ "present": present, "keyId": present_id }),
            );
        }
    }

    /// Re-check USB presence; the engine's proof that a paired key is plugged in right now.
    fn verified_key(&mut self) -> Option<Auth> {
        self.recompute_presence();
        self.present_key_id
            .clone()
            .filter(|_| self.key_present)
            .map(|key_id| Auth::KeyVerified { key_id })
    }

    /// Push the engine's effective policy into the enforcers and announce what changed. The
    /// enforcers only ever see one flat policy plus an on/off switch.
    fn apply_effective(&mut self, tick: &Tick) {
        let policy = talysman_engine::effective::flatten_network(&tick.effective.layers);
        let active = tick.effective.active();
        let source = if !active {
            self.focus_source
        } else if self
            .engine
            .snapshot(&self.ctx())
            .profiles
            .iter()
            .any(|p| p.activation.active && p.activation.latched)
        {
            FocusSource::User
        } else {
            FocusSource::Schedule
        };
        let policy_changed = policy != self.network_policy;
        if policy_changed {
            self.pending_judges.clear();
            self.shared.set_policy(policy.clone());
            self.network_policy = policy.clone();
            self.emit("policyChanged", json!({ "policy": policy }));
        }
        self.shared
            .set_handshake_enabled(self.state.settings.browser_handshake_enabled || policy.universal_soft_block || !policy.sites.is_empty());
        if active != self.active {
            self.pending_judges.clear();
            self.active = active;
            self.focus_source = source;
            self.shared.set_active(active);
            // Unit tests exercise the engine without modifying the host firewall.
            #[cfg(not(test))]
            crate::enforce::apply_network(active);
            self.record_transition(if active { TransitionKind::FocusOn } else { TransitionKind::FocusOff }, source);
            let mut payload = json!({ "active": active, "source": source });
            if !active {
                payload["endedBy"] = json!(self.end_reason);
            }
            self.emit("focusChanged", payload);
            tracing::info!("enforcement {} ({:?})", if active { "on" } else { "off" }, source);
        }
        self.refresh_confirm();
    }

    fn handle_tick(&mut self, tick: &Tick) -> bool {
        use talysman_engine::engine::EngineEvent;
        self.apply_effective(tick);
        let mut changed = false;
        for event in &tick.events {
            changed = true;
            if let EngineEvent::ScheduleFired { profile_id, action } = event {
                self.record_transition(TransitionKind::ScheduleFired, FocusSource::Schedule);
                self.emit("scheduleFired", json!({ "profileId": profile_id, "action": action }));
            }
        }
        changed
    }

    /// Advance the engine clock (schedule edges, pool/override expiry) and return how long to
    /// sleep before the next time-driven change.
    pub fn tick(&mut self) -> Duration {
        let ctx = self.ctx();
        let tick = self.engine.tick(&ctx);
        if self.handle_tick(&tick) {
            self.persist_state();
        }
        let wait = tick.next_wake_ms.saturating_sub(ctx.now.epoch_ms).max(0) as u64;
        // Wake a beat after the edge so the next tick lands on the far side of it.
        Duration::from_millis(wait + 50).min(MAX_TICK_DELAY)
    }

    /// Run one engine command, verifying the USB key if (and only if) the engine asks for it.
    fn run_command(&mut self, cmd: Command) -> Result<talysman_engine::Applied, RpcError> {
        let ctx = self.ctx();
        let auth = match self.engine.gate(&cmd, &ctx) {
            Gate::NeedsKey { .. } => match self.verified_key() {
                Some(auth) => auth,
                None => {
                    return Err(RpcError::new(err::KEY_REQUIRED, "Insert your paired key to do this."));
                }
            },
            _ => Auth::None,
        };
        let reason = if matches!(cmd, Command::EmergencyUnlock) {
            "recovery"
        } else if matches!(auth, Auth::KeyVerified { .. }) {
            "key"
        } else {
            "completed"
        };
        let applied = self.engine.apply(cmd, auth, &ctx)?;
        self.end_reason = reason;
        self.handle_tick(&applied.tick);
        self.end_reason = "completed";
        self.persist_state();
        Ok(applied)
    }

    fn default_profile_id(&self) -> Option<String> {
        self.engine
            .state
            .default_profile_id
            .clone()
            .or_else(|| self.engine.state.profiles.first().map(|p| p.id.clone()))
    }

    /// Legacy `enableFocus` (tray, focus CLI): latch the default profile on.
    fn enable_focus(&mut self) -> Result<(), RpcError> {
        if self.active {
            return Ok(());
        }
        if !self.has_paired_keys() {
            return Err(RpcError::new(err::NO_PAIRED_KEY, "Pair a key before turning on focus."));
        }
        let Some(profile_id) = self.default_profile_id() else {
            return Err(RpcError::new(err::BAD_REQUEST, "No mode to turn on."));
        };
        self.run_command(Command::SetLatch { profile_id, on: true })?;
        Ok(())
    }

    /// Legacy `disableFocus`: override (1), everything off until re-enabled (key-gated).
    fn disable_focus(&mut self) -> Result<(), RpcError> {
        if !self.active {
            return Ok(());
        }
        self.run_command(Command::StartOverrideAll)?;
        Ok(())
    }

    /// Toggle the browser handshake dead-man's switch. Enabling is free; **disabling** needs the
    /// key and is refused while a locked window holds an active profile.
    fn set_browser_handshake(&mut self, enabled: bool) -> Result<(), RpcError> {
        if self.state.settings.browser_handshake_enabled == enabled {
            return Ok(());
        }
        if !enabled {
            if self.snapshot().schedule_locked {
                return Err(RpcError::new(err::LOCKED, "A locked schedule window is active."));
            }
            if self.verified_key().is_none() {
                return Err(RpcError::new(err::KEY_REQUIRED, "Insert your paired key to change this setting."));
            }
        }
        self.state.settings.browser_handshake_enabled = enabled;
        self.shared
            .set_handshake_enabled(enabled || self.network_policy.universal_soft_block || !self.network_policy.sites.is_empty());
        self.persist_state();
        self.emit(
            "settingsChanged",
            json!({ "settings": self.state.settings.clone() }),
        );
        tracing::info!("browser handshake set to {enabled}");
        Ok(())
    }

    fn set_removal_resistant_mode(&mut self, enabled: bool) -> Result<(), RpcError> {
        #[cfg(all(windows, not(test)))]
        if !enabled {
            // A pending cleanup already has authorization. It must remain retryable.
            if self.state.settings.removal_resistant_mode && self.verified_key().is_none() {
                return Err(RpcError::new(err::KEY_REQUIRED, "Insert your paired key to turn this off."));
            }
            let _guard = crate::harden::TRANSITION.lock().unwrap_or_else(|e| e.into_inner());
            if !self.state.settings.removal_resistant_mode
                && !self.state.settings.removal_recovery_pending
                && !crate::harden::is_hardened()
            {
                return Ok(());
            }
            let was_enabled = self.state.settings.removal_resistant_mode;
            let was_pending = self.state.settings.removal_recovery_pending;
            if was_enabled || !was_pending {
                self.state.settings.removal_resistant_mode = false;
                self.state.settings.removal_recovery_pending = true;
                if let Err(error) = self.try_save() {
                    // No Windows writes until the user's decision is durable.
                    self.state.settings.removal_resistant_mode = was_enabled;
                    self.state.settings.removal_recovery_pending = was_pending;
                    return Err(error);
                }
            }
            let result = (|| {
                crate::harden::undo().map_err(|e| {
                    tracing::error!("Windows cleanup failed: {e:#}");
                    RpcError::new(err::INTERNAL, format!("Windows cleanup incomplete. {e}"))
                })?;
                self.state.settings.removal_recovery_pending = false;
                self.try_save_with(PersistentState::save_after_cleanup)
            })();
            self.state.settings.removal_recovery_pending = result.is_err();
            self.emit("settingsChanged", json!({ "settings": self.state.settings.clone() }));
            return result;
        }
        if enabled && self.state.settings.removal_recovery_pending {
            return Err(RpcError::new(err::INTERNAL, "Finish Windows cleanup first."));
        }
        if self.state.settings.removal_resistant_mode == enabled {
            return Ok(());
        }
        if !enabled && self.verified_key().is_none() {
            return Err(RpcError::new(
                err::KEY_REQUIRED,
                "Insert your paired key to turn Removal-Resistant Mode off.",
            ));
        }
        self.state.settings.removal_resistant_mode = enabled;
        self.persist_state();
        #[cfg(all(windows, not(test)))]
        if let Err(e) = crate::harden::apply() {
            tracing::error!("removal-resistant hardening apply failed: {e}");
        }
        self.emit(
            "settingsChanged",
            json!({ "settings": self.state.settings.clone() }),
        );
        tracing::info!("removal-resistant mode set to {enabled}");
        Ok(())
    }

    /// Toggle the tray helper's icon. Purely cosmetic (not a security boundary) — never gated.
    fn set_tray_icon_enabled(&mut self, enabled: bool) {
        if self.state.settings.tray_icon_enabled == enabled {
            return;
        }
        self.state.settings.tray_icon_enabled = enabled;
        self.persist_state();
        self.emit(
            "settingsChanged",
            json!({ "settings": self.state.settings.clone() }),
        );
    }

    /// Show/hide the streak badge. Display-only — the streak is recorded regardless — never gated.
    fn set_streak_badge_enabled(&mut self, enabled: bool) {
        if self.state.settings.streak_badge_enabled == enabled {
            return;
        }
        self.state.settings.streak_badge_enabled = enabled;
        self.persist_state();
        self.emit(
            "settingsChanged",
            json!({ "settings": self.state.settings.clone() }),
        );
    }

    fn set_smart_filtering_enabled(&mut self, enabled: bool) {
        if self.state.settings.smart_filtering_enabled == enabled {
            return;
        }
        self.pending_judges.clear();
        self.state.settings.smart_filtering_enabled = enabled;
        self.persist_state();
        self.emit(
            "settingsChanged",
            json!({ "settings": self.state.settings.clone() }),
        );
    }

    /// Turn the "are you sure?" prompt on/off and set its text. Only ever applies while focus is
    /// off, so it's never gated.
    fn set_confirm_when_off(&mut self, enabled: bool, message: &str) {
        let message: String = message.trim().chars().take(CONFIRM_MESSAGE_MAX).collect();
        let settings = &self.state.settings;
        if settings.confirm_when_off_enabled == enabled && settings.confirm_message == message {
            return;
        }
        self.state.settings.confirm_when_off_enabled = enabled;
        self.state.settings.confirm_message = message;
        self.persist_state();
        self.emit(
            "settingsChanged",
            json!({ "settings": self.state.settings.clone() }),
        );
    }

    /// Opt in/out of blocked-site counts. Turning it off deletes everything recorded. Never gated.
    fn set_regex_domain_patterns_enabled(&mut self, enabled: bool) {
        if self.state.settings.regex_domain_patterns_enabled == enabled {
            return;
        }
        self.state.settings.regex_domain_patterns_enabled = enabled;
        self.persist_state();
        self.emit(
            "settingsChanged",
            json!({ "settings": self.state.settings.clone() }),
        );
    }

    fn set_blocked_site_stats_enabled(&mut self, enabled: bool) {
        if self.state.settings.blocked_site_stats_enabled == enabled {
            return;
        }
        self.state.settings.blocked_site_stats_enabled = enabled;
        if !enabled {
            self.clear_blocked_sites();
        }
        self.persist_state();
        self.emit(
            "settingsChanged",
            json!({ "settings": self.state.settings.clone() }),
        );
    }

    /// Extension (via natmsg) → service: its blocked page just showed for `host`. Ignored unless
    /// the user opted in.
    fn record_blocked_site(&mut self, host: &str) {
        if !self.state.settings.blocked_site_stats_enabled {
            return;
        }
        if self.blocked_sites.record(host, &local_now()) {
            save_blocked_sites(&self.blocked_sites);
        }
    }

    fn clear_blocked_sites(&mut self) {
        self.blocked_sites = BlockedSites::default();
        delete_blocked_sites_file();
    }

    /// What the Stats page computes from: the focus on/off log, the engine journal, and (only when
    /// opted in) the blocked-site counts.
    fn stats(&mut self) -> Value {
        if self.blocked_sites.prune(&local_now()) {
            save_blocked_sites(&self.blocked_sites);
        }
        json!({
            "usage": self.state.usage_log,
            "journal": self.engine.state.journal,
            "blockedSites": if self.state.settings.blocked_site_stats_enabled {
                serde_json::to_value(&self.blocked_sites.days).unwrap()
            } else {
                json!([])
            },
        })
    }

    /// Answer a judge request immediately without asking the judge.
    fn emit_judge_result(&self, request_id: &str, url: &str, verdict: DefaultAction, reason: &str) {
        self.emit(
            "judgeResult",
            json!({ "requestId": request_id, "url": url, "verdict": verdict_for(verdict), "reason": reason }),
        );
    }

    /// Extension (via natmsg) → service: a policy rule resolved to `judge` for this page. Record
    /// it as pending with the active judge policy attached and broadcast `judgeRequested` for
    /// Electron to pick up; the real answer comes back later as `submitJudgeVerdict` (or the
    /// timeout sweep answers with the judge's fallback). Fire-and-forget from the RPC caller's
    /// perspective; malformed/overloaded requests are refused.
    fn judge_request(&mut self, params: &Value) -> Result<(), RpcError> {
        let text = |name: &str| params.get(name).and_then(Value::as_str).unwrap_or("").to_string();
        let request_id = text("requestId");
        let url = text("url");
        let title = text("title");
        let content = text("content");
        let universal = params.get("purpose").and_then(Value::as_str) == Some("universal");
        // Limits count characters: the extension caps page text by characters, and non-ASCII
        // pages are several bytes per character.
        let too_long = |value: &str, max: usize| value.chars().count() > max;
        if request_id.is_empty()
            || too_long(&request_id, JUDGE_MAX_REQUEST_ID)
            || too_long(&url, JUDGE_MAX_URL)
            || too_long(&title, JUDGE_MAX_TITLE)
            || too_long(&content, if universal { 24_000 } else { JUDGE_MAX_CONTENT })
        {
            return Err(RpcError::new(err::BAD_REQUEST, "Invalid judge request size."));
        }
        if self.pending_judges.contains_key(&request_id) {
            return Err(RpcError::new(err::BAD_REQUEST, "Duplicate judge request id."));
        }
        if self.pending_judges.len() >= 128 {
            return Err(RpcError::new(err::BAD_REQUEST, "Too many pending judge requests."));
        }
        let context = params
            .get("context")
            .filter(|context| context.get("site").and_then(Value::as_str).is_some())
            .map(|context| json!({ "site": context["site"], "feature": context.get("feature").cloned().unwrap_or(Value::Null) }));
        let policy = self.network_policy.clone();
        tracing::info!(
            request_id = %request_id,
            url = %url,
            content_len = content.len(),
            smart_filtering_enabled = self.state.settings.smart_filtering_enabled,
            focus_active = self.focus_active(),
            judge_active = policy.judge.is_some(),
            "judge request received"
        );
        if !self.focus_active() {
            self.emit_judge_result(&request_id, &url, DefaultAction::Allow, "Focus is off");
            return Ok(());
        }
        // A stale extension request after the profile or settings changed must not wake Electron
        // or sit pending. Answer immediately with what the policy falls back to.
        let judge = if universal && policy.universal_soft_block {
            Some(crate::model::JudgePolicy { tasks: vec![], avoid: vec![], fallback: DefaultAction::Allow })
        } else if universal {
            None
        } else {
            policy.judge.clone().filter(|judge| !judge.tasks.is_empty())
        };
        let Some(judge) = judge else {
            self.emit_judge_result(&request_id, &url, DefaultAction::Allow, "AI filtering is not configured");
            return Ok(());
        };
        if !self.state.settings.smart_filtering_enabled {
            self.emit_judge_result(&request_id, &url, judge.fallback, "AI filtering is unavailable");
            return Ok(());
        }
        self.pending_judges.insert(
            request_id.clone(),
            PendingJudge { requested_at: Instant::now(), url: url.clone(), judge: judge.clone(),
                universal_policy: if universal { Some(policy) } else { None } },
        );
        let mut payload = json!({
            "requestId": request_id,
            "url": url,
            "title": title,
            "content": content,
            "judge": judge,
        });
        if universal {
            payload["purpose"] = json!("universal");
        } else if let Some(context) = context {
            payload["context"] = context;
        }
        self.emit("judgeRequested", payload);
        tracing::info!(request_id = %request_id, "judgeRequested emitted");
        Ok(())
    }

    /// Electron main → service: the verdict for a pending `judgeRequested`. Unknown/already-
    /// resolved `requestId`s are ignored — either the timeout sweep already answered with the
    /// fallback, or this is a stale/duplicate report — so the extension is never answered twice.
    fn submit_judge_verdict(&mut self, request_id: &str, verdict: DefaultAction, reason: String) {
        let Some(pending) = self.pending_judges.remove(request_id) else {
            tracing::warn!(request_id, "judge verdict ignored: request is no longer pending");
            return;
        };
        // Discard a paid verdict if the judge policy changed while it was in flight. The extension
        // also invalidates its request on every state generation, so emitting here would be stale.
        if !self.focus_active() || self.network_policy.judge.as_ref() != Some(&pending.judge) {
            tracing::warn!(request_id, "judge verdict ignored: focus or judge policy changed");
            return;
        }
        tracing::info!(request_id, verdict = verdict_for(verdict), reason = %reason, "judge verdict accepted");
        self.emit_judge_result(request_id, &pending.url, verdict, &reason);
    }

    /// Answer every `judgeRequest` that has been pending longer than `JUDGE_TIMEOUT` with the
    /// requesting profile's judge fallback, so a judge that never reports back (Electron not
    /// running, no auth session, the web call failing) never leaves the extension hanging. Called
    /// on a timer from `service.rs`, independent of focus/monitoring state, so it always runs.
    pub fn sweep_expired_judges(&mut self) {
        let now = Instant::now();
        let mut expired: Vec<(String, PendingJudge)> = Vec::new();
        self.pending_judges.retain(|request_id, pending| {
            if now.duration_since(pending.requested_at) >= if pending.universal_policy.is_some() { Duration::from_secs(25) } else { JUDGE_TIMEOUT } {
                expired.push((request_id.clone(), pending.clone()));
                false
            } else {
                true
            }
        });
        for (request_id, pending) in expired {
            tracing::warn!("judge request {request_id} timed out; answering with the judge fallback");
            self.emit_judge_result(&request_id, &pending.url, pending.judge.fallback, "AI judge unavailable");
        }
    }

    /// Sleep exactly until the oldest pending judge expires. `None` lets the service task stay
    /// parked on the event channel when Smart filtering is idle (the common production case).
    pub fn next_judge_delay(&self) -> Option<Duration> {
        self.pending_judges
            .values()
            .map(|pending| (if pending.universal_policy.is_some() { Duration::from_secs(25) } else { JUDGE_TIMEOUT }).saturating_sub(pending.requested_at.elapsed()))
            .min()
    }

    fn pair_key(&mut self, drive_id: &str, label: &str) -> Result<PairedKey, RpcError> {
        // While anything is enforced, pairing a new key needs an already-paired key present:
        // otherwise any spare USB stick could be paired and immediately used to switch off.
        let ctx = self.ctx();
        let auth = match self.engine.gate(&Command::PairKey, &ctx) {
            Gate::NeedsKey { .. } => self.verified_key().ok_or_else(|| {
                RpcError::new(err::KEY_REQUIRED, "Insert a key you already paired to pair another while blocking is on.")
            })?,
            _ => Auth::None,
        };

        let drives = usb::list_removable_drives();
        let drive = drives
            .into_iter()
            .find(|d| d.id == drive_id)
            .ok_or_else(|| {
                RpcError::new(err::BAD_REQUEST, "Drive not found or no longer connected.")
            })?;

        let secret = if drive.serial.is_none() {
            // Reuse a key file another device already wrote so one drive can unlock several devices.
            let (secret, needs_write) = pairing::drive_secret(usb::read_key_file(&drive.mount_point));
            if needs_write {
                usb::write_key_file(&drive.mount_point, &secret).map_err(|e| {
                    RpcError::new(
                        err::INTERNAL,
                        format!("Drive has no stable identifier and the fallback key file could not be written: {e}"),
                    )
                })?;
            }
            Some(pairing::hash_secret(&secret))
        } else {
            None
        };

        let id = format!("key-{}", random_id());
        let label = if label.is_empty() {
            drive.label.clone()
        } else {
            label.to_string()
        };

        self.store.keys.push(KeySecret {
            id: id.clone(),
            secret,
            volume_serial: drive.serial.clone(),
        });

        let key = PairedKey {
            id: id.clone(),
            label,
            serial_ambiguous: drive.serial_ambiguous,
            paired_at: now_ms(),
        };
        self.state.paired_keys.push(key.clone());
        let ctx = self.ctx();
        let _ = self.engine.apply(Command::PairKey, auth, &ctx);
        self.persist_all();
        self.recompute_presence();
        Ok(key)
    }

    fn unpair_key(&mut self, key_id: &str) -> Result<(), RpcError> {
        if !self.state.paired_keys.iter().any(|key| key.id == key_id) {
            return Err(RpcError::new(err::BAD_REQUEST, "Paired key not found."));
        }
        if self.state.paired_keys.len() == 1 {
            return Err(RpcError::new(
                err::LAST_PAIRED_KEY,
                "Pair another key before removing your last key.",
            ));
        }
        // Removing a key is itself key-gated (architecture §6).
        let Some(auth) = self.verified_key() else {
            return Err(RpcError::new(
                err::KEY_REQUIRED,
                "Insert a paired key to remove a key.",
            ));
        };
        let ctx = self.ctx();
        self.engine.apply(Command::UnpairKey, auth, &ctx)?;
        self.state.paired_keys.retain(|k| k.id != key_id);
        self.store.remove_key(key_id);
        self.persist_all();
        self.recompute_presence();
        Ok(())
    }

    /// Re-arm enforcement at boot for whatever the engine says is active now (replaying schedule
    /// events missed while the service was down). Latched focus survives a reboot or a killed
    /// service whether or not a key is paired: restarting must never be a way out of a session.
    pub fn rearm_on_boot(&mut self) {
        let ctx = self.ctx();
        let tick = self.engine.tick(&ctx);
        self.handle_tick(&tick);
        // Core starts inactive. handle_tick already activates the shared state and applies
        // the firewall on an active boot. Repeating that work delays the IPC listener.
        self.shared.set_policy(self.network_policy.clone());
        if self.active {
            tracing::info!("re-armed enforcement on boot");
        } else {
            // Core started inactive, so handle_tick saw no on->off edge and never tore anything
            // down. If focus ended while the service was dead (a schedule window closed, an
            // override expired), the Windows Firewall rules from the last session are still
            // installed. The Linux/macOS rule managers already clear on their first pass.
            #[cfg(all(windows, not(test)))]
            crate::enforce::apply_network(false);
        }
        #[cfg(not(test))]
        self.save();
        self.recompute_presence();
    }

    /// A process-killer just closed a blocked app: tell Electron so it can show the unlock popup.
    pub fn app_blocked(&mut self, app: crate::model::AppRef) {
        let ctx = self.ctx();
        let popup = self.engine.popup_info(&PopupTarget::App { app: app.clone() }, &ctx);
        self.emit("appBlocked", json!({ "app": app, "popupInfo": popup }));
    }

    /// Dispatch a parsed request. Returns the JSON `result` on success.
    pub fn dispatch(&mut self, method: &str, params: &Value) -> Result<Value, RpcError> {
        match method {
            "getState" => Ok(serde_json::to_value(self.snapshot()).unwrap()),
            "ping" => {
                Ok(json!({
                    "version": SERVICE_VERSION, "protocolVersion": PROTOCOL_VERSION,
                    "instanceId": self.instance_id, "uptimeS": self.started.elapsed().as_secs(),
                    "previousUnclean": self.previous_unclean
                }))
            }
            "getKeyPresence" => {
                Ok(json!({ "present": self.key_present, "keyId": self.present_key_id }))
            }
            // v5 shorthands kept for the tray and focus CLIs.
            "enableFocus" => {
                self.enable_focus()?;
                Ok(ok())
            }
            "disableFocus" => {
                self.disable_focus()?;
                Ok(ok())
            }
            "toggleFocus" => {
                if self.active {
                    self.disable_focus()?;
                } else {
                    self.enable_focus()?;
                }
                Ok(json!({ "ok": true, "active": self.active }))
            }
            "applyCommand" => {
                let command: Command = parse_field(params, "command")?;
                if params.get("dryRun").and_then(Value::as_bool) == Some(true) {
                    let ctx = self.ctx();
                    let gate = self.engine.gate(&command, &ctx);
                    let arming = self.engine.arming(&command, &ctx);
                    return Ok(json!({ "gate": gate, "arming": arming }));
                }
                let applied = self.run_command(command)?;
                Ok(json!({ "ok": true, "journal": applied.journal }))
            }
            "getPopupInfo" => {
                let target: PopupTarget = parse_field(params, "target")?;
                let info = self.engine.popup_info(&target, &self.ctx());
                let mut value = serde_json::to_value(info).unwrap();
                value["showStreak"] = json!(self.state.settings.streak_badge_enabled);
                Ok(value)
            }
            "setBrowserHandshake" => {
                let enabled = params
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| RpcError::new(err::BAD_REQUEST, "Missing field: enabled"))?;
                self.set_browser_handshake(enabled)?;
                Ok(ok())
            }
            "getRemovalResistantMode" => {
                Ok(json!({ "enabled": self.state.settings.removal_resistant_mode }))
            }
            "setRemovalResistantMode" => {
                let enabled = params
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| RpcError::new(err::BAD_REQUEST, "Missing field: enabled"))?;
                self.set_removal_resistant_mode(enabled)?;
                Ok(ok())
            }
            "setTrayIconEnabled" => {
                let enabled = params
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| RpcError::new(err::BAD_REQUEST, "Missing field: enabled"))?;
                self.set_tray_icon_enabled(enabled);
                Ok(ok())
            }
            "setRegexDomainPatternsEnabled" => {
                let enabled = params
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| RpcError::new(err::BAD_REQUEST, "Missing field: enabled"))?;
                self.set_regex_domain_patterns_enabled(enabled);
                Ok(ok())
            }
            "setStreakBadgeEnabled" => {
                let enabled = params
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| RpcError::new(err::BAD_REQUEST, "Missing field: enabled"))?;
                self.set_streak_badge_enabled(enabled);
                Ok(ok())
            }
            "setSmartFilteringEnabled" => {
                let enabled = params
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| RpcError::new(err::BAD_REQUEST, "Missing field: enabled"))?;
                self.set_smart_filtering_enabled(enabled);
                Ok(ok())
            }
            "setBlockedSiteStatsEnabled" => {
                let enabled = params
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| RpcError::new(err::BAD_REQUEST, "Missing field: enabled"))?;
                self.set_blocked_site_stats_enabled(enabled);
                Ok(ok())
            }
            "setConfirmWhenOff" => {
                let enabled = params
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| RpcError::new(err::BAD_REQUEST, "Missing field: enabled"))?;
                self.set_confirm_when_off(enabled, &str_field(params, "message")?);
                Ok(ok())
            }
            "clearBlockedSiteStats" => {
                self.clear_blocked_sites();
                Ok(ok())
            }
            "recordBlockedSite" => {
                self.record_blocked_site(&str_field(params, "host")?);
                Ok(ok())
            }
            "getStats" => Ok(self.stats()),
            "extHeartbeat" => {
                // Fire-and-forget liveness from the extension (relayed by talysman-natmsg). Record
                // it for the watchdog; never errors so a malformed beat can't disrupt the bridge.
                let heartbeat = talysman_common::extension_compat::parse_service_heartbeat(params);
                let pid = heartbeat.browser_pid;
                // Site capability isn't required: natmsg hard-blocks whatever the extension can't
                // enforce, so any extension that can block is enforcing the policy.
                let healthy = heartbeat.healthy;
                let browser = heartbeat.browser.as_str();
                let sequence = heartbeat.sequence;
                let extension_version = heartbeat.extension_version.as_deref().unwrap_or("");
                if pid != 0 {
                    let changed = self.shared.record_heartbeat(pid, healthy);
                    let now = Instant::now();
                    let due = self.extension_event_at.get(&pid).map_or(true, |last| {
                        now.duration_since(*last) >= Duration::from_secs(30)
                    });
                    if changed || due {
                        self.extension_event_at.insert(pid, now);
                        self.emit(
                            "extensionHeartbeat",
                            json!({
                                "browser": browser,
                                "pid": pid,
                                "extensionVersion": if extension_version.is_empty() {
                                    Value::Null
                                } else {
                                    Value::String(extension_version.to_string())
                                },
                                "healthy": healthy,
                            }),
                        );
                    }
                } else {
                    tracing::warn!("extension heartbeat ignored: native host reported pid=0");
                }
                Ok(json!({
                    "heartbeat": {
                        "sequence": sequence,
                        "browserPid": pid,
                        "healthy": healthy,
                    }
                }))
            }
            "drainUsage" => {
                let after_seq = params
                    .get("afterSeq")
                    .and_then(|v| v.as_u64())
                    .ok_or_else(|| RpcError::new(err::BAD_REQUEST, "Missing field: afterSeq"))?;
                let transitions: Vec<Value> = self
                    .state
                    .usage_log
                    .iter()
                    .filter(|t| t.seq > after_seq)
                    .map(|t| serde_json::to_value(t).unwrap())
                    .collect();
                Ok(json!({ "transitions": transitions, "latestSeq": self.state.usage_seq }))
            }
            "setAnalyticsIdentity" => {
                let device_id = str_field(params, "deviceId")?;
                if !active_ping::is_uuid(&device_id) {
                    return Err(RpcError::new(err::BAD_REQUEST, "Bad deviceId"));
                }
                let origin = active_ping::canonical_origin(&str_field(params, "apiBaseUrl")?)
                    .ok_or_else(|| RpcError::new(err::BAD_REQUEST, "apiBaseUrl not allowed"))?;
                let identity = AnalyticsIdentity { device_id, origin };
                if self.state.analytics.as_ref() != Some(&identity) {
                    self.state.analytics = Some(identity);
                    self.save();
                }
                Ok(ok())
            }
            "listRemovableDrives" => {
                let drives: Vec<Value> = usb::list_removable_drives()
                    .into_iter()
                    .map(|d| {
                        json!({
                            "id": d.id,
                            "label": d.label,
                            "mountPoint": d.mount_point,
                            "serial": d.serial,
                            "serialAmbiguous": d.serial_ambiguous,
                        })
                    })
                    .collect();
                Ok(json!({ "drives": drives }))
            }
            "pairKey" => {
                let drive_id = str_field(params, "driveId")?;
                let label = params.get("label").and_then(|v| v.as_str()).unwrap_or("");
                let key = self.pair_key(&drive_id, label)?;
                Ok(json!({ "key": serde_json::to_value(key).unwrap() }))
            }
            "unpairKey" => {
                let key_id = str_field(params, "keyId")?;
                self.unpair_key(&key_id)?;
                Ok(ok())
            }
            "judgeRequest" => {
                self.judge_request(params)?;
                Ok(ok())
            }
            "submitJudgeVerdict" => {
                let request_id = str_field(params, "requestId")?;
                let verdict: DefaultAction = parse_field(params, "verdict")?;
                let reason = str_field(params, "reason")?;
                if self.pending_judges.get(&request_id).is_some_and(|p| p.universal_policy.is_some()) {
                    let regions = params.get("regions").and_then(Value::as_array)
                        .filter(|items| items.len() <= 80 && items.iter().all(|v| v.as_u64().is_some_and(|n| n < 120)))
                        .ok_or_else(|| RpcError::new(err::BAD_REQUEST, "Invalid universal regions."))?;
                    let pending = self.pending_judges.remove(&request_id).unwrap();
                    if self.focus_active() && self.state.settings.smart_filtering_enabled
                        && pending.universal_policy.as_ref() == Some(&self.network_policy) {
                        self.emit("judgeResult", json!({ "requestId": request_id, "url": pending.url,
                            "verdict": "allow", "reason": "", "regions": regions }));
                    }
                } else {
                    self.submit_judge_verdict(&request_id, verdict, reason);
                }
                Ok(ok())
            }
            other => Err(RpcError::new(
                err::BAD_REQUEST,
                format!("Unknown method: {other}"),
            )),
        }
    }
}

/// Send at most one DAU-protected ping per UTC day (see `Core::protected_ping_due`). The HTTP
/// call runs on a blocking thread with the Core lock released; a failure just retries next pass.
pub async fn run_protected_ping(core: Arc<Mutex<Core>>, mut shutdown: watch::Receiver<bool>) {
    loop {
        let due = core.lock().await.protected_ping_due();
        if let Some((identity, date)) = due {
            let sent = tokio::task::spawn_blocking(move || {
                active_ping::send_protected(&identity.origin, &identity.device_id)
            })
            .await;
            match sent {
                Ok(Ok(())) => core.lock().await.mark_protected_ping(date),
                Ok(Err(e)) => tracing::debug!("protected ping failed: {e}"),
                Err(e) => tracing::debug!("protected ping task failed: {e}"),
            }
        }
        tokio::select! {
            _ = shutdown.changed() => { if *shutdown.borrow() { break; } }
            _ = tokio::time::sleep(PROTECTED_PING_INTERVAL) => {}
        }
    }
}

fn utc_date(epoch_ms: u64) -> String {
    chrono::DateTime::from_timestamp_millis(epoch_ms as i64)
        .map(|d| d.date_naive().to_string())
        .unwrap_or_default()
}

#[cfg(not(test))]
fn blocked_sites_file() -> std::path::PathBuf {
    crate::paths::state_file().with_file_name("blocked-sites.json")
}

#[cfg(not(test))]
fn load_blocked_sites() -> BlockedSites {
    std::fs::read(blocked_sites_file())
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

#[cfg(test)]
fn load_blocked_sites() -> BlockedSites {
    BlockedSites::default()
}

/// Temp file + rename, and deliberately no `.bak`: a deleted entry must not survive anywhere.
#[cfg(not(test))]
fn save_blocked_sites(sites: &BlockedSites) {
    let path = blocked_sites_file();
    let tmp = path.with_extension("json.tmp");
    let written = crate::paths::ensure_data_dir()
        .and_then(|_| std::fs::write(&tmp, serde_json::to_vec(sites).unwrap_or_default()))
        .and_then(|_| std::fs::rename(&tmp, &path));
    if let Err(e) = written {
        tracing::error!("blocked-site stats save failed: {e}");
    }
}

#[cfg(test)]
fn save_blocked_sites(_sites: &BlockedSites) {}

#[cfg(not(test))]
fn delete_blocked_sites_file() {
    let path = blocked_sites_file();
    for file in [path.with_extension("json.tmp"), path] {
        if let Err(e) = std::fs::remove_file(&file) {
            if e.kind() != std::io::ErrorKind::NotFound {
                tracing::error!("could not delete {}: {e}", file.display());
            }
        }
    }
}

#[cfg(test)]
fn delete_blocked_sites_file() {}

fn ok() -> Value {
    json!({ "ok": true })
}

fn parse_field<T: serde::de::DeserializeOwned>(params: &Value, field: &str) -> Result<T, RpcError> {
    let v = params
        .get(field)
        .ok_or_else(|| RpcError::new(err::BAD_REQUEST, format!("Missing field: {field}")))?;
    serde_json::from_value(v.clone())
        .map_err(|e| RpcError::new(err::BAD_REQUEST, format!("Bad {field}: {e}")))
}

fn str_field(params: &Value, field: &str) -> Result<String, RpcError> {
    params
        .get(field)
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| RpcError::new(err::BAD_REQUEST, format!("Missing string field: {field}")))
}

fn random_id() -> String {
    let mut b = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut b);
    b.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod test_support {
    use super::*;
    use talysman_engine::engine::ProfileInput;
    use talysman_engine::model::{EngineState, Latch, LatchSource, Profile as EngineProfile, ProfileConfig};

    /// A core with one profile holding `policy`, latched on when `active`, and a paired key.
    pub fn core_with(policy: Policy, active: bool) -> (Core, broadcast::Receiver<Value>) {
        let mut engine = EngineState::new("test");
        engine.profiles.push(EngineProfile {
            id: "p".into(),
            name: "P".into(),
            color: "test-color".into(),
            created_at_ms: 0,
            config: ProfileConfig { policy, ..Default::default() },
            latch: if active { Latch::On { since_ms: 0, source: LatchSource::User } } else { Latch::Off },
        });
        let mut state = PersistentState::default();
        state.engine = Some(engine);
        state.paired_keys.push(PairedKey { id: "k".into(), label: "K".into(), serial_ambiguous: false, paired_at: 0 });
        let mut core = Core::new(state, SecureStore::default(), Arc::new(EnforceShared::new(Policy::default(), false)));
        let rx = core.subscribe();
        let ctx = core.ctx();
        let tick = core.engine.tick(&ctx);
        core.apply_effective(&tick);
        (core, rx)
    }

    pub fn input(id: &str, policy: Policy) -> ProfileInput {
        ProfileInput { id: id.into(), name: id.into(), color: "test-color".into(), config: ProfileConfig { policy, ..Default::default() } }
    }
}

#[cfg(test)]
mod dispatch_tests {
    use super::test_support::*;
    use super::*;

    fn blocks(domains: &[&str]) -> Policy {
        Policy { blocked_domains: domains.iter().map(|d| d.to_string()).collect(), ..Default::default() }
    }

    fn apply(core: &mut Core, command: Value) -> Result<Value, RpcError> {
        core.dispatch("applyCommand", &json!({ "command": command }))
    }

    #[test]
    fn boot_restores_a_paired_active_policy_before_any_desktop_request() {
        let (prior, _rx) = core_with(blocks(&["example.org"]), true);
        let mut state = prior.state;
        state.engine = Some(prior.engine.state);
        let shared = Arc::new(EnforceShared::new(Policy::default(), false));
        let mut restarted = Core::new(state, SecureStore::default(), shared.clone());
        restarted.rearm_on_boot();
        assert!(shared.is_active());
        assert!(restarted.focus_active());
        assert_eq!(restarted.snapshot().policy.blocked_domains, vec!["example.org"]);
    }

    /// Killing the service or rebooting must not end a session, even with no key paired.
    #[test]
    fn boot_keeps_a_latched_session_without_a_paired_key() {
        let (prior, _rx) = core_with(blocks(&["example.org"]), true);
        let mut state = prior.state;
        state.paired_keys.clear();
        state.engine = Some(prior.engine.state);
        let shared = Arc::new(EnforceShared::new(Policy::default(), false));
        let mut restarted = Core::new(state, SecureStore::default(), shared.clone());
        restarted.rearm_on_boot();
        assert!(shared.is_active());
        assert!(restarted.focus_active());
    }

    #[test]
    fn get_state_reports_the_flat_policy_and_the_engine_snapshot() {
        let (mut core, _rx) = core_with(blocks(&["reddit.com"]), true);
        let state = core.dispatch("getState", &Value::Null).unwrap_or_else(|_| panic!());
        assert_eq!(state["protocolVersion"], PROTOCOL_VERSION);
        assert_eq!(state["focusActive"], true);
        assert_eq!(state["policy"]["blockedDomains"][0], "reddit.com");
        assert_eq!(state["engine"]["profiles"][0]["activation"]["active"], true);
        assert_eq!(state["engine"]["emergencyLeft"], 5);
        assert!(core.shared.is_active());
    }

    #[test]
    fn relaxing_needs_the_usb_key_and_dry_run_reports_it() {
        let (mut core, _rx) = core_with(blocks(&["reddit.com"]), true);
        let upsert = json!({ "type": "upsertProfile", "profile": input("p", blocks(&[])) });
        let dry = core.dispatch("applyCommand", &json!({ "command": upsert, "dryRun": true })).unwrap_or_else(|_| panic!());
        assert_eq!(dry["gate"]["kind"], "needsKey");
        let refused = apply(&mut core, upsert.clone()).err().unwrap();
        assert_eq!(refused.code, err::KEY_REQUIRED);
        core.test_present_key = Some("k".into());
        apply(&mut core, upsert).unwrap_or_else(|e| panic!("{}", e.message));
        assert!(core.network_policy.blocked_domains.is_empty());
    }

    #[test]
    fn dry_run_reports_what_tightening_an_active_mode_arms() {
        let (mut core, _rx) = core_with(blocks(&["reddit.com"]), true);
        let upsert = json!({ "type": "upsertProfile", "profile": input("p", blocks(&["reddit.com", "x.com"])) });
        let dry = core.dispatch("applyCommand", &json!({ "command": upsert, "dryRun": true })).unwrap_or_else(|_| panic!());
        assert_eq!(dry["gate"]["kind"], "free");
        assert_eq!(dry["arming"], json!(["Blocks x.com"]));
    }

    #[test]
    fn blocked_sites_are_only_counted_after_opting_in_and_turning_off_deletes_them() {
        let (mut core, _rx) = core_with(blocks(&["reddit.com"]), true);
        let record = |core: &mut Core| core.dispatch("recordBlockedSite", &json!({ "host": "www.reddit.com" })).unwrap_or_else(|_| panic!());
        let sites = |core: &mut Core| core.dispatch("getStats", &Value::Null).unwrap_or_else(|_| panic!())["blockedSites"].clone();

        record(&mut core);
        assert_eq!(sites(&mut core), json!([]), "off by default");

        core.dispatch("setBlockedSiteStatsEnabled", &json!({ "enabled": true })).unwrap_or_else(|_| panic!());
        record(&mut core);
        record(&mut core);
        assert_eq!(sites(&mut core)[0]["hosts"]["reddit.com"], 2);

        core.dispatch("clearBlockedSiteStats", &Value::Null).unwrap_or_else(|_| panic!());
        assert_eq!(sites(&mut core), json!([]));
        record(&mut core);

        core.dispatch("setBlockedSiteStatsEnabled", &json!({ "enabled": false })).unwrap_or_else(|_| panic!());
        assert!(core.blocked_sites.days.is_empty());
        assert!(!core.state.settings.blocked_site_stats_enabled);
    }

    #[test]
    fn confirm_when_off_asks_about_the_default_profile_only_while_focus_is_off() {
        let steam = crate::model::AppRef { linux_process_name: Some("steam".into()), label: "Steam".into(), ..Default::default() };
        let mut policy = blocks(&["reddit.com"]);
        policy.apps = vec![steam];
        policy.default_action = RuleAction::Judge;
        // A soft block (reddit posts hidden) asks; a site rule that allows everything doesn't.
        policy.sites.insert("reddit".into(), crate::model::SiteRule { features: [("content".to_string(), RuleAction::Block)].into() });
        // (Sites with a locked restricting feature, like YouTube's, always soft-block once enabled.)
        let allow_all = |site: &talysman_engine::site_catalog::CatalogSite| crate::model::SiteRule {
            features: site.effective(None).into_keys().map(|f| (f, RuleAction::Allow)).collect(),
        };
        let open_site = talysman_engine::site_catalog::sites()
            .iter()
            .find(|site| site.id != "reddit" && site.effective(Some(&allow_all(site))).values().all(|a| *a == RuleAction::Allow))
            .expect("a catalog site whose features can all be allowed");
        policy.sites.insert(open_site.id.clone(), allow_all(open_site));
        let (mut core, mut rx) = core_with(policy, false);
        assert!(core.snapshot().confirm.is_none(), "off by default");

        core.dispatch("setConfirmWhenOff", &json!({ "enabled": true, "message": "  " })).unwrap_or_else(|_| panic!());
        let confirm = core.snapshot().confirm.expect("prompt while focus is off");
        assert_eq!(confirm.message, "Are you sure?");
        assert_eq!(confirm.policy.blocked_domains, vec!["reddit.com".to_string()]);
        assert_eq!(confirm.policy.default_action, RuleAction::Allow, "no judge with focus off");
        assert_eq!(confirm.policy.sites.keys().collect::<Vec<_>>(), vec!["reddit"], "soft blocks ask too");
        assert!(confirm.policy.apps.is_empty(), "apps are never asked about");
        assert!(core.network_policy.blocked_domains.is_empty(), "nothing is enforced");
        let announced = loop {
            let event = rx.try_recv().expect("confirmChanged");
            if event["event"] == "confirmChanged" {
                break event;
            }
        };
        assert_eq!(announced["payload"]["confirm"]["message"], "Are you sure?");

        core.dispatch("setConfirmWhenOff", &json!({ "enabled": true, "message": " Back to work? " })).unwrap_or_else(|_| panic!());
        assert_eq!(core.state.settings.confirm_message, "Back to work?");
        assert_eq!(core.snapshot().confirm.unwrap().message, "Back to work?");

        core.dispatch("enableFocus", &Value::Null).unwrap_or_else(|_| panic!());
        assert!(core.snapshot().confirm.is_none(), "focus on blocks for real instead");
    }

    #[test]
    fn ping_identifies_the_running_daemon() {
        let (mut core, _) = core_with(blocks(&[]), false);
        let ping = core.dispatch("ping", &Value::Null).unwrap_or_else(|_| panic!());
        assert_eq!(ping["instanceId"], core.instance_id);
        assert!(ping["uptimeS"].is_number());
    }

    #[test]
    fn stats_carry_the_focus_log_and_journal() {
        let (mut core, _rx) = core_with(blocks(&["reddit.com"]), true);
        let stats = core.dispatch("getStats", &Value::Null).unwrap_or_else(|_| panic!());
        assert_eq!(stats["usage"].as_array().unwrap().last().unwrap()["kind"], "focusOn");
        assert!(stats["journal"].is_array());
    }

    #[test]
    fn disable_and_enable_focus_map_to_override_and_latch() {
        let (mut core, mut rx) = core_with(blocks(&["reddit.com"]), true);
        assert_eq!(core.dispatch("disableFocus", &json!({})).err().unwrap().code, err::KEY_REQUIRED);
        core.test_present_key = Some("k".into());
        core.dispatch("disableFocus", &json!({})).unwrap_or_else(|_| panic!());
        assert!(!core.focus_active());
        assert!(!core.shared.is_active());
        let mut saw_focus_changed = false;
        while let Ok(event) = rx.try_recv() {
            if event["event"] == "focusChanged" && event["payload"]["active"] == false {
                assert_eq!(event["payload"]["endedBy"], "key");
                saw_focus_changed = true;
            }
        }
        assert!(saw_focus_changed);
        core.dispatch("enableFocus", &json!({})).unwrap_or_else(|_| panic!());
        assert!(core.focus_active());
    }

    #[test]
    fn emergency_unlock_needs_no_key() {
        let (mut core, _rx) = core_with(blocks(&["reddit.com"]), true);
        apply(&mut core, json!({ "type": "emergencyUnlock" })).unwrap_or_else(|e| panic!("{}", e.message));
        assert!(!core.focus_active());
        assert_eq!(core.snapshot().engine.emergency_left, 4);
    }

    #[test]
    fn pairing_while_active_needs_an_existing_key() {
        let (mut core, _rx) = core_with(blocks(&["reddit.com"]), true);
        let refused = core.dispatch("pairKey", &json!({ "driveId": "nope", "label": "" })).err().unwrap();
        assert_eq!(refused.code, err::KEY_REQUIRED);
        core.test_present_key = Some("k".into());
        // Past the key gate, the (nonexistent) drive is what fails.
        let refused = core.dispatch("pairKey", &json!({ "driveId": "nope", "label": "" })).err().unwrap();
        assert_eq!(refused.code, err::BAD_REQUEST);
    }

    #[test]
    fn popup_info_for_a_blocked_url() {
        let (mut core, _rx) = core_with(blocks(&["reddit.com"]), true);
        let info = core
            .dispatch("getPopupInfo", &json!({ "target": { "kind": "url", "url": "https://www.reddit.com/" } }))
            .unwrap_or_else(|_| panic!());
        assert_eq!(info["verdict"]["kind"], "hard");
        assert_eq!(info["blockingProfiles"][0]["id"], "p");
        assert_eq!(info["unlockAvailable"], false);
    }

    #[test]
    fn hiding_the_streak_badge_is_ungated_and_reaches_popup_info() {
        let (mut core, _rx) = core_with(blocks(&["reddit.com"]), true);
        let target = json!({ "target": { "kind": "url", "url": "https://www.reddit.com/" } });
        let info = core.dispatch("getPopupInfo", &target).unwrap_or_else(|_| panic!());
        assert_eq!(info["showStreak"], true);

        core.dispatch("setStreakBadgeEnabled", &json!({ "enabled": false }))
            .unwrap_or_else(|_| panic!());
        assert!(!core.state.settings.streak_badge_enabled);
        let info = core.dispatch("getPopupInfo", &target).unwrap_or_else(|_| panic!());
        assert_eq!(info["showStreak"], false);
        // Display-only: the streak itself is still reported.
        assert!(info["streak"]["currentDays"].is_number());
    }
}

#[cfg(test)]
mod judge_tests {
    use super::*;
    use crate::model::{JudgePolicy, RuleAction};
    use talysman_common::policy::JudgeTask;

    fn judge(title: &str, fallback: DefaultAction) -> JudgePolicy {
        JudgePolicy {
            tasks: vec![JudgeTask { id: "t".into(), title: title.into(), notes: None }],
            avoid: vec!["sports".into()],
            fallback,
        }
    }

    fn core(judge: Option<JudgePolicy>, focus: bool, smart: bool) -> (Core, broadcast::Receiver<Value>) {
        let policy = Policy { default_action: RuleAction::Judge, judge, ..Default::default() };
        let (mut core, rx) = super::test_support::core_with(policy, focus);
        core.state.settings.smart_filtering_enabled = smart;
        (core, rx)
    }

    fn next_event(rx: &mut broadcast::Receiver<Value>, name: &str) -> Value {
        while let Ok(event) = rx.try_recv() {
            if event["event"] == name {
                return event["payload"].clone();
            }
        }
        panic!("no {name} event");
    }

    #[test]
    fn universal_regions_round_trip_without_tasks_or_catalog_context() {
        let policy = Policy { universal_soft_block: true, ..Default::default() };
        let (mut core, mut rx) = super::test_support::core_with(policy, true);
        core.state.settings.smart_filtering_enabled = true;
        let request = json!({ "requestId": "u1", "purpose": "universal", "url": "https://unknown.test/",
            "content": "{\"regions\":[{\"id\":0}]}", "context": { "site": "youtube", "feature": "feed" } });
        core.judge_request(&request).unwrap_or_else(|_| panic!());
        let event = next_event(&mut rx, "judgeRequested");
        assert_eq!(event["purpose"], "universal");
        assert!(event.get("context").is_none());
        assert_eq!(event["judge"]["tasks"], json!([]));
        core.dispatch("submitJudgeVerdict", &json!({ "requestId": "u1", "verdict": "allow", "reason": "", "regions": [0] }))
            .unwrap_or_else(|_| panic!());
        assert_eq!(next_event(&mut rx, "judgeResult")["regions"], json!([0]));
    }

    #[test]
    fn universal_disabled_or_ai_off_never_emits_a_request() {
        for (enabled, smart) in [(false, true), (true, false)] {
            let policy = Policy { universal_soft_block: enabled, ..Default::default() };
            let (mut core, mut rx) = super::test_support::core_with(policy, true);
            core.state.settings.smart_filtering_enabled = smart;
            core.judge_request(&json!({ "requestId": "u1", "purpose": "universal", "url": "https://unknown.test/", "content": "{}" }))
                .unwrap_or_else(|_| panic!());
            assert_eq!(next_event(&mut rx, "judgeResult")["verdict"], "allow");
            assert!(core.pending_judges.is_empty());
        }
    }

    #[test]
    fn universal_timeout_has_no_regions_and_policy_changes_discard_results() {
        let policy = Policy { universal_soft_block: true, ..Default::default() };
        let (mut core, mut rx) = super::test_support::core_with(policy, true);
        core.state.settings.smart_filtering_enabled = true;
        let request = json!({ "requestId": "u1", "purpose": "universal", "url": "https://unknown.test/", "content": "{}" });
        core.judge_request(&request).unwrap_or_else(|_| panic!());
        next_event(&mut rx, "judgeRequested");
        core.pending_judges.get_mut("u1").unwrap().requested_at = Instant::now() - Duration::from_secs(26);
        core.sweep_expired_judges();
        let fallback = next_event(&mut rx, "judgeResult");
        assert_eq!(fallback["verdict"], "allow");
        assert!(fallback.get("regions").is_none());
        core.judge_request(&request).unwrap_or_else(|_| panic!());
        next_event(&mut rx, "judgeRequested");
        core.network_policy.universal_soft_block = false;
        core.dispatch("submitJudgeVerdict", &json!({ "requestId": "u1", "verdict": "allow", "reason": "", "regions": [0] }))
            .unwrap_or_else(|_| panic!());
        while let Ok(event) = rx.try_recv() { assert_ne!(event["event"], "judgeResult"); }
    }

    fn request(id: &str) -> Value {
        json!({
            "requestId": id, "url": "https://www.reddit.com/r/a/comments/x/", "title": "A post",
            "content": "text", "context": { "site": "reddit", "feature": "content" },
        })
    }

    #[test]
    fn a_judged_page_is_brokered_to_electron_and_the_verdict_relayed() {
        let (mut core, mut rx) = core(Some(judge("thesis", DefaultAction::Allow)), true, true);
        core.judge_request(&request("r1")).unwrap_or_else(|_| panic!());
        let requested = next_event(&mut rx, "judgeRequested");
        assert_eq!(requested["judge"]["tasks"][0]["title"], "thesis");
        assert_eq!(requested["context"], json!({ "site": "reddit", "feature": "content" }));
        assert_eq!(requested["content"], "text");

        core.submit_judge_verdict("r1", DefaultAction::Block, "Off-task".into());
        let result = next_event(&mut rx, "judgeResult");
        assert_eq!(result["verdict"], "block");
        assert_eq!(result["reason"], "Off-task");
        // Answered once only.
        core.submit_judge_verdict("r1", DefaultAction::Allow, String::new());
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn unavailable_ai_filtering_answers_with_the_judge_fallback() {
        let (mut core, mut rx) = core(Some(judge("thesis", DefaultAction::Block)), true, false);
        assert!(core.judge_request(&request("r1")).is_ok());
        assert_eq!(next_event(&mut rx, "judgeResult")["verdict"], "block");
        assert!(core.pending_judges.is_empty());
    }

    #[test]
    fn the_timeout_sweep_answers_with_the_fallback() {
        let (mut core, mut rx) = core(Some(judge("thesis", DefaultAction::Block)), true, true);
        assert!(core.judge_request(&request("r1")).is_ok());
        core.pending_judges.get_mut("r1").unwrap().requested_at = Instant::now() - JUDGE_TIMEOUT;
        core.sweep_expired_judges();
        let result = next_event(&mut rx, "judgeResult");
        assert_eq!(result["verdict"], "block");
        assert_eq!(result["reason"], "AI judge unavailable");
    }

    #[test]
    fn a_verdict_for_since_edited_tasks_is_discarded() {
        let (mut core, mut rx) = core(Some(judge("thesis", DefaultAction::Allow)), true, true);
        assert!(core.judge_request(&request("r1")).is_ok());
        core.network_policy.judge = Some(judge("taxes", DefaultAction::Allow));
        core.submit_judge_verdict("r1", DefaultAction::Block, "Off-task".into());
        while let Ok(event) = rx.try_recv() {
            assert_ne!(event["event"], "judgeResult");
        }
    }

    #[test]
    fn oversized_or_duplicate_requests_are_refused() {
        let (mut core, _rx) = core(Some(judge("thesis", DefaultAction::Allow)), true, true);
        let mut big = request("r1");
        big["content"] = json!("x".repeat(JUDGE_MAX_CONTENT + 1));
        assert!(core.judge_request(&big).is_err());
        let mut wide = request("r3");
        wide["content"] = json!("é".repeat(JUDGE_MAX_CONTENT));
        assert!(core.judge_request(&wide).is_ok());
        assert!(core.judge_request(&request("r2")).is_ok());
        assert!(core.judge_request(&request("r2")).is_err());
    }
}

#[cfg(test)]
mod protected_ping_tests {
    use super::test_support::*;
    use super::*;

    const DEVICE: &str = "00000000-0000-4000-8000-000000000002";

    fn identify(core: &mut Core) {
        core.dispatch(
            "setAnalyticsIdentity",
            &json!({ "deviceId": DEVICE, "apiBaseUrl": "https://talysman.app" }),
        )
        .unwrap_or_else(|_| panic!("identity rejected"));
    }

    #[test]
    fn identity_is_validated_and_canonicalized() {
        let (mut core, _rx) = core_with(Policy::default(), false);
        let bad_host = json!({ "deviceId": DEVICE, "apiBaseUrl": "https://evil.example" });
        assert!(core.dispatch("setAnalyticsIdentity", &bad_host).is_err());
        let bad_id = json!({ "deviceId": "nope", "apiBaseUrl": "https://talysman.app" });
        assert!(core.dispatch("setAnalyticsIdentity", &bad_id).is_err());
        identify(&mut core);
        let identity = core.state.analytics.clone().unwrap();
        assert_eq!(identity.device_id, DEVICE);
        assert_eq!(identity.origin, "https://www.talysman.app");
    }

    #[test]
    fn nothing_is_due_without_an_identity_or_without_focus_today() {
        let (core, _rx) = core_with(Policy::default(), true);
        assert!(core.protected_ping_due().is_none(), "no identity yet");

        let (mut core, _rx) = core_with(Policy::default(), false);
        identify(&mut core);
        assert!(core.protected_ping_due().is_none(), "focus never on today");
    }

    #[test]
    fn due_once_per_utc_day_while_focus_is_on() {
        let (mut core, _rx) = core_with(Policy::default(), true);
        identify(&mut core);
        let (identity, date) = core.protected_ping_due().expect("focus is on");
        assert_eq!(identity.device_id, DEVICE);
        assert_eq!(date, utc_date(now_ms()));
        core.mark_protected_ping(date);
        assert!(core.protected_ping_due().is_none(), "already sent today");
        core.state.last_protected_ping = Some("2000-01-01".into());
        assert!(core.protected_ping_due().is_some(), "a new day owes a new ping");
    }

    #[test]
    fn a_focus_session_earlier_today_counts_after_focus_turned_off() {
        let (mut core, _rx) = core_with(Policy::default(), false);
        identify(&mut core);
        core.state.push_transition(TransitionKind::FocusOn, FocusSource::User);
        core.state.push_transition(TransitionKind::FocusOff, FocusSource::User);
        assert!(!core.focus_active());
        assert!(core.protected_ping_due().is_some());
    }
}
