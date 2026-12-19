import { beforeEach, expect, it, vi } from 'vitest';

const files = new Map<string, string>();
const version = { current: '0.16.0' };

vi.mock('node:fs/promises', () => ({
  readFile: vi.fn(async (path: string) => {
    const value = files.get(path);
    if (value === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
    return value;
  }),
  writeFile: vi.fn(async (path: string, data: string) => {
    files.set(path, data);
  }),
}));
vi.mock('electron', () => ({ app: { getVersion: () => version.current } }));
vi.mock('../../../apps/desktop/src/main/config.js', () => ({ config: { apiBaseUrl: 'http://test' } }));
vi.mock('../../../apps/desktop/src/main/auth/supabase.js', () => ({ getAccessToken: vi.fn() }));
vi.mock('../../../apps/desktop/src/main/logging.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), errorLocal: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../../apps/desktop/src/main/deviceIdentity.js', () => ({
  pathFor: async (name: string) => `/data/${name}`,
  loadDeviceIdentity: async () => ({ identity: { deviceId: 'device-1', installedAt: '2026-12-01T00:00:00Z' } }),
}));

async function freshModule() {
  vi.resetModules();
  return import('../../../apps/desktop/src/main/analytics.js');
}

/** Wait for the module's serialized write chain to drain, then read the queued event names. */
async function queuedEvents(analytics: Awaited<ReturnType<typeof freshModule>>): Promise<Array<{ event: string; props: Record<string, unknown> }>> {
  await analytics.trackAppVersionChange(); // a no-op once recorded; resolves after earlier writes
  const raw = files.get('/data/analytics-queue.ndjson') ?? '';
  return raw.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

beforeEach(() => files.clear());

it('records a fresh install silently and reports the next version as an update', async () => {
  version.current = '0.15.0';
  let analytics = await freshModule();
  await analytics.trackAppVersionChange();
  expect(await queuedEvents(analytics)).toEqual([]);

  version.current = '0.16.0';
  analytics = await freshModule();
  await analytics.trackAppVersionChange();
  const events = await queuedEvents(analytics);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    event: 'app_updated',
    app_version: '0.16.0',
    props: { from_version: '0.15.0', to_version: '0.16.0' },
  });
});

it("reports a pre-tracking install's first launch as an update from 'unknown'", async () => {
  files.set('/data/telemetry.json', JSON.stringify({ appInstalledReported: true }));
  version.current = '0.16.0';
  const analytics = await freshModule();
  await analytics.trackAppVersionChange();
  const events = await queuedEvents(analytics);
  expect(events.map((e) => e.props)).toEqual([{ from_version: 'unknown', to_version: '0.16.0' }]);
});

it('scrubs account names out of queued props', async () => {
  const analytics = await freshModule();
  analytics.track('main_process_error', { message: "failed at '/home/zac/.config/Talysman/x'" });
  const events = await queuedEvents(analytics);
  expect(events.at(-1)!.props.message).toBe("failed at '~/.config/Talysman/x'");
});
