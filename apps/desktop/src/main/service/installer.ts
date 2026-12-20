/** Privileged service installation and post-update version reconciliation. */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app, dialog } from 'electron';
import { PROTOCOL_VERSION } from '@talysman/shared';
import { logger } from '../logging.js';
import { analyticsPlatform, track } from '../analytics.js';
import type { ServiceConnection } from './connection.js';

const execFileAsync = promisify(execFile);
const SERVICE_RECONNECT_TIMEOUT_MS = 60_000;
const SERVICE_RECONNECT_POLL_MS = 1_000;
const MAC_SERVICE_LABEL = 'system/app.talysman.svc';

export function bundledServiceController(): string {
  return join(process.resourcesPath, 'bin', process.platform === 'win32' ? 'talysman-svcctl.exe' : 'talysman-svcctl');
}

export async function commandSucceeds(command: string, args: string[]): Promise<boolean> {
  try {
    await execFileAsync(command, args, { windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

function powershellSingleQuote(value: string): string {
  return value.replace(/'/g, "''");
}

export function windowsServiceError(error: unknown): Error {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  const message = String(code) === '1223'
    ? 'Administrator approval was cancelled. Reopen Talysman and approve the Windows prompt to repair blocking.'
    : `Talysman could not set up its background service (code ${code ?? 'unknown'}). Blocking may be unavailable.`;
  return new Error(message, { cause: error });
}

function trackInstallFailure(phase: 'setup' | 'repair' | 'upgrade', error: unknown): void {
  const reason = isElevationCancelled(error) ? 'user_cancelled' : error instanceof Error ? error.message : String(error);
  track('service_install_failed', { platform: analyticsPlatform(), phase, reason: reason.slice(0, 256) });
}

/** Run the packaged controller with OS-native elevation and wait for it to finish. */
export async function runElevatedServiceCommand(subcommand: 'install' | 'uninstall'): Promise<void> {
  const controller = bundledServiceController();
  if (!existsSync(controller)) {
    throw new Error(`Packaged service controller is missing: ${controller}`);
  }

  if (process.platform === 'win32') {
    const quoted = powershellSingleQuote(controller);
    const script =
      `try { $process = Start-Process -FilePath '${quoted}' -ArgumentList '${subcommand}' ` +
      '-Verb RunAs -Wait -PassThru -ErrorAction Stop; exit $process.ExitCode } ' +
      'catch { $e = $_.Exception.GetBaseException(); if ($e.NativeErrorCode) { exit $e.NativeErrorCode }; exit 1 }';
    try {
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        { windowsHide: true },
      );
    } catch (error) {
      logger.errorLocal('[installer] Windows service command failed', error);
      throw windowsServiceError(error);
    }
    return;
  }

  if (process.platform === 'darwin') {
    const shellCommand = `'${controller.replace(/'/g, `'"'"'`)}' ${subcommand}`;
    const appleScript = `do shell script ${JSON.stringify(shellCommand)} with administrator privileges`;
    await execFileAsync('osascript', ['-e', appleScript]);
    return;
  }

  // Public Linux installations are owned by the package manager. This is a recovery path for a
  // failed post-install hook, not the routine update mechanism.
  await execFileAsync('pkexec', [controller, subcommand]);
}

async function waitForServiceVersion(service: ServiceConnection, expectedVersion: string): Promise<void> {
  const deadline = Date.now() + SERVICE_RECONNECT_TIMEOUT_MS;
  let lastIdentity = 'unreachable';
  while (Date.now() < deadline) {
    if (service.connected) {
      try {
        const ping = await service.request('ping', undefined);
        lastIdentity = `${ping.version}/protocol-${ping.protocolVersion}`;
        if (ping.version === expectedVersion && ping.protocolVersion === PROTOCOL_VERSION) return;
      } catch {
        // The pipe is expected to disappear briefly while the service restarts.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, SERVICE_RECONNECT_POLL_MS));
  }
  throw new Error(
    `Service did not report ${expectedVersion}/protocol-${PROTOCOL_VERSION} within 60 seconds (last: ${lastIdentity}).`,
  );
}

/** The user dismissed the OS administrator prompt (macOS osascript -128, Windows UAC "No"). */
export function isElevationCancelled(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /approval was cancell?ed|User cancell?ed|\(-128\)|canceled by the user/i.test(message);
}

/**
 * The person chose Quit at the approval prompt. bootstrap() treats this as a deliberate exit, not
 * a startup failure: no "could not start" dialog and no bootstrap_failed in the error log.
 */
export class ServiceInstallDeclinedError extends Error {
  constructor() {
    super('Administrator approval for the Talysman service was declined.');
    this.name = 'ServiceInstallDeclinedError';
  }
}

/**
 * Ensure first-run macOS installs have a LaunchDaemon before the initial pipe connection.
 * Windows NSIS and Linux packages perform this step in their installer hooks.
 *
 * Cancelling the password prompt used to fall straight through to the generic "Talysman could
 * not start" dialog with a raw osascript error. Now it explains why approval is needed and offers
 * a retry.
 */
export async function ensureServiceInstalled(): Promise<void> {
  if (!app.isPackaged || process.platform !== 'darwin') return;
  if (await commandSucceeds('launchctl', ['print', MAC_SERVICE_LABEL])) return;

  for (;;) {
    logger.info('[installer] macOS service is not installed; requesting administrator approval');
    track('service_install_started', { platform: analyticsPlatform() });
    try {
      await runElevatedServiceCommand('install');
      track('service_installed', { platform: analyticsPlatform() });
      return;
    } catch (error) {
      const cancelled = isElevationCancelled(error);
      trackInstallFailure('setup', error);
      if (!cancelled) throw error;
    }

    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title: 'Administrator approval needed',
      message: 'Talysman needs your approval to finish setting up.',
      detail:
        'Blocking is done by a small background service that runs with system privileges, so macOS asks for your password once to install it. Talysman cannot block anything without it.',
      buttons: ['Try again', 'Quit'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) throw new ServiceInstallDeclinedError();
  }
}

/**
 * Repair a service that is registered but not answering on its pipe: a LaunchDaemon/Windows
 * service that crashed, stopped, or was throttled by launchd. ensureServiceInstalled only sees
 * that launchd has the job, so without this the app just quit on every launch until the next
 * reboot happened to bring the daemon back. The controller's install bounces and restarts it.
 * Linux daemons are owned by the package manager, so there's nothing to do there.
 *
 * Returns undefined when no repair applies, so the caller rethrows its original error.
 */
export async function repairUnreachableService<T>(reconnect: () => Promise<T>): Promise<T | undefined> {
  if (!app.isPackaged || (process.platform !== 'darwin' && process.platform !== 'win32')) return undefined;

  logger.warn('[installer] service is registered but unreachable; reinstalling to restart it');
  track('service_install_started', { platform: analyticsPlatform(), phase: 'repair' });
  try {
    await runElevatedServiceCommand('install');
    const connection = await reconnect();
    track('service_installed', { platform: analyticsPlatform(), phase: 'repair' });
    return connection;
  } catch (error) {
    trackInstallFailure('repair', error);
    throw error;
  }
}

/**
 * Reconcile the privileged service after an application update. Install/repair is idempotent:
 * native controllers repair registration and restart the service in place.
 */
export async function ensureServiceCurrent(service: ServiceConnection): Promise<void> {
  if (!app.isPackaged) return;

  let running: { version: string; protocolVersion: number };
  try {
    running = await service.request('ping', undefined);
  } catch (error) {
    logger.error('[installer] cannot query service version; skipping the upgrade check', error);
    return;
  }

  const expectedVersion = app.getVersion();
  if (running.version === expectedVersion && running.protocolVersion === PROTOCOL_VERSION) {
    logger.info(`[installer] service is current (${running.version}/protocol-${running.protocolVersion})`);
    return;
  }

  logger.warn(
    `[installer] service ${running.version}/protocol-${running.protocolVersion} differs from app ${expectedVersion}/protocol-${PROTOCOL_VERSION}; repairing`,
  );
  await upgradeWithApproval(async () => {
    await runElevatedServiceCommand('install');
    await waitForServiceVersion(service, expectedVersion);
  });
}

export async function upgradeWithApproval(install: () => Promise<void>): Promise<void> {
  const phase = 'upgrade';
  const platform = analyticsPlatform();
  for (;;) {
    track('service_install_started', { platform, phase });
    try {
      await install();
      track('service_installed', { platform, phase });
      return;
    } catch (error) {
      if (!isElevationCancelled(error)) {
        trackInstallFailure(phase, error);
        throw error; // Bootstrap owns the single failure dialog. Never run against a stale service.
      }
      track('service_install_cancelled', { platform, phase, reason: 'user_cancelled' });
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        title: 'Finish updating Talysman',
        message: 'Talysman needs administrator approval to update its blocking service.',
        detail: 'Approve the next system prompt to finish updating. If you quit, reopen Talysman to try again.',
        buttons: ['Try Again', 'Quit'],
        defaultId: 0, cancelId: 1, noLink: true,
      });
      if (response !== 0) throw new ServiceInstallDeclinedError();
    }
  }
}
