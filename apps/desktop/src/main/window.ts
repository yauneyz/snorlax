/**
 * Creates the main BrowserWindow with secure defaults (contextIsolation on, nodeIntegration
 * off, sandboxed renderer) and handles the talysman:// deep link: the Supabase OAuth return
 * (auth/callback) and the Stripe checkout return (billing/success|cancel).
 */

import { existsSync } from 'node:fs';
import { freemem } from 'node:os';
import { join } from 'node:path';
import { app, BrowserWindow, shell } from 'electron';
import {
  DESKTOP_AUTH_CALLBACK_PATH,
  DESKTOP_AUTH_RESET_CALLBACK_PATH,
  DESKTOP_BILLING_SUCCESS_PATH,
} from '@talysman/auth-contracts';
import { palette } from '@talysman/shared';
import { config } from './config.js';
import { logger } from './logging.js';
import { flushEvents, recordAppOpen, track } from './analytics.js';
import { completeOAuth, reportAuthFlowError } from './auth/supabase.js';
import { applyPlanLimitsNow, broadcastAppEvent, watchForPurchase } from './ipc/handlers.js';
import { RendererRecovery } from './rendererRecovery.js';
import { parseDeepLink } from './deepLink.js';

let mainWindow: BrowserWindow | null = null;

/**
 * False until bootstrap has registered the IPC handlers. A window opened before then (macOS
 * fires `activate` on first launch; a second launch fires `second-instance`) loads a renderer
 * whose every ipcRenderer.invoke rejects with "No handler registered" — bootstrap opens the
 * first window itself once it's safe.
 */
let windowsAllowed = false;

/**
 * Renderer kills during quit/update are reported (so a pattern is still visible) but tagged, so
 * the feed can tell "Windows tore the app down for an installer" from "the UI crashed".
 */
let appQuitting = false;
app.on('before-quit', () => {
  appQuitting = true;
});

export function allowWindows(): void {
  windowsAllowed = true;
}

/**
 * Window icon for Linux and Windows, which read it off the window rather than the bundle (macOS
 * uses the .icns baked in by electron-builder). Packaged builds get it from extraResources; dev
 * falls back to the repo copy.
 */
function windowIcon(): string {
  const packaged = join(process.resourcesPath ?? __dirname, 'icon.png');
  return existsSync(packaged) ? packaged : join(__dirname, '../../resources/icon.png');
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}

export function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1160,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    show: false,
    backgroundColor: palette.colors.background,
    title: 'Talysman',
    icon: windowIcon(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.on('ready-to-show', () => win.show());

  const recovery = new RendererRecovery();
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  function loadRenderer() {
    const load = config.isDev && devUrl
      ? win.loadURL(devUrl)
      : win.loadFile(join(__dirname, '../renderer/index.html'));
    // did-fail-load and render-process-gone report failures.
    void load.catch((error) => logger.errorLocal('[window] load failed', error));
  }
  win.webContents.on('did-finish-load', () => {
    const result = recovery.finished();
    if (result) {
      track('window_recovered', result);
      void flushEvents();
    }
  });

  // "UI fails to open" case a bootstrap try/catch can't see: the window is created fine but
  // the page inside it never loads, or the renderer dies after loading.
  win.webContents.on('did-fail-load', (_e, errorCode, errorDescription) => {
    logger.errorLocal(`[window] did-fail-load ${errorCode}: ${errorDescription}`);
    track('window_load_failed', { message: `did-fail-load ${errorCode}: ${errorDescription}` });
    void flushEvents();
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    const result = recovery.gone(details.reason, details.exitCode, appQuitting);
    if (!result) return;
    logger.errorLocal(`[window] renderer gone: ${details.reason} (exit ${details.exitCode})`);
    track('window_load_failed', {
      message: `render-process-gone: ${details.reason}${appQuitting ? ' (while quitting)' : ''}`,
      ...result,
      window_visible: win.isVisible(),
      free_memory_mb: Math.round(freemem() / (1024 * 1024)),
      reason: details.reason,
      exit_code: details.exitCode,
      during_quit: appQuitting,
      uptime_s: Math.round(process.uptime()),
    });
    void flushEvents();
    if (result.reload) {
      setImmediate(() => {
        if (!appQuitting && !win.isDestroyed() && !win.webContents.isDestroyed()) loadRenderer();
      });
    }
  });

  // Open target=_blank / external links in the system browser, never in-app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url).catch((error) => logger.error('[window] external link failed', error));
    return { action: 'deny' };
  });

  loadRenderer();
  mainWindow = win;
  win.on('closed', () => {
    mainWindow = null;
  });
  return win;
}

function presentWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** Show the existing main window, or recreate it after the user closed it to the tray. */
export function showMainWindow(): BrowserWindow | null {
  if (!app.isReady()) {
    void app.whenReady().then(() => showMainWindow());
    return mainWindow;
  }
  if (!windowsAllowed) return mainWindow;

  recordAppOpen();

  const existingWindow = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  const win = existingWindow ?? createWindow();
  if (existingWindow) {
    presentWindow(win);
  } else {
    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) presentWindow(win);
    });
  }
  return win;
}

/**
 * Handle a talysman:// deep link:
 *  - auth/callback?code=…       → finish the Supabase OAuth/confirmation exchange.
 *  - auth/reset-callback?code=… → establish a password-recovery session; the renderer sees
 *                                 `passwordRecovery` via authStatus and shows the reset form.
 *  - billing/success            → refresh entitlement (the webhook is the authoritative sync).
 *  - billing/cancel             → just refocus the window.
 */
export async function handleDeepLink(url: string): Promise<void> {
  try {
    const parsed = parseDeepLink(url);
    // Never log the query string: authentication deep links contain a short-lived code.
    logger.info(`[deeplink] ${parsed.logLabel}`);

    if (
      parsed.path === DESKTOP_AUTH_CALLBACK_PATH ||
      parsed.path === DESKTOP_AUTH_RESET_CALLBACK_PATH
    ) {
      const oauthError = parsed.error;
      const code = parsed.code;
      if (oauthError) {
        reportAuthFlowError(
          oauthError === 'access_denied'
            ? 'Google sign-in was cancelled.'
            : 'Google sign-in could not be completed. Please try again.',
        );
      } else if (code) {
        await completeOAuth(code, {
          recovery: parsed.path === DESKTOP_AUTH_RESET_CALLBACK_PATH,
        });
        await applyPlanLimitsNow();
        broadcastAppEvent('authChanged');
      } else {
        reportAuthFlowError('Google sign-in returned without an authorization code.');
      }
    } else if (parsed.path === DESKTOP_BILLING_SUCCESS_PATH) {
      await applyPlanLimitsNow();
      broadcastAppEvent('entitlementChanged');
      // The webhook may not have landed yet; keep checking until it has.
      watchForPurchase();
    } else if (parsed.path === 'override') {
      // "Other options" on the extension's blocked page: the key-gated overrides live here.
      showMainWindow();
      broadcastAppEvent('openOverrides');
      return;
    }
  } catch (e) {
    logger.error('[deeplink] failed to handle', (e as Error).message);
    reportAuthFlowError((e as Error).message);
  }

  showMainWindow();
}
