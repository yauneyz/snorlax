//! Service runtime: builds the Core, spawns the always-on enforcement + monitoring tasks, and
//! runs the IPC server until shutdown. Used by both the SCM service path (main.rs) and the
//! `--console` dev path.

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::sync::{broadcast, watch, Mutex};

use crate::core::Core;
use crate::enforce::divert;
use crate::enforce::{self, EnforceShared};
use crate::ipc;
use crate::secure_store::SecureStore;
use crate::state::PersistentState;

const PRESENCE_POLL: Duration = Duration::from_secs(3);

/// Removal-Resistant Mode self-heal cadence: while the mode is on, hardening is re-asserted
/// (idempotently) this often; off + marker lingering triggers an undo.
const HARDEN_REASSERT: Duration = Duration::from_secs(60);

async fn wait_for_state_change(events: &mut broadcast::Receiver<Value>) {
    loop {
        match events.recv().await {
            Ok(message) if message.get("event").and_then(Value::as_str) == Some("stateChanged") => {
                return
            }
            Ok(_) => {}
            Err(_) => return,
        }
    }
}

/// Async entry point. Runs until `shutdown` flips to true.
pub async fn serve(pipe_path: String, shutdown: watch::Receiver<bool>) {
    let _ = crate::paths::ensure_data_dir();

    // Restart path ordering matters: after a kill the WinDivert layers are gone until the threads
    // below reopen them. Re-arm (cheap: the firewall rules are applied in the background), seed
    // the last resolver pass so the first IP-drop filter has real IPs, then start the engines.
    // Anything slower (manifest repair) waits until enforcement is back up.
    let mut state = PersistentState::load();
    // Surface interrupted recovery even if the primary settings file was lost.
    if !state.settings.removal_resistant_mode && crate::harden::is_hardened() {
        state.settings.removal_recovery_pending = true;
    }
    let store = SecureStore::load();
    let shared = Arc::new(EnforceShared::new(crate::model::Policy::default(), false));

    let core = Arc::new(Mutex::new(Core::new(state, store, shared.clone())));
    core.lock().await.mark_started();
    core.lock().await.rearm_on_boot();
    enforce::resolve::seed_from_cache(&shared);

    // The WinDivert packet engines run on dedicated OS threads (WinDivert recv is blocking). They
    // self-gate on focus_active and are cleaned up on process exit.
    {
        let shared = shared.clone();
        let shutdown = shutdown.clone();
        std::thread::spawn(move || divert::run_engine(shared, shutdown));
    }
    // focusd-style IP-drop manager — focus-gated DROP-flag handle that silently discards outbound
    // packets to the resolver's blocked-IP set (blacklist), or to anything not in the allow set
    // (whitelist/block-all). This is the website blocker.
    {
        let shared = shared.clone();
        let shutdown = shutdown.clone();
        std::thread::spawn(move || divert::run_ip_drop(shared, shutdown));
    }
    // Warm policy-domain resolver ticker — re-resolves the policy's expanded domains on a cadence
    // and swaps the blocked/allowed IP set wholesale against current CDN IPs (focusd's refresh).
    // It runs while focus is off too so the next focus-on starts with an IP bank already populated.
    {
        let shared = shared.clone();
        let shutdown = shutdown.clone();
        std::thread::spawn(move || enforce::resolve::run_resolver(shared, shutdown));
    }

    // Repair the native-messaging manifests on every start (package moves and browser updates can
    // stale them). Done after the engines are up so it never delays re-arming after a kill.
    crate::enforce::extension_policy::install();

    // One process snapshot feeds both app blocking and the browser dead-man's switch.
    {
        let events = core.lock().await.events.clone();
        tokio::spawn(enforce::browser_watchdog::run_browser_watchdog(
            shared.clone(),
            events,
            shutdown.clone(),
        ));
    }

    {
        let shared = shared.clone();
        let mut sd = shutdown.clone();
        tokio::spawn(async move {
            while sd.changed().await.is_ok() {
                if *sd.borrow() {
                    shared.wake_all();
                    break;
                }
            }
        });
    }

    // USB presence poll.
    {
        let core = core.clone();
        let mut sd = shutdown.clone();
        let mut events = core.lock().await.subscribe();
        tokio::spawn(async move {
            loop {
                // Read the flag into a local first. A temporary in an `if` condition lives until the
                // end of the whole `if` statement, so locking inline would hold the Core guard across
                // the park below - and with no paired keys that park only ends on a state change, which
                // nothing can emit without this very lock. That is a hard deadlock of the whole service.
                let paired = core.lock().await.has_paired_keys();
                if !paired {
                    tokio::select! {
                        _ = sd.changed() => { if *sd.borrow() { break; } }
                        _ = wait_for_state_change(&mut events) => {}
                    }
                    continue;
                }
                core.lock().await.recompute_presence();
                tokio::select! {
                    _ = sd.changed() => { if *sd.borrow() { break; } }
                    _ = tokio::time::sleep(PRESENCE_POLL) => {}
                    _ = wait_for_state_change(&mut events) => {}
                }
            }
        });
    }

    // Removal-Resistant Mode self-heal: while the mode is on, re-assert hardening every cycle
    // (idempotent — service DACL, start type, SafeBoot keys); if the mode is off but the harden
    // marker lingers (a half-failed apply, or an out-of-band state edit), undo it. The IPC setter
    // applies/undoes immediately; this loop is the safety net.
    {
        let core = core.clone();
        let mut sd = shutdown.clone();
        tokio::spawn(async move {
            loop {
                // Read the intent into a local and drop the guard before the harden calls — they
                // spawn subprocesses (reg.exe, occasionally PowerShell) and must not run while
                // holding the Core lock.
                // Acquire in the same order as disable. Never queue stale work behind cleanup.
                let result = {
                    let state = core.lock().await;
                    let mode_on = state.state.settings.removal_resistant_mode;
                    let pending = state.state.settings.removal_recovery_pending;
                    let transition = crate::harden::TRANSITION.try_lock();
                    drop(state);
                    if pending || transition.is_err() {
                        Ok(())
                    } else if mode_on {
                        crate::harden::apply()
                    } else if crate::harden::is_hardened() {
                        crate::harden::undo()
                    } else {
                        Ok(())
                    }
                };
                if let Err(e) = result {
                    tracing::warn!("removal-resistant self-heal failed: {e:#}");
                }
                tokio::select! {
                    _ = sd.changed() => { if *sd.borrow() { break; } }
                    _ = tokio::time::sleep(HARDEN_REASSERT) => {}
                }
            }
        });
    }

    // Schedule timer.
    {
        let core = core.clone();
        let mut sd = shutdown.clone();
        let mut events = core.lock().await.subscribe();
        tokio::spawn(async move {
            loop {
                while events.try_recv().is_ok() {}
                // Schedule edges, pool unlocks and timed overrides all expire here.
                let delay = core.lock().await.tick();
                tokio::select! {
                    _ = sd.changed() => { if *sd.borrow() { break; } }
                    _ = tokio::time::sleep(delay) => {}
                    _ = wait_for_state_change(&mut events) => {}
                }
            }
        });
    }

    // Once-per-UTC-day DAU-protected ping (the only process up all day to see it).
    tokio::spawn(crate::core::run_protected_ping(core.clone(), shutdown.clone()));

    // Park completely while no judge is pending, then wake exactly at the oldest deadline.
    {
        let core = core.clone();
        let mut sd = shutdown.clone();
        let mut events = core.lock().await.subscribe();
        tokio::spawn(async move {
            loop {
                // Bind the delay in its own statement so the MutexGuard is dropped here. A
                // `match` scrutinee temporary lives until the end of the match, so locking
                // inline would hold the Core lock across the awaits below - and the only
                // thing that can wake `events.recv()` is another task that needs that same
                // lock, wedging IPC and every timer permanently.
                let next = core.lock().await.next_judge_delay();
                match next {
                    Some(delay) => tokio::select! {
                        _ = sd.changed() => { if *sd.borrow() { break; } }
                        _ = tokio::time::sleep(delay) => { core.lock().await.sweep_expired_judges(); }
                        _ = events.recv() => {}
                    },
                    None => tokio::select! {
                        _ = sd.changed() => { if *sd.borrow() { break; } }
                        _ = events.recv() => {}
                    },
                }
            }
        });
    }

    // Core-lock health watchdog. The Core mutex is only ever taken for short synchronous
    // mutations, so two consecutive probes finding it busy means a task is parked while holding
    // the guard and the whole service is wedged: IPC still accepts connections and answers
    // nothing, timers stop, presence polling stops. From the outside that is indistinguishable
    // from a hung client, so name it in the log.
    //
    // Cost: one atomic try_lock every 30s. That is an order of magnitude less often than the
    // presence poll above already runs, and it does no I/O, so it is not a wakeup source that
    // shows up on battery.
    {
        let core = core.clone();
        let mut sd = shutdown.clone();
        tokio::spawn(async move {
            const PROBE: Duration = Duration::from_secs(30);
            const STUCK_AFTER: Duration = Duration::from_secs(30);
            const REPEAT_EVERY: Duration = Duration::from_secs(300);
            // Five consecutive busy probes. Nothing legitimately holds the lock this long, and a
            // wedged service keeps enforcing a frozen state while ignoring schedules, overrides and
            // the UI. Exiting hands recovery to the supervisor (SCM / systemd / launchd), which
            // restarts us immediately and re-arms from the persisted state.
            const RESTART_AFTER: Duration = Duration::from_secs(120);
            let mut busy_since: Option<Instant> = None;
            let mut last_report: Option<Instant> = None;
            loop {
                tokio::select! {
                    _ = sd.changed() => { if *sd.borrow() { break; } }
                    _ = tokio::time::sleep(PROBE) => {}
                }
                if core.try_lock().is_ok() {
                    // Only worth a line if we had actually reported it stuck.
                    if let (Some(since), Some(_)) = (busy_since.take(), last_report.take()) {
                        tracing::warn!("core lock recovered after {:?}", since.elapsed());
                    }
                } else {
                    // One busy probe is just contention; it takes two 30s apart to report.
                    let since = *busy_since.get_or_insert_with(Instant::now);
                    let due = last_report
                        .map_or(since.elapsed() >= STUCK_AFTER, |t| t.elapsed() >= REPEAT_EVERY);
                    if due {
                        last_report = Some(Instant::now());
                        tracing::error!(
                            "core lock has been held for {:?} - the service is wedged; clients \
                             will connect to the IPC endpoint but every request will time out",
                            since.elapsed()
                        );
                    }
                    if since.elapsed() >= RESTART_AFTER {
                        tracing::error!("core lock still held after {:?}; exiting so the supervisor restarts the service", since.elapsed());
                        std::process::exit(1);
                    }
                }
            }
        });
    }

    tracing::info!("Talysman service running; IPC at {pipe_path}");
    ipc::run_server(core.clone(), pipe_path, shutdown.clone()).await;
    if *shutdown.borrow() {
        core.lock().await.mark_stopped();
    }

    // NOTE: we intentionally do NOT tear down enforcement on a clean stop — if focus is active,
    // blocking should persist (the SCM restarts us on kill). Focus-off or an authorized uninstall
    // removes enforcement. See enforce::teardown_network.
    let _ = enforce::teardown_network; // keep the symbol referenced for clarity
}

/// Build a multi-thread runtime and run `serve` to completion. Shared by SCM + console paths.
pub fn run_blocking(pipe_path: String, shutdown: watch::Receiver<bool>) {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .expect("failed to build tokio runtime");
    rt.block_on(serve(pipe_path, shutdown));
}
