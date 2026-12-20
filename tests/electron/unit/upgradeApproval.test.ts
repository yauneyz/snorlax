import { beforeEach, expect, it, vi } from 'vitest';
import { dialog } from 'electron';
import {
  upgradeWithApproval,
  ServiceInstallDeclinedError,
} from '../../../apps/desktop/src/main/service/installer.js';
import { track } from '../../../apps/desktop/src/main/analytics.js';

vi.mock('electron', () => ({ dialog: { showMessageBox: vi.fn() } }));
vi.mock('../../../apps/desktop/src/main/analytics.js', () => ({ track: vi.fn(), analyticsPlatform: () => 'mac' }));
beforeEach(() => vi.clearAllMocks());

it('retries a cancelled upgrade without a failure dialog', async () => {
  vi.mocked(dialog.showMessageBox).mockResolvedValue({ response: 0, checkboxChecked: false });
  const install = vi.fn().mockRejectedValueOnce(new Error('User canceled. (-128)')).mockResolvedValue(undefined);
  await upgradeWithApproval(install);
  expect(install).toHaveBeenCalledTimes(2);
  expect(vi.mocked(track).mock.calls.map(([name]) => name)).toEqual([
    'service_install_started',
    'service_install_cancelled',
    'service_install_started',
    'service_installed',
  ]);
});

it('exits via the deliberate quit path when approval is refused', async () => {
  vi.mocked(dialog.showMessageBox).mockResolvedValue({ response: 1, checkboxChecked: false });
  await expect(
    upgradeWithApproval(async () => {
      throw new Error('(-128)');
    }),
  ).rejects.toBeInstanceOf(ServiceInstallDeclinedError);
});

it('leaves unexpected failures for the one bootstrap dialog', async () => {
  await expect(
    upgradeWithApproval(async () => {
      throw new Error('missing binary');
    }),
  ).rejects.toThrow('missing binary');
  expect(dialog.showMessageBox).not.toHaveBeenCalled();
  expect(track).toHaveBeenLastCalledWith('service_install_failed', expect.objectContaining({ phase: 'upgrade' }));
});
