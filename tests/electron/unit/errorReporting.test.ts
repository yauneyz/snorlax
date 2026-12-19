import { beforeEach, describe, expect, it, vi } from 'vitest';
import { track } from '../../../apps/desktop/src/main/analytics.js';
import {
  installErrorReporting,
  MAX_REPORTS_PER_FINGERPRINT,
  reportError,
  reportSuppressedErrors,
  reportUnlessMissing,
} from '../../../apps/desktop/src/main/errorReporting.js';
import { isNetworkError, scrubProps, scrubUserPaths } from '../../../apps/desktop/src/main/errorUtils.js';
import { logger } from '../../../apps/desktop/src/main/logging.js';

vi.mock('../../../apps/desktop/src/main/analytics.js', () => ({
  track: vi.fn(),
  onBeforeShutdownFlush: vi.fn(),
}));
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, default: { ...actual, homedir: () => 'C:\\Users\\kiidk' } };
});

beforeEach(() => vi.mocked(track).mockClear());

describe('scrubUserPaths', () => {
  it('removes the account name from the production updater failure', () => {
    const message =
      "Command failed: powershell.exe -Command \"Get-AuthenticodeSignature -LiteralPath 'C:\\Users\\kiidk\\AppData\\Local\\talysman-updater\\pending\\temp-Talysman-Setup-0.13.0-x64.exe'\"";
    const scrubbed = scrubUserPaths(message);
    expect(scrubbed).not.toContain('kiidk');
    expect(scrubbed).toContain("'~\\AppData\\Local\\talysman-updater");
  });

  it('covers other accounts, escaped backslashes, macOS and Linux homes', () => {
    expect(scrubUserPaths('C:\\\\Users\\\\someone\\\\x')).toBe('~\\\\x');
    expect(scrubUserPaths('D:/Users/Other Name/x')).toBe('~/x');
    expect(scrubUserPaths("'C:\\Users\\John Smith\\AppData'")).toBe("'~\\AppData'");
    expect(scrubUserPaths('at /Users/alice/Library/x.js:1')).toBe('at ~/Library/x.js:1');
    expect(scrubUserPaths('at /home/bob/.config/x')).toBe('at ~/.config/x');
  });

  it('scrubs every string nested in props', () => {
    expect(scrubProps({ message: '/home/bob/x', nested: { list: ['/Users/al/y', 3] }, n: 1 })).toEqual({
      message: '~/x',
      nested: { list: ['~/y', 3] },
      n: 1,
    });
  });
});

describe('reportError', () => {
  it('sends context, message and stack as main_process_error', () => {
    const error = new Error('boom');
    reportError('updater', error);
    expect(track).toHaveBeenCalledWith(
      'main_process_error',
      expect.objectContaining({ context: 'updater', message: 'boom', stack: error.stack, fatal: false, occurrence: 1 }),
    );
  });

  it('caps a repeating failure, counts the rest, and summarizes them at quit', () => {
    for (let i = 0; i < MAX_REPORTS_PER_FINGERPRINT + 5; i += 1) {
      // Differing ids must not defeat the cap.
      reportError('service', new Error(`request ${i} timed out`));
    }
    expect(track).toHaveBeenCalledTimes(MAX_REPORTS_PER_FINGERPRINT);
    vi.mocked(track).mockClear();
    reportSuppressedErrors();
    expect(track).toHaveBeenCalledWith(
      'main_process_error',
      expect.objectContaining({ context: 'repeated_error', repeat_of: 'service', suppressed_count: 5 }),
    );
  });

  it('ignores a missing file but reports any other read failure', () => {
    reportUnlessMissing('onboarding', Object.assign(new Error('nope'), { code: 'ENOENT' }));
    expect(track).not.toHaveBeenCalled();
    reportUnlessMissing('onboarding', new SyntaxError('Unexpected token'));
    expect(track).toHaveBeenCalledTimes(1);
  });
});

describe('logger.error forwarding', () => {
  it('reports every logger.error with its [tag] as context, but not errorLocal', () => {
    installErrorReporting();
    const error = new Error('decrypt failed');
    logger.error('[auth] stored session unreadable; signing out', error);
    expect(track).toHaveBeenCalledWith(
      'main_process_error',
      expect.objectContaining({ context: 'auth', message: 'decrypt failed' }),
    );
    vi.mocked(track).mockClear();
    logger.error('[installer] service is registered but unreachable');
    expect(track).toHaveBeenCalledWith(
      'main_process_error',
      expect.objectContaining({ context: 'installer', message: 'service is registered but unreachable' }),
    );
    vi.mocked(track).mockClear();
    logger.errorLocal('[main] bootstrap failed', error);
    expect(track).not.toHaveBeenCalled();
  });
});

describe('isNetworkError', () => {
  it('separates being offline from a server or code failure', () => {
    expect(isNetworkError(new TypeError('fetch failed'))).toBe(true);
    expect(isNetworkError(Object.assign(new Error('x'), { name: 'TimeoutError' }))).toBe(true);
    expect(isNetworkError(new Error('x', { cause: Object.assign(new Error(), { code: 'ENOTFOUND' }) }))).toBe(true);
    expect(isNetworkError(new Error('entitlement request failed: 500'))).toBe(false);
  });
});
