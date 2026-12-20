import { dialog, Notification } from 'electron';
import { track } from '../analytics.js';
import { logger } from '../logging.js';

const WATCHDOG_KILLED_DETAIL =
  'The browser could not prove that the Talysman extension was active during locked Focus mode. ' +
  'Enable or reinstall the extension, allow its permissions, and then reopen the browser. ' +
  'If this browser does not support the extension, use a supported browser instead.';

// Keep active notifications alive until the OS closes them so click handlers remain reliable.
const activeWatchdogNotifications = new Set<Notification>();

let notificationsBlocked = false;

async function showWatchdogKilledDialog(title: string, reason: string): Promise<void> {
  const incident_id = crypto.randomUUID();
  track('notification_fallback', { incident_id, reason });
  try {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title,
      message: title,
      detail: WATCHDOG_KILLED_DETAIL,
      buttons: ['Open Talysman', 'Dismiss'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    track('notification_fallback_result', { incident_id, action: response === 0 ? 'open' : 'dismiss' });
    if (response === 0) {
      await import('../window.js')
        .then(({ showMainWindow }) => showMainWindow())
        .catch((error) => logger.error('[notification] could not open Talysman', error));
    }
  } catch (error) {
    track('main_process_error', {
      incident_id,
      context: 'notification',
      code: 'watchdog_dialog_failed',
      message: String(error).slice(0, 2000),
    });
  }
}

export function notifyBrowserWatchdogKilled(browser: string): void {
  const title = `Talysman closed ${browser}`;
  let notification: Notification | undefined;
  let usedFallback = false;
  function fallback(error: unknown) {
    if (usedFallback) return;
    usedFallback = true;
    if (notification) activeWatchdogNotifications.delete(notification);
    if (String(error).includes('-2143420140')) notificationsBlocked = true;
    logger.warn('[notification] using dialog fallback', error);
    void showWatchdogKilledDialog(
      title,
      notificationsBlocked ? 'settings_blocked' : error === 'unsupported' ? 'unsupported' : 'native_failed',
    );
  }
  try {
    if (notificationsBlocked || !Notification.isSupported()) return fallback('unsupported');
    const notice = new Notification({
      title,
      body: WATCHDOG_KILLED_DETAIL,
      urgency: 'critical',
      timeoutType: 'never',
      silent: false,
    });
    notification = notice;
    notice.on('click', () => {
      void import('../window.js').then(({ showMainWindow }) => showMainWindow());
    });
    notice.once('failed', (_event, error) => fallback(error));
    notice.once('close', () => activeWatchdogNotifications.delete(notice));
    activeWatchdogNotifications.add(notice);
    notice.show();
  } catch (error) {
    fallback(error);
  }
}
