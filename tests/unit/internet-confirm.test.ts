import { beforeEach, expect, it, vi } from 'vitest';
import type { Command } from '@talysman/shared';
import { answerArming, useArmConfirm } from '../../apps/desktop/src/renderer/lib/armConfirm.js';
import { runCommand } from '../../apps/desktop/src/renderer/lib/engine.js';

const { request, getState } = vi.hoisted(() => ({ request: vi.fn(), getState: vi.fn() }));
vi.mock('../../apps/desktop/src/renderer/lib/bridge.js', () => ({ request }));
vi.mock('../../apps/desktop/src/renderer/store/useFocusStore.js', () => ({
  useFocusStore: { getState },
}));

const block = { defaultAction: 'block', allowedDomains: [] as string[] };
const allow = { defaultAction: 'allow', allowedDomains: [] as string[] };
function profile(policy = allow) {
  return { id: 'p', name: 'Work', config: { policy } };
}
function edit(policy = block) {
  return { type: 'upsertProfile', profile: profile(policy) } as Command;
}
const start = { type: 'setLatch', profileId: 'p', on: true } as const;
function setup(policy = allow, keyPresent = true) {
  const current = {
    profile: profile(policy),
    activation: { active: false, paused: false },
  };
  const engine = { profiles: [current], overrides: { suppressed: [], lockedBypass: [] } };
  getState.mockReturnValue({ keyPresent, engine, refresh: vi.fn() });
  return current;
}

beforeEach(() => {
  answerArming(false);
  vi.resetAllMocks();
  request.mockResolvedValue({});
  setup();
});

it('waits for explicit consent even with a key and a previously empty allow list', async () => {
  const pending = runCommand(edit());
  expect(useArmConfirm.getState().pending?.internetWarning).toContain('Work');
  expect(request).not.toHaveBeenCalled();
  answerArming(false);
  await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  expect(request).not.toHaveBeenCalled();
});

it('warns about the last allowed site and sends one edit on confirmation', async () => {
  setup({ ...block, allowedDomains: ['example.org'] });
  const command = edit();
  const pending = runCommand(command);
  expect(useArmConfirm.getState().pending?.internetWarning).toContain('1 allowed site');
  answerArming(true);
  await pending;
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('applyCommand', { command });
});

it('confirms a saved block-all mode on start and resume with the key present', async () => {
  const current = setup(block);
  for (const command of [start, { type: 'reenableAll' }] as const) {
    current.activation.paused = command.type === 'reenableAll';
    const pending = runCommand(command);
    expect(useArmConfirm.getState().pending?.internetWarning).toContain('Work');
    answerArming(false);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  }
  expect(request).not.toHaveBeenCalled();
});

it('does not warn for normal starts, nonempty allow lists or unrelated edits', async () => {
  await runCommand(start);
  await runCommand(edit({ ...block, allowedDomains: ['example.org'] }));
  setup(block);
  await runCommand(edit());
  await runCommand({ ...start, on: false });
  expect(request).toHaveBeenCalledTimes(4);
  expect(useArmConfirm.getState().pending).toBeNull();
});

it('uses one prompt without a key and never applies a declined change', async () => {
  setup(block, false);
  request.mockResolvedValue({ arming: ['Turns on Work'] });
  const pending = runCommand(start);
  await vi.waitFor(() => expect(useArmConfirm.getState().pending?.internetWarning).toContain('Work'));
  expect(useArmConfirm.getState().pending?.items).toEqual(['Turns on Work']);
  answerArming(false);
  await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('applyCommand', { command: start, dryRun: true });
});
