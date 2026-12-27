import { setImmediate } from 'node:timers/promises';
import { beforeEach, expect, it, vi } from 'vitest';
import { checkForAppUpdates, initUpdater } from '../../../apps/desktop/src/main/updater.js';
import { logger } from '../../../apps/desktop/src/main/logging.js';
import { track } from '../../../apps/desktop/src/main/analytics.js';

const { updater, showMessageBox, verifySignature } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events');
  const verifySignature = vi.fn();
  return {
    // verifyUpdateCodeSignature is the NsisUpdater hook initUpdater wraps with a retry.
    updater: Object.assign(new EventEmitter(), {
      logger: undefined as { error(message: string): void } | undefined,
      checkForUpdates: vi.fn(),
      verifyUpdateCodeSignature: verifySignature as (names: string[], path: string) => Promise<string | null>,
    }),
    showMessageBox: vi.fn(),
    verifySignature,
  };
});

vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '0.12.0' },
  dialog: { showMessageBox },
}));
// Resolve the desktop-only dependency from its workspace.
vi.mock('../../../apps/desktop/node_modules/electron-updater', () => ({
  default: { autoUpdater: updater },
}));
vi.mock('../../../apps/desktop/src/main/logging.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), errorLocal: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../../apps/desktop/src/main/analytics.js', () => ({ track: vi.fn() }));

beforeEach(() => {
  updater.removeAllListeners();
  vi.mocked(logger.error).mockClear();
  vi.mocked(track).mockClear();
  vi.mocked(logger.errorLocal).mockClear();
});

async function withWindows<T>(fn: () => Promise<T>): Promise<T> {
  const platform = process.platform;
  Object.defineProperty(process, 'platform', { value: 'win32' });
  try {
    return await fn();
  } finally {
    Object.defineProperty(process, 'platform', { value: platform });
  }
}

it('reports a background signature failure once, without an unhandled rejection', async () => {
  await withWindows(async () => {
    const stop = initUpdater();
    try {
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

      // electron-updater surfaces one failure twice: the 'error' event and the download promise.
      const error = new Error('Get-AuthenticodeSignature failed');
      updater.emit('error', error);
      download.reject(error);
      await setImmediate(); // Give Node a turn to report any unhandled rejection to Vitest.

      expect(logger.errorLocal).toHaveBeenCalledWith(expect.stringContaining('[updater]'), error);
      const failures = vi.mocked(track).mock.calls.filter(([event]) => event === 'update_failed');
      expect(failures).toHaveLength(1);
      expect(failures[0]![1]).toMatchObject({
        from_version: '0.12.0',
        message: 'Get-AuthenticodeSignature failed',
      });
      expect(showMessageBox).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  });
});

it('retries a signature check that failed to run, reporting each failed attempt', async () => {
  vi.useFakeTimers();
  try {
    await withWindows(async () => {
      verifySignature.mockReset();
      verifySignature.mockRejectedValueOnce(new Error('Command failed: Get-AuthenticodeSignature'));
      verifySignature.mockResolvedValueOnce(null);
      const stop = initUpdater();
      try {
        const verified = updater.verifyUpdateCodeSignature(['Talysman'], 'C:\\temp\\setup.exe');
        await vi.advanceTimersByTimeAsync(10_000);
        await expect(verified).resolves.toBeNull();
        expect(verifySignature).toHaveBeenCalledTimes(2);
        expect(track).toHaveBeenCalledWith(
          'update_failed',
          expect.objectContaining({ phase: 'verify', attempt: 1, will_retry: true }),
        );
      } finally {
        stop();
      }
    });
  } finally {
    vi.useRealTimers();
  }
});

it('never retries a signature that was checked and found wrong', async () => {
  await withWindows(async () => {
    verifySignature.mockReset();
    verifySignature.mockResolvedValueOnce('publisher mismatch');
    const stop = initUpdater();
    try {
      await expect(updater.verifyUpdateCodeSignature(['Talysman'], 'setup.exe')).resolves.toBe('publisher mismatch');
      expect(verifySignature).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });
});

it('reports a network change once across the updater logger, error event and rejected check', async () => {
  await withWindows(async () => {
    const stop = initUpdater();
    try {
      const error = new Error('net::ERR_NETWORK_CHANGED');
      updater.checkForUpdates.mockImplementationOnce(async () => {
        updater.logger!.error(`Error: ${error.stack}`);
        updater.emit('error', error);
        throw error;
      });
      await expect(checkForAppUpdates()).resolves.toEqual({ status: 'error', message: error.message });
      expect(logger.error).not.toHaveBeenCalled();
      expect(track).toHaveBeenCalledTimes(1);
      expect(track).toHaveBeenCalledWith('update_failed', expect.objectContaining({ phase: 'check', message: error.message }));
      updater.logger!.error('missing updater configuration');
      expect(logger.error).toHaveBeenCalledWith('missing updater configuration');
    } finally {
      stop();
    }
  });
});
