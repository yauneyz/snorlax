//! talysman-svcctl.exe — the elevated install/configure/remove CLI (architecture
//! §4, §13). Invoked by the NSIS installer (and usable by support). Must run as administrator.
//!
//! Subcommands:
//!   install     create + auto-start the service and configure SCM restart actions
//!   uninstall   stop + delete the service
//!   start | stop | status

use std::ffi::OsString;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};

use talysman::constants::{pipe_path, PIPE_BASE_PROD, SERVICE_DISPLAY_NAME, SERVICE_NAME};
use windows::Win32::Foundation::{ERROR_SERVICE_DOES_NOT_EXIST, ERROR_SERVICE_EXISTS};

use windows_service::service::{
    ServiceAccess, ServiceAction, ServiceActionType, ServiceErrorControl, ServiceFailureActions,
    ServiceFailureResetPeriod, ServiceInfo, ServiceStartType, ServiceState, ServiceType,
};
use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};

fn svc_exe_path() -> Result<std::path::PathBuf> {
    let dir = std::env::current_exe()?
        .parent()
        .context("no parent dir for current exe")?
        .to_path_buf();
    Ok(dir.join("talysman-svc.exe"))
}

fn install() -> Result<()> {
    let manager = ServiceManager::local_computer(
        None::<&str>,
        ServiceManagerAccess::CONNECT | ServiceManagerAccess::CREATE_SERVICE,
    )?;

    let service_info = service_info()?;
    let access = ServiceAccess::CHANGE_CONFIG
        | ServiceAccess::START
        | ServiceAccess::STOP
        | ServiceAccess::QUERY_STATUS;
    let service = match manager.create_service(&service_info, access) {
        Ok(service) => {
            println!("Service '{SERVICE_NAME}' created.");
            service
        }
        Err(windows_service::Error::Winapi(err))
            if err.raw_os_error() == Some(ERROR_SERVICE_EXISTS.0 as i32) =>
        {
            println!("Service '{SERVICE_NAME}' already exists; repairing configuration.");
            let service = manager.open_service(SERVICE_NAME, access)?;
            stop_if_running(&service)?;
            service
                .change_config(&service_info)
                .context("update service configuration")?;
            service
        }
        Err(err) => return Err(err.into()),
    };

    // Installation is also the repair/upgrade path for the service and native-host manifest.
    talysman::enforce::extension_policy::install();
    configure_service(&service)?;
    start_if_needed(&service)?;
    Ok(())
}

fn service_info() -> Result<ServiceInfo> {
    Ok(ServiceInfo {
        name: OsString::from(SERVICE_NAME),
        display_name: OsString::from(SERVICE_DISPLAY_NAME),
        service_type: ServiceType::OWN_PROCESS,
        start_type: ServiceStartType::AutoStart,
        error_control: ServiceErrorControl::Normal,
        executable_path: svc_exe_path()?,
        launch_arguments: vec![],
        dependencies: vec![],
        account_name: None, // LocalSystem
        account_password: None,
    })
}

fn configure_service(service: &windows_service::service::Service) -> Result<()> {
    // SCM recovery. A Task Manager "End task" / taskkill is the main threat: WinDivert dies with
    // the process, so restart with no delay. The SCM repeats the last action for every later
    // failure, so a genuine crash loop settles at one restart per second instead of spinning;
    // the count resets after 10 failure-free minutes so the next kill is instant again.
    let actions = vec![
        ServiceAction {
            action_type: ServiceActionType::Restart,
            delay: Duration::ZERO,
        },
        ServiceAction {
            action_type: ServiceActionType::Restart,
            delay: Duration::ZERO,
        },
        ServiceAction {
            action_type: ServiceActionType::Restart,
            delay: Duration::from_secs(1),
        },
    ];
    let failure_actions = ServiceFailureActions {
        reset_period: ServiceFailureResetPeriod::After(Duration::from_secs(600)),
        reboot_msg: None,
        command: None,
        actions: Some(actions),
    };
    service
        .update_failure_actions(failure_actions)
        .context("set SCM recovery actions")?;
    // Also recover when the service stops itself with an error status, not only on a crash.
    service
        .set_failure_actions_on_non_crash_failures(true)
        .context("enable SCM recovery for non-crash failures")?;

    // NOTE: LocalSystem services already deny STOP/DELETE to non-admins by default DACL.
    // A tighter explicit DACL (deny even other admins) is a documented hardening upgrade.

    Ok(())
}

fn stop_if_running(service: &windows_service::service::Service) -> Result<()> {
    const STOP_TIMEOUT: Duration = Duration::from_secs(30);
    const POLL_INTERVAL: Duration = Duration::from_millis(250);

    let deadline = Instant::now() + STOP_TIMEOUT;
    let mut stop_sent = false;
    loop {
        let status = service.query_status().context("query service status")?;
        match status.current_state {
            ServiceState::Stopped => {
                println!("Service '{SERVICE_NAME}' stopped.");
                return Ok(());
            }
            ServiceState::Running | ServiceState::Paused if !stop_sent => {
                println!("Stopping service '{SERVICE_NAME}'.");
                service.stop().context("send service stop control")?;
                stop_sent = true;
            }
            // A service cannot always accept STOP while another transition is pending. Keep
            // polling; once it reaches Running/Paused the branch above sends the control.
            ServiceState::StartPending
            | ServiceState::ContinuePending
            | ServiceState::PausePending
            | ServiceState::StopPending
            | ServiceState::Running
            | ServiceState::Paused => {}
        }

        if Instant::now() >= deadline {
            anyhow::bail!(
                "service did not stop within {} seconds (last state: {:?})",
                STOP_TIMEOUT.as_secs(),
                status.current_state
            );
        }
        std::thread::sleep(POLL_INTERVAL);
    }
}

fn start_if_needed(service: &windows_service::service::Service) -> Result<()> {
    let status = service.query_status().context("query service status")?;
    if status.current_state == ServiceState::Stopped {
        service.start::<OsString>(&[]).context("start service")?;
        println!("Service '{SERVICE_NAME}' started.");
    } else {
        println!("Service '{SERVICE_NAME}' is {:?}.", status.current_state);
    }
    Ok(())
}

/// Ask the running service to disable Removal-Resistant Mode over IPC. The service runs as
/// LocalSystem and is the only identity that can undo the hardened service DACL, so the revert
/// must go through the pipe rather than svcctl touching the SCM itself. The setter is
/// key-gated; the guard above already ensured a key is present when the mode is on.
/// Returns Ok(true) when the service confirmed the revert, Ok(false) when it is unreachable
/// (nothing to revert over IPC — a hardened DACL left by a previous run may still block the
/// delete below, which will then surface as an error).
async fn revert_removal_resistant_mode() -> Result<bool> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::windows::named_pipe::ClientOptions;

    let path = pipe_path(PIPE_BASE_PROD);
    let client = match ClientOptions::new().open(&path) {
        Ok(client) => client,
        Err(_) => return Ok(false), // service not running → nothing to revert over IPC
    };
    let (reader, mut writer) = tokio::io::split(client);

    writer
        .write_all(
            b"{\"kind\":\"request\",\"id\":2,\"method\":\"setRemovalResistantMode\",\"params\":{\"enabled\":false}}\n",
        )
        .await?;

    let mut lines = BufReader::new(reader).lines();
    while let Some(line) = lines.next_line().await? {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) {
            if v.get("kind").and_then(|k| k.as_str()) == Some("response") {
                if v.get("ok").and_then(|k| k.as_bool()) == Some(true) {
                    return Ok(true);
                }
                let code = v["code"].as_str().unwrap_or("?");
                let message = v["message"].as_str().unwrap_or("unknown error");
                anyhow::bail!(
                    "service refused to disable Removal-Resistant Mode ({code}): {message}"
                );
            }
        }
    }
    anyhow::bail!(
        "service closed the connection during the Removal-Resistant Mode revert"
    )
}

fn uninstall() -> Result<()> {
    // Keep the standalone controller as safe as the NSIS path. The uninstaller runs this check
    // first to provide a tailored message, but administrators may also invoke svcctl directly.
    guard_uninstall()?;

    // Undo Removal-Resistant Mode before touching the SCM: while the hardened DACL is in
    // place, an elevated admin lacks STOP/DELETE on the service and the stop/delete below
    // would fail with ACCESS_DENIED. The service performs the revert over IPC (LocalSystem).
    {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .context("create Removal-Resistant Mode revert runtime")?;
        match runtime.block_on(async {
            tokio::time::timeout(Duration::from_secs(15), revert_removal_resistant_mode())
                .await
                .context("Windows cleanup timed out. Check recovery status before retrying uninstall.")?
        }) {
            Ok(true) => println!("Removal-Resistant Mode disabled; service DACL restored."),
            Ok(false) => println!(
                "warning: service not reachable; cannot revert Removal-Resistant Mode over IPC \
                 (a previously hardened service DACL may block the delete below)."
            ),
            Err(e) => {
                return Err(e.context("disable Removal-Resistant Mode before uninstall"));
            }
        }
    }

    let manager = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let service = match manager.open_service(
        SERVICE_NAME,
        ServiceAccess::STOP | ServiceAccess::DELETE | ServiceAccess::QUERY_STATUS,
    ) {
        Ok(service) => Some(service),
        Err(windows_service::Error::Winapi(err))
            if err.raw_os_error() == Some(ERROR_SERVICE_DOES_NOT_EXIST.0 as i32) =>
        {
            None
        }
        Err(err) => return Err(err.into()),
    };

    // A clean STOP does not invoke SCM recovery actions. Wait until the process has really exited
    // before marking the service for deletion, otherwise NSIS can race the still-open executable.
    if let Some(service) = &service {
        stop_if_running(service).context("stop service before uninstall")?;
    }

    // The service intentionally leaves its persistent firewall backstop in place on an ordinary
    // stop. An authorized uninstall is different: remove all machine-level enforcement before
    // deleting the binaries, matching the Linux and macOS uninstall controllers.
    let mut state = talysman::state::PersistentState::load();
    state.latch_all_off();
    state
        .save()
        .context("persist focus-off state before uninstall")?;
    talysman::enforce::teardown_network();
    talysman::enforce::extension_policy::uninstall();

    let Some(service) = service else {
        println!("Service '{SERVICE_NAME}' was already removed.");
        return Ok(());
    };
    service.delete().context("mark service for deletion")?;
    drop(service);

    // DeleteService is asynchronous with respect to the SCM database. Verify the registration is
    // actually gone so a later reinstall cannot fail with ERROR_SERVICE_MARKED_FOR_DELETE.
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        match manager.open_service(SERVICE_NAME, ServiceAccess::QUERY_STATUS) {
            Err(windows_service::Error::Winapi(err))
                if err.raw_os_error() == Some(ERROR_SERVICE_DOES_NOT_EXIST.0 as i32) =>
            {
                break
            }
            _ if Instant::now() >= deadline => {
                anyhow::bail!(
                    "service is still pending deletion after 15 seconds; close the Services console and retry"
                )
            }
            _ => std::thread::sleep(Duration::from_millis(250)),
        }
    }

    println!("Service '{SERVICE_NAME}' deleted.");
    Ok(())
}

fn start() -> Result<()> {
    let manager = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let service = manager.open_service(SERVICE_NAME, ServiceAccess::START)?;
    service.start::<OsString>(&[])?;
    println!("started");
    Ok(())
}

fn stop() -> Result<()> {
    let manager = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let service = manager.open_service(SERVICE_NAME, ServiceAccess::STOP)?;
    service.stop()?;
    println!("stop signalled");
    Ok(())
}

fn status() -> Result<()> {
    let manager = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let service = manager.open_service(SERVICE_NAME, ServiceAccess::QUERY_STATUS)?;
    let s = service.query_status()?;
    println!("state: {:?}", s.current_state);
    Ok(())
}

/// Exit 10 if the paired key is missing while focus is active OR Removal-Resistant Mode is on
/// (so the NSIS uninstaller can abort). The mode check matters because uninstall must first
/// revert the hardened service DACL over IPC, and that revert is key-gated — without the key
/// there is no way to restore the DACL, so stopping here gives the user a tailored message
/// instead of a raw ACCESS_DENIED later.
/// If the service can't be reached, allow uninstall (exit 0). A connected but unresponsive
/// service fails closed after five seconds instead of hanging the uninstaller indefinitely.
async fn query_uninstall_guard() -> Result<()> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::windows::named_pipe::ClientOptions;

    let path = pipe_path(PIPE_BASE_PROD);
    let client = match ClientOptions::new().open(&path) {
        Ok(client) => client,
        Err(_) => return Ok(()), // service not running → nothing to guard
    };
    let (reader, mut writer) = tokio::io::split(client);

    writer
        .write_all(b"{\"kind\":\"request\",\"id\":1,\"method\":\"getState\",\"params\":{}}\n")
        .await?;

    let mut lines = BufReader::new(reader).lines();
    while let Some(line) = lines.next_line().await? {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) {
            if v.get("kind").and_then(|k| k.as_str()) == Some("response") {
                let r = &v["result"];
                let focus = r["focusActive"].as_bool().unwrap_or(false);
                let key = r["keyPresent"].as_bool().unwrap_or(false);
                let removal_mode = r["settings"]["removalResistantMode"]
                    .as_bool()
                    .unwrap_or(false);
                if !key && (focus || removal_mode) {
                    eprintln!(
                        "uninstall blocked: no paired key present while focus is active \
                         and/or Removal-Resistant Mode is on"
                    );
                    std::process::exit(10);
                }
                return Ok(());
            }
        }
    }
    anyhow::bail!("service closed the uninstall safety check without responding")
}

fn guard_uninstall() -> Result<()> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .context("create uninstall safety-check runtime")?;
    runtime.block_on(async {
        tokio::time::timeout(Duration::from_secs(5), query_uninstall_guard())
            .await
            .context("service timed out during uninstall safety check")?
    })
}

fn main() {
    let cmd = std::env::args().nth(1).unwrap_or_else(|| "help".into());
    let result = match cmd.as_str() {
        "install" => install(),
        "uninstall" => uninstall(),
        "start" => start(),
        "stop" => stop(),
        "status" => status(),
        "guard-uninstall" => guard_uninstall(),
        _ => {
            eprintln!(
                "usage: talysman-svcctl <install|uninstall|start|stop|status|guard-uninstall>"
            );
            std::process::exit(2);
        }
    };
    if let Err(e) = result {
        eprintln!("error: {e:#}");
        // The elevated process has its own console. Preserve the underlying Win32 error
        // for the desktop installer even when it cannot read our stderr.
        if cmd == "install" {
            if let Some(code) = e.chain().find_map(|cause| {
                cause.downcast_ref::<std::io::Error>()?.raw_os_error()
            }) {
                if code > 0 {
                    std::process::exit(code);
                }
            }
        }
        std::process::exit(1);
    }
}
