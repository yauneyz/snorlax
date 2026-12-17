import { setImmediate } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { checkForAppUpdates, initUpdater } from '../../../apps/desktop/src/main/updater.js';
import { logger } from '../../../apps/desktop/src/main/logging.js';

const { updater, showMessageBox } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events');
  return {
    updater: Object.assign(new EventEmitter(), { checkForUpdates: vi.fn() }),
    showMessageBox: vi.fn(),
  };
});

vi.mock('electron', () => ({
  app: { isPackaged: true },
  dialog: { showMessageBox },
}));
// Resolve the desktop-only dependency from its workspace.
vi.mock('../../../apps/desktop/node_modules/electron-updater', () => ({
  default: { autoUpdater: updater },
}));
vi.mock('../../../apps/desktop/src/main/logging.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

it('handles a background signature failure after the update check returns', async () => {
  const platform = process.platform;
  Object.defineProperty(process, 'platform', { value: 'win32' });
  let stop: (() => void) | undefined;
  try {
    stop = initUpdater();
    const download = Promise.withResolvers<string[]>();
    updater.checkForUpdates.mockResolvedValue({
      isUpdateAvailable: true,
      updateInfo: { version: '0.13.0' },
      downloadPromise: download.promise,
    });
    await expect(checkForAppUpdates()).resolves.toEqual({
      status: 'update-available',
      version: '0.13.0',
    });

    const error = new Error('Get-AuthenticodeSignature failed');
    updater.emit('error', error);
    download.reject(error);
    await setImmediate(); // Give Node a turn to report any unhandled rejection to Vitest.
    expect(logger.error).toHaveBeenCalledWith('[updater] error', error);
    expect(showMessageBox).not.toHaveBeenCalled();
  } finally {
    stop?.();
    Object.defineProperty(process, 'platform', { value: platform });
  }
});
