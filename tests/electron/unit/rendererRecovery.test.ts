import { expect, it, vi } from 'vitest';
import { RendererRecovery } from '../../../apps/desktop/src/main/rendererRecovery.js';
import { releaseSmartFiltering, type ServiceConnection } from '../../../apps/desktop/src/main/service/connection.js';

it('deduplicates renderer deaths, records recovery once and bounds reloads', () => {
  const state = new RendererRecovery();
  state.finished(1);
  const first = state.gone('crashed', -2147483645, false, 10);
  expect(first).toMatchObject({ reload: true, loaded_before_crash: true });
  expect(state.gone('crashed', -2147483645, false, 11)).toBeUndefined();
  expect(state.finished(250)).toEqual({ incident_id: first?.incident_id, downtime_ms: 240 });
  expect(state.finished(300)).toBeUndefined();
  expect(state.gone('crashed', -2147483645, false, 2410)?.reload).toBe(false);
});

it('never reloads during quit or reports success after the retry crashes', () => {
  const state = new RendererRecovery();
  expect(state.gone('clean-exit', 0, false)).toBeUndefined();
  expect(state.gone('oom', 1, false)?.reload).toBe(true);
  expect(state.gone('crashed', 2, false)?.reload).toBe(false);
  expect(state.finished()).toBeUndefined();
  expect(new RendererRecovery().gone('crashed', 1, true)?.reload).toBe(false);
});

it('reconnects before relinquishing smart filtering', async () => {
  const service = { connected: false, connect: vi.fn().mockResolvedValue(undefined), request: vi.fn().mockResolvedValue({}) };
  await releaseSmartFiltering(service as unknown as ServiceConnection, 1000);
  expect(service.connect).toHaveBeenCalledOnce();
  expect(service.request).toHaveBeenCalledWith('setSmartFilteringEnabled', { enabled: false });
});

it('never sends a late handoff after the shutdown deadline', async () => {
  const ready = Promise.withResolvers<void>();
  const service = { connected: false, connect: () => ready.promise, request: vi.fn() };
  await expect(releaseSmartFiltering(service as unknown as ServiceConnection, 1)).rejects.toThrow('disconnected');
  ready.resolve();
  await ready.promise;
  expect(service.request).not.toHaveBeenCalled();
});
