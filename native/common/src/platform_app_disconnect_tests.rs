#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{AppRef, Policy};

    #[test]
    #[ignore = "child fixture for the disconnected desktop test"]
    fn blocked_child() {
        std::thread::sleep(Duration::from_secs(30));
    }

    #[tokio::test]
    async fn app_rules_remain_active_after_desktop_disconnects() {
        // Use a unique copy of the test binary so the rule cannot affect other applications.
        let image = format!("talysman-fixture-{}.exe", rand::random::<u64>());
        let exe = std::env::current_exe().unwrap();
        let fixture = exe.with_file_name(&image);
        std::fs::copy(&exe, &fixture).unwrap();
        let policy = Policy {
            apps: vec![AppRef {
                windows_image_name: Some(image.clone()),
                linux_process_name: Some(image),
                label: "Fixture".into(),
                ..Default::default()
            }],
            ..Default::default()
        };
        let shared = Arc::new(EnforceShared::new(policy, true));
        let (events, desktop) = broadcast::channel(8);
        let (shutdown, stop) = tokio::sync::watch::channel(false);
        let worker = tokio::spawn(run_browser_watchdog(shared, events, stop));
        tokio::task::yield_now().await;
        drop(desktop);

        let mut child = std::process::Command::new(&fixture)
            .args([
                "--ignored",
                "--exact",
                "enforce::browser_watchdog::tests::blocked_child",
            ])
            .spawn()
            .unwrap();
        let result = tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                if let Some(status) = child.try_wait().unwrap() {
                    break status;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
        .await;
        let _ = child.kill();
        child.wait().unwrap();
        shutdown.send(true).unwrap();
        worker.await.unwrap();
        std::fs::remove_file(fixture).unwrap();
        assert!(!result
            .expect("app remained open without Electron")
            .success());
    }
}
