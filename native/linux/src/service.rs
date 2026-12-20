//! Service runtime for Linux.

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::sync::broadcast;
use tokio::sync::{watch, Mutex};

use crate::core::Core;
use crate::enforce::{self, EnforceShared};
use crate::ipc;
use crate::secure_store::SecureStore;
use crate::state::PersistentState;

const PRESENCE_POLL: Duration = Duration::from_secs(3);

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

pub async fn serve(socket_path: String, shutdown: watch::Receiver<bool>) {
    let _ = crate::paths::ensure_data_dir();

    let state = PersistentState::load();
    let store = SecureStore::load();
    let shared = Arc::new(EnforceShared::new(crate::model::Policy::default(), false));

    let core = Arc::new(Mutex::new(Core::new(state, store, shared.clone())));
    core.lock().await.mark_started();
    core.lock().await.rearm_on_boot();
    // Seed the last resolver pass before the rule managers start, so a restart after a kill
    // re-arms with real IPs instead of an empty drop set while the first DNS pass runs.
    enforce::resolve::seed_from_cache(&shared);

    {
        let shared = shared.clone();
        let shutdown = shutdown.clone();
        std::thread::spawn(move || enforce::nft::run_manager(shared, shutdown));
    }
    {
        let shared = shared.clone();
        let shutdown = shutdown.clone();
        std::thread::spawn(move || enforce::dns::run_manager(shared, shutdown));
    }
    {
        let shared = shared.clone();
        let shutdown = shutdown.clone();
        std::thread::spawn(move || enforce::resolve::run_resolver(shared, shutdown));
    }

    // Repair manifests on every daemon start. Package moves/upgrades and browser updates can
    // remove or stale these files independently of service installation. Done after the rule
    // managers are up so it never delays re-arming.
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

    // Wake blocking condvars on service shutdown; steady-state managers otherwise sleep for hours.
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

    tracing::info!("Talysman Linux service running; IPC at {socket_path}");
    ipc::run_server(core.clone(), socket_path, shutdown.clone()).await;
    if *shutdown.borrow() {
        core.lock().await.mark_stopped();
    }
}

pub fn run_blocking(socket_path: String, shutdown: watch::Receiver<bool>) {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .expect("failed to build tokio runtime");
    rt.block_on(serve(socket_path, shutdown));
}
