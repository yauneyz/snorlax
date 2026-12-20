import { beforeEach, expect, it, vi } from 'vitest';
import { dialog, Notification } from 'electron';
import { track } from '../../../apps/desktop/src/main/analytics.js';

vi.mock('electron', () => ({
  Notification: class {
    static isSupported = vi.fn(() => true);
    on() {}
    once() {}
    show() {
      throw new Error('Settings prevent notification (HRESULT: -2143420140)');
    }
  },
  dialog: { showMessageBox: vi.fn() },
}));
vi.mock('../../../apps/desktop/src/main/analytics.js', () => ({ track: vi.fn() }));
vi.mock('../../../apps/desktop/src/main/logging.js', () => ({ logger: { warn: vi.fn() } }));

beforeEach(() => vi.clearAllMocks());

it('backs off after Windows blocks notifications and pairs each dialog with its outcome', async () => {
  const { notifyBrowserWatchdogKilled } =
    await import('../../../apps/desktop/src/main/ipc/watchdogNotification.js');
  vi.mocked(dialog.showMessageBox)
    .mockResolvedValueOnce({ response: 1, checkboxChecked: false })
    .mockRejectedValueOnce(new Error('dialog unavailable'));
  notifyBrowserWatchdogKilled('test');
  await Promise.resolve();
  notifyBrowserWatchdogKilled('test');
  await Promise.resolve();
  expect(Notification.isSupported).toHaveBeenCalledOnce();
  const calls = vi.mocked(track).mock.calls;
  expect(calls[0]?.[1]?.reason).toBe('settings_blocked');
  expect(calls[1]).toEqual([
    'notification_fallback_result',
    { incident_id: calls[0]?.[1]?.incident_id, action: 'dismiss' },
  ]);
  expect(calls[3]).toEqual([
    'main_process_error',
    expect.objectContaining({
      incident_id: calls[2]?.[1]?.incident_id,
      code: 'watchdog_dialog_failed',
    }),
  ]);
});
