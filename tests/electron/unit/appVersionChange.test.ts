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
  expect(events.map((e) => e.props)).toMatchObject([{ from_version: 'unknown', to_version: '0.16.0' }]);
});

it('scrubs account names out of queued props', async () => {
  const analytics = await freshModule();
  analytics.track('main_process_error', { message: "failed at '/home/zac/.config/Talysman/x'" });
  const events = await queuedEvents(analytics);
  expect(events.at(-1)!.props.message).toBe("failed at '~/.config/Talysman/x'");
});

it('reserves queued focus slots, retries transient failures and persists only acknowledged slots', async () => {
  const { parseEventProps } = await import('../../../apps/web/src/lib/analytics/events.js');
  const analytics = await freshModule();
  const legacy = { session_index: 1, duration_s: 45 };
  expect(parseEventProps('focus_session_completed', legacy).ok).toBe(true);
  files.set('/data/telemetry.json', JSON.stringify({ focusSessionsTracked: 3 }));
  const on = vi.fn();
  const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    analytics.initAnalytics({ on, request: async () => ({ transitions: [], latestSeq: 0 }) } as never);
    await queuedEvents(analytics);
    const focus = on.mock.calls.find(([name]) => name === 'focusChanged')![1];
    for (let i = 0; i < 4; i++) {
      focus({ active: true, source: 'schedule' });
      focus({ active: false, source: 'schedule', endedBy: 'key' });
    }
    const events = await queuedEvents(analytics);
    expect(events.map(e => e.props.session_index)).toEqual([1, 2, 3]);
    for (const e of events) {
      expect(e.props).toMatchObject({ source: 'schedule', ended_by: 'key' });
      expect(parseEventProps('focus_session_completed', e.props).ok).toBe(true);
    }
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await analytics.flushEvents();
    expect(await queuedEvents(analytics)).toHaveLength(3);
    await analytics.flushEvents();
    expect(await queuedEvents(analytics)).toHaveLength(0);
    expect(JSON.parse(files.get('/data/telemetry.json')!).acceptedFocusSlots).toEqual([1, 2, 3]);
    expect(Object.values(JSON.parse(files.get('/data/usage-daily.json')!))[0]).toMatchObject({ sessions_aborted: 4 });
  } finally {
    analytics.stopAnalytics();
    vi.unstubAllGlobals();
  }
});

it('keeps only bounded event names and build context in the diagnostic history', async () => {
  const analytics = await freshModule();
  for (let i = 0; i < 30; i++) analytics.track('schedule_edited', { private: 'private schedule' });
  analytics.track('main_process_error', { message: 'example', stack: 'あ'.repeat(4000) });
  const event = (await queuedEvents(analytics)).at(-1)!;
  expect(event.props).toMatchObject({ build_commit: expect.any(String), incident_id: expect.any(String) });
  expect(event.props.breadcrumbs).toHaveLength(20);
  expect(JSON.stringify(event)).not.toContain('private schedule');
  expect(Buffer.byteLength(JSON.stringify(event))).toBeLessThanOrEqual(8192);
});

it('keeps disk-full failures local and persists buffered events when writes resume', async () => {
  const analytics = await freshModule();
  const { writeFile } = await import('node:fs/promises');
  const { logger } = await import('../../../apps/desktop/src/main/logging.js');
  vi.clearAllMocks();
  const full = Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  vi.mocked(writeFile).mockRejectedValueOnce(full).mockRejectedValueOnce(full);
  analytics.track('main_process_error', { message: 'first' });
  await analytics.trackAppVersionChange();
  expect(logger.errorLocal).toHaveBeenCalledTimes(2);
  expect(logger.error).not.toHaveBeenCalled();
  analytics.track('main_process_error', { message: 'second' });
  expect((await queuedEvents(analytics)).map(e => e.props.message)).toEqual(['first', 'second']);
});
