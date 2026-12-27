/** Guarded electron-updater integration for packaged production builds. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, dialog } from 'electron';
import electronUpdater, { type AppUpdater, type UpdateDownloadedEvent } from 'electron-updater';
import { logger } from './logging.js';
import { track } from './analytics.js';
import { isMissingFileError, toError } from './errorUtils.js';

const STARTUP_CHECK_DELAY_MS = 30_000;
/** Long-running installs (tray apps rarely restart) still pick up releases between launches. */
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;
/**
 * electron-updater verifies the Windows installer by shelling out to PowerShell's
 * Get-AuthenticodeSignature with a 20s timeout. On a busy machine (Defender scanning the
 * freshly-downloaded .exe) that call can fail outright, which threw the whole update away —
 * seen in production as "Command failed: ... Get-AuthenticodeSignature ...". A failure to *run*
 * the check is retried; a check that runs and says the signature is wrong is never retried.
 */
const SIGNATURE_CHECK_RETRY_DELAYS_MS = [10_000, 30_000];

type UpdatePhase = 'check' | 'download' | 'verify' | 'install';

export type AppUpdateCheckResult =
  | { status: 'up-to-date'; version: string }
  | { status: 'update-available'; version: string }
  | { status: 'unavailable'; message: string }
  | { status: 'error'; message: string };

let runManualCheck: () => Promise<AppUpdateCheckResult> = async () => ({
  status: 'unavailable',
  message: 'The updater is still starting. Try again in a moment.',
});

/** Run a user-requested update check. */
export function checkForAppUpdates(): Promise<AppUpdateCheckResult> {
  return runManualCheck();
}

/**
 * rpm and pacman installs have no package repository behind them, so electron-updater keeps them
 * current from latest-linux.yml (installing through pkexec + dnf/zypper/pacman). electron-builder
 * writes `resources/package-type` into every fpm package; deb reads "deb" and stays on the signed
 * APT repository, and the NixOS AppImage has no such file at all.
 */
function selfUpdatingLinuxPackage(): boolean {
  try {
    const type = readFileSync(join(process.resourcesPath, 'package-type'), 'utf8').trim();
    return type === 'rpm' || type === 'pacman';
  } catch (error) {
    // Absent on deb/AppImage/NixOS installs by design; anything else is a broken install.
    if (!isMissingFileError(error)) logger.error('[updater] could not read package-type', error);
    return false;
  }
}

function updaterInstance(): AppUpdater {
  // electron-updater is CommonJS; default import + destructuring is its documented ESM bridge.
  return electronUpdater.autoUpdater;
}

export function initUpdater(): () => void {
  if (!app.isPackaged) {
    logger.debug('[updater] skipped for unpackaged development build');
    runManualCheck = async () => ({
      status: 'unavailable',
      message: 'Update checks are only available in an installed app.',
    });
    return () => undefined;
  }
  if (process.platform === 'linux' && !selfUpdatingLinuxPackage()) {
    logger.info('[updater] Linux updates are managed by the signed APT/Nix package source');
    runManualCheck = async () => ({
      status: 'unavailable',
      message: 'Updates on Linux are managed by your package manager.',
    });
    return () => undefined;
  }

  const autoUpdater = updaterInstance();
  // AppUpdater's built-in error listener logs this same event before our
  // update_failed handler runs. Keep its log local and forward standalone diagnostics.
  autoUpdater.logger = {
    ...logger,
    error: (message, ...args) => {
      if (typeof message === 'string' && message.startsWith('Error: ')) logger.errorLocal(message, ...args);
      else logger.error(message, ...args);
    },
  };
  // Download in the background as soon as a check finds an update, so the startup check ends in
  // the "Restart and update" prompt below. With this off, only a manual "Check for updates"
  // ever downloaded anything, and installs sat on old versions indefinitely (a Windows 0.8.0
  // install was still reporting an error fixed in 0.8.1 a month after the fix shipped).
  autoUpdater.autoDownload = true;
  // Talysman must decide when its privileged service may restart; never install merely because
  // the tray application happened to quit.
  autoUpdater.autoInstallOnAppQuit = false;

  let downloaded: UpdateDownloadedEvent | null = null;
  let promptOpen = false;
  let activeCheck: Promise<AppUpdateCheckResult> | null = null;
  let userDeferred = false;
  /** What the updater is doing right now, so an 'error' event can say which step failed. */
  let phase: UpdatePhase = 'check';
  let targetVersion: string | undefined;
  /** Each failure arrives up to three ways (the 'error' event, the check promise, the download
   * promise); report it once. */
  const reported = new WeakSet<Error>();

  const reportUpdateFailure = (error: unknown, failedPhase: UpdatePhase = phase, extra: Record<string, unknown> = {}): void => {
    const err = toError(error);
    if (reported.has(err)) return;
    reported.add(err);
    logger.errorLocal(`[updater] ${failedPhase} failed`, err);
    track('update_failed', {
      phase: failedPhase,
      from_version: app.getVersion(),
      ...(targetVersion ? { to_version: targetVersion } : {}),
      message: err.message.slice(0, 2000),
      stack: err.stack?.slice(0, 4000),
      ...extra,
    });
  };

  installSignatureCheckRetry(autoUpdater, (error, attempt, willRetry) => {
    reportUpdateFailure(error, 'verify', { attempt, will_retry: willRetry });
  });

  const maybeOfferInstall = async (): Promise<void> => {
    if (!downloaded || promptOpen || userDeferred) return;
    promptOpen = true;
    const version = downloaded.version;
    try {
      const { response } = await dialog.showMessageBox({
        type: 'info',
        title: 'Talysman update ready',
        message: `Talysman ${version} has been downloaded.`,
        detail:
          'Restart now to install it. The enforcement service may be unavailable briefly while it is upgraded and restarted.',
        buttons: ['Restart and update', 'Later'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      track('update_prompt_answered', {
        from_version: app.getVersion(),
        to_version: version,
        choice: response === 0 ? 'install' : 'later',
      });
      if (response === 0) {
        logger.info(`[updater] installing ${version}`);
        phase = 'install';
        try {
          autoUpdater.quitAndInstall(false, true);
        } catch (error) {
          reportUpdateFailure(error, 'install');
        }
        return;
      }
      userDeferred = true;
      logger.info(`[updater] user deferred ${version}`);
    } catch (error) {
      reportUpdateFailure(error, 'install', { during: 'install prompt' });
    } finally {
      promptOpen = false;
    }
  };

  const check = (): Promise<AppUpdateCheckResult> => {
    if (activeCheck) return activeCheck;

    const nextCheck = (async (): Promise<AppUpdateCheckResult> => {
      userDeferred = false;
      try {
        logger.info('[updater] checking for updates');
        phase = 'check';
        const result = await autoUpdater.checkForUpdates();
        // electron-updater emits 'error', then rejects the separate download promise. Attach the
        // handler before any dialog can delay us (an unattached rejection is an unhandled one),
        // and report it — a download that never lands is an update the user never gets.
        void result?.downloadPromise?.catch((error: unknown) => reportUpdateFailure(error, 'download'));
        await maybeOfferInstall();

        if (!result) {
          return {
            status: 'error',
            message: 'The updater is unavailable right now.',
          };
        }
        if (result.isUpdateAvailable) {
          // autoDownload has already started the download; `update-downloaded` offers the install.
          return { status: 'update-available', version: result.updateInfo.version };
        }
        return { status: 'up-to-date', version: app.getVersion() };
      } catch (error) {
        reportUpdateFailure(error, 'check');
        return {
          status: 'error',
          message: error instanceof Error ? error.message : 'Unable to check for updates.',
        };
      }
    })().finally(() => {
      activeCheck = null;
    });
    activeCheck = nextCheck;

    return nextCheck;
  };

  runManualCheck = () => check();

  autoUpdater.on('update-available', (info) => {
    logger.info(`[updater] update available: ${info.version}`);
    targetVersion = info.version;
    phase = 'download';
  });
  autoUpdater.on('update-not-available', (info) => {
    logger.info(`[updater] current version is up to date (${info.version})`);
  });
  let lastLoggedDownloadBucket = -1;
  autoUpdater.on('download-progress', (progress) => {
    const bucket = Math.floor(progress.percent / 10);
    if (bucket !== lastLoggedDownloadBucket) {
      lastLoggedDownloadBucket = bucket;
      logger.info(`[updater] download ${Math.min(bucket * 10, 100)}%`);
    }
  });
  autoUpdater.on('update-downloaded', (event) => {
    downloaded = event;
    logger.info(`[updater] update downloaded: ${event.version}`);
    track('update_downloaded', { from_version: app.getVersion(), to_version: event.version });
    void maybeOfferInstall();
  });
  autoUpdater.on('error', (error) => {
    reportUpdateFailure(error);
  });

  const startupTimer = setTimeout(() => void check(), STARTUP_CHECK_DELAY_MS);
  startupTimer.unref();
  const interval = setInterval(() => void check(), CHECK_INTERVAL_MS);
  interval.unref();

  return () => {
    clearTimeout(startupTimer);
    clearInterval(interval);
  };
}

type SignatureVerifier = (publisherNames: string[], path: string) => Promise<string | null>;

/**
 * Wrap electron-updater's Windows signature check (NsisUpdater only; other platforms lack the
 * property) so a check that fails to *run* is retried after a pause. The verifier resolves a
 * string when the signature is genuinely wrong — that answer is final and never retried.
 */
function installSignatureCheckRetry(
  updater: AppUpdater,
  onFailure: (error: unknown, attempt: number, willRetry: boolean) => void,
): void {
  const target = updater as AppUpdater & { verifyUpdateCodeSignature?: SignatureVerifier };
  const original = target.verifyUpdateCodeSignature;
  if (typeof original !== 'function') return;
  target.verifyUpdateCodeSignature = async (publisherNames, path) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await original.call(updater, publisherNames, path);
      } catch (error) {
        const delay = SIGNATURE_CHECK_RETRY_DELAYS_MS[attempt - 1];
        onFailure(error, attempt, delay !== undefined);
        if (delay === undefined) throw error;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  };
}
