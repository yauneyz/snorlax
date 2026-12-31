/**
 * Desktop-side analytics (architecture §7-8/Phases 6-7): device identity and best-effort
 * delivery of milestone + usage events (always on) to the web ingest API
 * (`apps/web/src/server/analytics`). Mirrors `onboarding.ts`'s persistence idiom throughout —
 * `app.getPath('userData')`, `mode: 0o600`, an in-memory cache, and a try/catch that degrades
 * to a safe default and never throws. Losing any file here is safe: it only means missing
 * analytics data, never broken enforcement.
 *
 * Two usage sources coexist: Phase 6's *observed* accumulator (app opens + paired
 * focusChanged timestamps, always running) and Phase 7's *exact* rollup via the service's
 * `drainUsage` RPC (rollupUsage from @talysman/core). `flushUsage()` prefers the exact source
 * once a session confirms the connected service supports it, and falls back to observed
 * counts against an old service that answers BAD_REQUEST — cached per session, never
 * re-probed every cycle.
 */

import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { app } from 'electron';
import { rollupUsage } from '@talysman/core';
import type { UsageTransition } from '@talysman/shared';
import { config } from './config.js';
import { logger } from './logging.js';
import { loadDeviceIdentity, pathFor } from './deviceIdentity.js';
import { getAccessToken } from './auth/supabase.js';
import { isServiceError, type ServiceConnection } from './service/connection.js';
import { isMissingFileError, scrubProps } from './errorUtils.js';

const TELEMETRY_FILE = 'telemetry.json';
const QUEUE_FILE = 'analytics-queue.ndjson';
const USAGE_FILE = 'usage-daily.json';

export const MAX_QUEUE_EVENTS = 5000;
export const MAX_QUEUE_BYTES = 2 * 1024 * 1024;

const FLUSH_INTERVAL_MS = 15 * 60_000;
/** Usage rows are per-day rollups the server merges with greatest(), so hourly loses nothing and
 * cuts the steady per-install request rate 4x. Startup and quit still flush immediately. */
const USAGE_FLUSH_INTERVAL_MS = 60 * 60_000;
const FLUSH_BATCH_LIMIT = 100;
const FLUSH_TIMEOUT_MS = 5000;
const QUIT_FLUSH_TIMEOUT_MS = 2000;
const FOCUS_SESSION_LIFETIME_CAP = 3;

interface TelemetryState {
  lastExtensionConnectedDate?: string;
  /** Set only once the server has *accepted* app_installed — see trackAppInstalledOnce. */
  appInstalledReported?: boolean;
  // Old clients advanced focusSessionsTracked even on 400. Only count acknowledged slots.
  acceptedFocusSlots?: number[];
  drainUsageSupported?: boolean;
  lastUsageSeq?: number;
  /** UTC date (`YYYY-MM-DD`) of the last accepted DAU-UI ping — at most one per day. */
  lastUiPingDate?: string;
  /** The app version that last ran on this device; a different value at launch = an update. */
  lastAppVersion?: string;
}

interface UsageDay {
  sessions_completed?: number;
  sessions_aborted?: number;
  app_opens: number;
  focus_seconds: number;
}

/**
 * Event names this client emits. Kept in sync by hand with the server's zod allowlist at
 * apps/web/src/lib/analytics/events.ts — desktop has no visibility into the web app's source.
 */
export type DesktopAnalyticsEvent =
  | 'service_install_cancelled'
  | 'bootstrap_succeeded'
  | 'notification_fallback'
  | 'notification_fallback_result'
  | 'service_unavailable'
  | 'account_created'
  | 'app_installed'
  | 'service_install_started'
  | 'service_installed'
  | 'service_install_failed'
  | 'onboarding_completed'
  | 'usb_key_paired'
  | 'usb_pair_failed'
  | 'schedule_created'
  | 'schedule_edited'
  | 'plan_selected'
  | 'extension_connected'
  | 'focus_session_completed'
  | 'bootstrap_failed'
  | 'window_load_failed'
  | 'window_recovered'
  | 'main_process_error'
  | 'renderer_error'
  | 'service_disconnected'
  | 'service_reconnected'
  | 'ipc_handler_error'
  | 'app_updated'
  | 'update_downloaded'
  | 'update_prompt_answered'
  | 'update_failed';

let telemetryCache: TelemetryState | undefined;
let queueCache: string[] | undefined;
let usageCache: Record<string, UsageDay> | undefined;

/** Serializes reads/writes against the on-disk files above so concurrent track() calls don't race. */
let writeChain: Promise<unknown> = Promise.resolve();
function chain<T>(fn: () => Promise<T>): Promise<T> {
  const result = writeChain.then(fn, fn);
  writeChain = result.catch(() => undefined);
  return result;
}

/**
 * The ingest API's platform enum is `win | mac | linux` (apps/web/src/lib/analytics/events.ts),
 * not Node's `process.platform`. Sending `win32`/`darwin` fails zod validation, and the server
 * answers 400 — which `postTrackEvent` treats as permanent and drops. Map here, once.
 */
export function analyticsPlatform(): 'win' | 'mac' | 'linux' {
  if (process.platform === 'win32') return 'win';
  if (process.platform === 'darwin') return 'mac';
  return 'linux';
}

function localDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// ---------------------------------------------------------------------------
// telemetry state (always on — counts/durations only, never domains, app names, or content)
// ---------------------------------------------------------------------------

async function loadTelemetry(): Promise<TelemetryState> {
  if (telemetryCache) return telemetryCache;
  try {
    const parsed = JSON.parse(await readFile(await pathFor(TELEMETRY_FILE), 'utf8')) as Partial<TelemetryState>;
    telemetryCache = {
      lastExtensionConnectedDate: parsed.lastExtensionConnectedDate,
      appInstalledReported: parsed.appInstalledReported ?? false,
      acceptedFocusSlots: Array.isArray(parsed.acceptedFocusSlots) ? parsed.acceptedFocusSlots : [],
      lastUsageSeq: parsed.lastUsageSeq ?? 0,
      lastUiPingDate: parsed.lastUiPingDate,
      lastAppVersion: parsed.lastAppVersion,
      // drainUsageSupported is intentionally not restored from disk — cached per session only.
    };
  } catch (error) {
    if (!isMissingFileError(error)) logger.error('[analytics] telemetry state unreadable; resetting it', error);
    telemetryCache = { acceptedFocusSlots: [], lastUsageSeq: 0 };
  }
  return telemetryCache;
}

function logStateWriteFailure(message: string, error: unknown): void {
  // A full disk also prevents persisting the error report itself.
  if ((error as NodeJS.ErrnoException | null)?.code === 'ENOSPC') logger.errorLocal(message, error);
  else logger.error(message, error);
}

async function saveTelemetry(state: TelemetryState): Promise<void> {
  telemetryCache = state;
  try {
    const { drainUsageSupported: _sessionOnly, ...persisted } = state;
    await writeFile(await pathFor(TELEMETRY_FILE), JSON.stringify(persisted), { mode: 0o600 });
  } catch (error) {
    logStateWriteFailure('[analytics] could not persist telemetry state', error);
  }
}

// ---------------------------------------------------------------------------
// offline queue for tier-1 milestone events — pure cap logic, unit-tested directly
// ---------------------------------------------------------------------------

function queueByteLength(lines: string[]): number {
  return lines.reduce((total, line) => total + Buffer.byteLength(line, 'utf8') + 1, 0);
}

/** Append one NDJSON line, dropping the oldest entries past either cap. Pure — no I/O. */
export function appendCapped(lines: string[], newLine: string): string[] {
  let next = lines.length >= MAX_QUEUE_EVENTS ? lines.slice(lines.length - MAX_QUEUE_EVENTS + 1) : lines;
  next = [...next, newLine];
  while (queueByteLength(next) > MAX_QUEUE_BYTES && next.length > 1) {
    next = next.slice(1);
  }
  return next;
}

async function loadQueue(): Promise<string[]> {
  if (queueCache) return queueCache;
  try {
    const raw = await readFile(await pathFor(QUEUE_FILE), 'utf8');
    queueCache = raw.split('\n').filter(Boolean);
  } catch (error) {
    if (!isMissingFileError(error)) logger.error('[analytics] event queue unreadable; starting empty', error);
    queueCache = [];
  }
  return queueCache;
}

async function saveQueue(lines: string[]): Promise<void> {
  queueCache = lines;
  try {
    await writeFile(await pathFor(QUEUE_FILE), lines.length ? lines.join('\n') + '\n' : '', { mode: 0o600 });
  } catch (error) {
    // Remote reporting would enqueue another event and repeat the failing write.
    logger.errorLocal('[analytics] could not persist analytics queue', error);
  }
}

/**
 * Queue a milestone event for delivery. Fire-and-forget from the caller's perspective — never
 * throws.
 */
export function track(
  event: DesktopAnalyticsEvent,
  props?: Record<string, unknown>,
  occurredAt?: string,
): void {
  const at = occurredAt ?? new Date().toISOString();
  if (event === 'service_install_started') lifecycle = typeof props?.phase === 'string' ? props.phase : 'setup';
  if (event === 'service_installed' || event === 'service_install_cancelled') lifecycle = 'startup';
  if (event === 'bootstrap_succeeded') lifecycle = 'running';
  const diagnostics = eventDiagnostics(event);
  void chain(() => enqueue(event, { ...diagnostics, ...props }, at)).catch((error: unknown) => {
    logger.errorLocal(`[analytics] could not queue ${event}`, error);
  });
}

async function enqueue(event: DesktopAnalyticsEvent, props: Record<string, unknown>, occurredAt: string) {
  const { identity } = await loadDeviceIdentity();
  const payload = {
    event,
    source: 'desktop',
    device_id: identity.deviceId,
    occurred_at: occurredAt,
    app_version: app.getVersion(),
    platform: analyticsPlatform(),
    // Error messages and stacks carry file paths with the OS account name in them.
    props: scrubProps(props),
  };
  // Keep diagnostics within the API's 8 KiB envelope even with escaped stacks.
  let line = JSON.stringify(payload);
  if (Buffer.byteLength(line) > 8192) {
    delete payload.props.stack;
    line = JSON.stringify(payload);
  }
  for (const key of ['breadcrumbs', 'message', 'reason']) {
    if (Buffer.byteLength(line) <= 8192) break;
    if (key === 'breadcrumbs') delete payload.props.breadcrumbs;
    else if (typeof payload.props[key] === 'string') payload.props[key] = payload.props[key].slice(0, 800);
    line = JSON.stringify(payload);
  }
  const queue = await loadQueue();
  await saveQueue(appendCapped(queue, line));
}

declare const __BUILD_COMMIT__: string;
const history: string[] = [];
let lifecycle = 'startup';
export function recordLifecycle(state: 'quitting' | 'suspended' | 'running') {
  lifecycle = state;
  history.push(`${Math.floor(process.uptime())}s ${state}`);
  if (history.length > 20) history.shift();
}
const launchId = crypto.randomUUID();
function eventDiagnostics(event: DesktopAnalyticsEvent) {
  const failure = /error|failed|disconnected|cancelled|unavailable|^notification_fallback$/.test(event);
  const props = {
    build_commit: typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'unknown',
    launch_id: launchId,
    ...(failure ? {
      incident_id: event === 'bootstrap_failed' || event === 'service_install_failed' ? launchId : crypto.randomUUID(),
      app_uptime_s: Math.floor(process.uptime()),
      lifecycle_state: lifecycle, os_version: os.release(), arch: process.arch, breadcrumbs: history.slice(),
    } : {}),
  };
  // Names only. Never retain event payloads, URLs, paths or user input.
  history.push(`${Math.floor(process.uptime())}s ${event}`);
  if (history.length > 20) history.shift();
  return props;
}

function focusSlot(line: string): number | undefined {
  try {
    const item = JSON.parse(line);
    if (item.event === 'focus_session_completed') return item.props.session_index;
  } catch { /* Corrupt rows are handled by the normal flush path. */ }
  return undefined;
}

function nextFocusSlot(accepted: number[], queue: string[]) {
  const taken = new Set([...accepted, ...queue.map(focusSlot)]);
  for (let i = 1; i <= FOCUS_SESSION_LIFETIME_CAP; i++) if (!taken.has(i)) return i;
  return undefined;
}

// ---------------------------------------------------------------------------
// flush — one event per request (the ingest route takes no batch form for tier 1)
// ---------------------------------------------------------------------------

async function postTrackEvent(line: string): Promise<'sent' | 'retry' | 'drop'> {
  try {
    const token = await getAccessToken();
    const res = await fetch(`${config.apiBaseUrl}/api/analytics/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: line,
      signal: AbortSignal.timeout(FLUSH_TIMEOUT_MS),
    });
    if (res.ok) return 'sent';
    if (res.status >= 500 || res.status === 429 || res.status === 408) {
      logger.error(`[analytics] ingest API failed (HTTP ${res.status}); will retry`);
      return 'retry';
    }
    // A 4xx means this client and the server's schema disagree — a bug on our side, and the
    // event is gone for good. Say which one and why.
    const reason = (await res.text().catch((e: unknown) => `(body unreadable: ${String(e)})`)).slice(0, 500);
    logger.error(`[analytics] ${eventNameOf(line)} rejected (HTTP ${res.status}), dropping: ${reason}`);
    return 'drop';
  } catch (error) {
    // Offline or the API is unreachable: expected on laptops, retried on the next flush.
    logger.warn('[analytics] flush request failed', error);
    return 'retry';
  }
}

function eventNameOf(line: string): string {
  try {
    return String((JSON.parse(line) as { event?: unknown }).event);
  } catch (error) {
    return `(unparseable queued line: ${error instanceof Error ? error.message : String(error)})`;
  }
}

export async function flushEvents(): Promise<void> {
  await chain(async () => {
    let queue = await loadQueue();
    let processed = 0;
    while (queue.length > 0 && processed < FLUSH_BATCH_LIMIT) {
      const line = queue[0]!;
      const outcome = await postTrackEvent(line);
      if (outcome === 'retry') break;
      if (outcome === 'sent' && line.includes('"app_installed"')) {
        await saveTelemetry({ ...(await loadTelemetry()), appInstalledReported: true });
      }
      const slot = focusSlot(line);
      if (outcome === 'sent' && slot) {
        const state = await loadTelemetry();
        await saveTelemetry({ ...state, acceptedFocusSlots: [...new Set([...(state.acceptedFocusSlots ?? []), slot])] });
      }
      queue = queue.slice(1);
      processed += 1;
    }
    await saveQueue(queue);
  });
}

// ---------------------------------------------------------------------------
// usage — Phase 6 observed accumulator, superseded per-flush by Phase 7's exact drain
// ---------------------------------------------------------------------------

async function loadUsage(): Promise<Record<string, UsageDay>> {
  if (usageCache) return usageCache;
  try {
    usageCache = JSON.parse(await readFile(await pathFor(USAGE_FILE), 'utf8')) as Record<string, UsageDay>;
  } catch (error) {
    if (!isMissingFileError(error)) logger.error('[analytics] usage accumulator unreadable; resetting it', error);
    usageCache = {};
  }
  return usageCache;
}

async function saveUsage(data: Record<string, UsageDay>): Promise<void> {
  usageCache = data;
  try {
    await writeFile(await pathFor(USAGE_FILE), JSON.stringify(data), { mode: 0o600 });
  } catch (error) {
    logStateWriteFailure('[analytics] could not persist usage accumulator', error);
  }
}

// ---------------------------------------------------------------------------
// daily active pings — the source of DAU. One boolean per device per UTC day and kind: `ui` from
// here (this process runs exactly while the UI is open), `protected` from the service, which
// is the only thing running all day (see native/common/src/active_ping.rs).
// ---------------------------------------------------------------------------

async function pingUiActiveOncePerDay(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  if ((await loadTelemetry()).lastUiPingDate === today) return;
  const { identity } = await loadDeviceIdentity();
  try {
    // Optional, as for usage rows: a token lets the server link this device to the account.
    const token = await getAccessToken();
    const res = await fetch(`${config.apiBaseUrl}/api/analytics/active`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ device_id: identity.deviceId, kind: 'ui' }),
      signal: AbortSignal.timeout(FLUSH_TIMEOUT_MS),
    });
    if (!res.ok) {
      logger.error(`[analytics] active ping rejected (HTTP ${res.status}); will retry`);
      return;
    }
  } catch (error) {
    logger.warn('[analytics] active ping request failed; will retry', error); // offline
    return;
  }
  await chain(async () => {
    const current = await loadTelemetry();
    await saveTelemetry({ ...current, lastUiPingDate: today });
  });
}

/** Hand the service what it needs for its own daily `protected` ping. Old services lack the
 * RPC and answer BAD_REQUEST; the service persists the identity, so once per launch is plenty. */
async function shareAnalyticsIdentity(service: ServiceConnection): Promise<void> {
  try {
    const { identity } = await loadDeviceIdentity();
    await service.request('setAnalyticsIdentity', {
      deviceId: identity.deviceId,
      apiBaseUrl: config.apiBaseUrl,
    });
  } catch (error) {
    logger.debug('[analytics] service did not accept the analytics identity', error);
  }
}

/** Bump today's observed app-open counter. Superseded by Phase 7 for focus time, not opens. */
export function recordAppOpen(): void {
  void pingUiActiveOncePerDay();
  void chain(async () => {
    const usage = await loadUsage();
    const day = localDateString(new Date());
    const entry = usage[day] ?? { app_opens: 0, focus_seconds: 0 };
    usage[day] = { ...entry, app_opens: entry.app_opens + 1 };
    await saveUsage(usage);
  });
}

function recordObservedFocusSeconds(seconds: number, aborted: boolean): void {
  const counter = aborted ? 'sessions_aborted' : 'sessions_completed';
  void chain(async () => {
    const usage = await loadUsage();
    const day = localDateString(new Date());
    const entry = usage[day] ?? { app_opens: 0, focus_seconds: 0 };
    usage[day] = {
      ...entry,
      [counter]: (entry[counter] ?? 0) + 1,
      focus_seconds: Math.min(86400, entry.focus_seconds + Math.max(0, Math.round(seconds))),
    };
    await saveUsage(usage);
  });
}

async function flushUsageObserved(deviceId: string): Promise<void> {
  const usage = await loadUsage();
  const days = Object.keys(usage);
  if (days.length === 0) return;

  const today = localDateString(new Date());
  const tzOffsetMinutes = -new Date().getTimezoneOffset();
  const rows = days.map((local_date) => ({
    local_date,
    tz_offset_minutes: tzOffsetMinutes,
    platform: analyticsPlatform(),
    app_opens: usage[local_date]!.app_opens,
    sessions_aborted: usage[local_date]!.sessions_aborted,
    sessions_completed: usage[local_date]!.sessions_completed,
    focus_seconds: usage[local_date]!.focus_seconds,
  }));

  const sent = await postUsageRows(deviceId, rows);
  if (!sent) return;
  // Days other than today are closed out; today keeps accumulating toward the next flush.
  const remaining = today in usage ? { [today]: usage[today]! } : {};
  await saveUsage(remaining);
}

async function flushUsageExact(service: ServiceConnection, deviceId: string): Promise<void> {
  const telemetry = await loadTelemetry();
  if (!service.connected) return;
  const afterSeq = telemetry.lastUsageSeq ?? 0;

  let transitions: UsageTransition[];
  let latestSeq: number;
  try {
    const result = await service.request('drainUsage', { afterSeq });
    transitions = result.transitions;
    latestSeq = result.latestSeq;
  } catch (error) {
    if (isServiceError(error) && error.code === 'BAD_REQUEST') {
      await chain(async () => saveTelemetry({ ...(await loadTelemetry()), drainUsageSupported: false }));
      return flushUsageObserved(deviceId);
    }
    if (isServiceError(error) && error.code === 'DISCONNECTED') return;
    logger.error('[analytics] drainUsage failed; will retry next cycle', error);
    return;
  }
  await chain(async () => saveTelemetry({ ...(await loadTelemetry()), drainUsageSupported: true }));

  if (transitions.length === 0 && latestSeq === afterSeq) return;

  const tzOffsetMinutes = -new Date().getTimezoneOffset();
  const today = localDateString(new Date());
  // The service's transition log has no notion of the UI being opened, so app_opens (and with
  // it the dashboard's UI-DAU) can only come from the observed accumulator. Fold it into the
  // exact rows rather than letting it rot in usage-daily.json.
  const observed = await loadUsage();
  const rows = rollupUsage(
    transitions,
    observed[today]?.app_opens ?? 0,
    tzOffsetMinutes,
    new Date(),
    analyticsPlatform(),
    app.getVersion(),
  ).map((row) => ({
    ...row,
    sessions_aborted: observed[row.local_date]?.sessions_aborted,
    sessions_completed: observed[row.local_date]?.sessions_completed,
    app_opens: row.app_opens || (observed[row.local_date]?.app_opens ?? 0),
  }));
  // Days the UI was opened but focus never toggled produce no transition rows at all.
  for (const [local_date, entry] of Object.entries(observed)) {
    if ((!entry.app_opens && !entry.sessions_completed && !entry.sessions_aborted) || rows.some((row) => row.local_date === local_date)) continue;
    rows.push({
      local_date,
      tz_offset_minutes: tzOffsetMinutes,
      platform: analyticsPlatform(),
      app_version: app.getVersion(),
      focus_seconds: 0,
      key_present_seconds: 0,
      sessions_aborted: entry.sessions_aborted,
      sessions_completed: entry.sessions_completed,
      app_opens: entry.app_opens,
    });
  }
  const sent = await postUsageRows(deviceId, rows);
  if (!sent) return;
  // Reported days are closed out; today keeps accumulating toward the next flush.
  await saveUsage(today in observed ? { [today]: { ...observed[today]!, app_opens: 0 } } : {});
  await chain(async () => {
    const current = await loadTelemetry();
    await saveTelemetry({ ...current, lastUsageSeq: latestSeq });
  });
}

// Match parseUsageBody's UTC midnight comparison and request limit. An empty
// batch is success so expired days cannot pin the service cursor indefinitely.
export function usageBatches<T extends { local_date: string }>(rows: readonly T[], now: number): T[][] {
  const valid = rows.filter(({ local_date }) => {
    const midnight = Date.parse(`${local_date}T00:00:00.000Z`);
    return Math.abs(midnight - now) <= 40 * 86_400_000;
  });
  const batches: T[][] = [];
  for (let i = 0; i < valid.length; i += 40) batches.push(valid.slice(i, i + 40));
  return batches;
}

async function postUsageRows(deviceId: string, rows: readonly { local_date: string }[]): Promise<boolean> {
  for (const batch of usageBatches(rows, Date.now())) {
    if (!(await postUsageBatch(deviceId, batch))) return false;
  }
  return true;
}

async function postUsageBatch(deviceId: string, rows: readonly unknown[]): Promise<boolean> {
  try {
    // The bearer token is what links this device to an account: /api/analytics/usage
    // derives user_id from it and never trusts one in the body. Without it every tier-2 row
    // lands with user_id null, and the desktop<->account edge in analytics_identities is
    // only ever created by whatever tier-1 event happens to flush while signed in.
    const token = await getAccessToken();
    const res = await fetch(`${config.apiBaseUrl}/api/analytics/usage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ device_id: deviceId, rows }),
      signal: AbortSignal.timeout(FLUSH_TIMEOUT_MS),
    });
    if (!res.ok) {
      const reason = (await res.text().catch((e: unknown) => `(body unreadable: ${String(e)})`)).slice(0, 500);
      logger.error(`[analytics] usage rows rejected (HTTP ${res.status}): ${reason}`);
    }
    return res.ok;
  } catch (error) {
    logger.warn('[analytics] usage flush request failed; will retry', error); // offline
    return false;
  }
}

async function flushUsage(service: ServiceConnection | undefined): Promise<void> {
  const { identity } = await loadDeviceIdentity();
  const telemetry = await loadTelemetry();

  if (service && telemetry.drainUsageSupported !== false) {
    await flushUsageExact(service, identity.deviceId);
  } else {
    await flushUsageObserved(identity.deviceId);
  }
}

let lastUsageFlushAt = 0;

export async function flushNow(
  service?: ServiceConnection,
  { usage = true }: { usage?: boolean } = {},
): Promise<void> {
  // Also here, not only on window open: a window left open across UTC midnight is a new day.
  void pingUiActiveOncePerDay();
  // An empty queue sends nothing, so polling events every tick is free.
  await flushEvents();
  if (!usage) return;
  lastUsageFlushAt = Date.now();
  await flushUsage(service);
}

// ---------------------------------------------------------------------------
// milestone subscriptions + lifecycle
// ---------------------------------------------------------------------------

let flushTimer: ReturnType<typeof setInterval> | undefined;
let boundService: ServiceConnection | undefined;

/** Called once from bootstrap(), after connectService(). Starts the flush loop and subscribes
 * to the service events that drive extension_connected / focus_session_completed / app_opens. */
export function initAnalytics(service: ServiceConnection): void {
  boundService = service;
  void shareAnalyticsIdentity(service);
  void flushNow(service);
  flushTimer = setInterval(
    () =>
      void flushNow(boundService, {
        usage: Date.now() - lastUsageFlushAt >= USAGE_FLUSH_INTERVAL_MS - FLUSH_INTERVAL_MS / 2,
      }),
    FLUSH_INTERVAL_MS,
  );

  service.on('extensionHeartbeat', () => {
    void chain(async () => {
      const telemetry = await loadTelemetry();
      const today = localDateString(new Date());
      if (telemetry.lastExtensionConnectedDate === today) return;
      await saveTelemetry({ ...telemetry, lastExtensionConnectedDate: today });
      track('extension_connected');
    });
  });

  let focusStartedAt: number | undefined;
  service.on('focusChanged', ({ active, source, endedBy }) => {
    if (active) {
      focusStartedAt = Date.now();
      return;
    }
    if (focusStartedAt === undefined) return;
    const durationMs = Date.now() - focusStartedAt;
    focusStartedAt = undefined;
    recordObservedFocusSeconds(durationMs / 1000, endedBy === 'key' || endedBy === 'recovery');

    void chain(async () => {
      const telemetry = await loadTelemetry();
      const slot = nextFocusSlot(telemetry.acceptedFocusSlots ?? [], await loadQueue());
      if (!slot) return;
      await enqueue('focus_session_completed', {
        ...eventDiagnostics('focus_session_completed'),
        duration_s: Math.min(86400, Math.max(0, Math.round(durationMs / 1000))),
        source, ended_by: endedBy, session_index: slot,
      }, new Date().toISOString());
    }).catch((error) => logger.error('[analytics] focus queue failed', error));
  });
}

export function stopAnalytics(): void {
  if (flushTimer) clearInterval(flushTimer);
  flushTimer = undefined;
}

/**
 * Called first in bootstrap(). Emits `app_installed` until the server has actually accepted it,
 * not just once on first run: a rejected event is dropped by `postTrackEvent`, and gating on the
 * absence of device-id.json meant one bad request lost the install forever (which is exactly what
 * the `win32` platform bug did to every Windows and macOS install). Re-sending is safe — the
 * server derives `app_installed:<device_id>` as an idempotency key and dedupes
 * (ONCE_PER_PERSON_EVENTS in apps/web/src/lib/analytics/events.ts).
 */
export async function trackAppInstalledOnce(): Promise<void> {
  const { identity } = await loadDeviceIdentity();
  const telemetry = await loadTelemetry();
  if (telemetry.appInstalledReported) return;
  // installedAt, not now(): on a device that predates this retry the real install date is the
  // honest timestamp, and the desktop clock skew window is 35 days wide for exactly this reason.
  track(
    'app_installed',
    {
      platform: analyticsPlatform(),
      app_version: app.getVersion(),
      os_version: os.release(),
    },
    identity.installedAt,
  );
}

/**
 * Emits `app_updated` on the first launch of a new version — the denominator for "did this
 * release spook people" (uninstalls and errors per version in the release-health view). A device
 * that predates this tracking has no recorded version, so its first report says from 'unknown'.
 * A brand-new install records its version silently: that's app_installed, not an update.
 */
export async function trackAppVersionChange(): Promise<void> {
  const current = app.getVersion();
  await chain(async () => {
    const telemetry = await loadTelemetry();
    const previous = telemetry.lastAppVersion;
    if (previous === current) return;
    const isFreshInstall = previous === undefined && !telemetry.appInstalledReported;
    await saveTelemetry({ ...telemetry, lastAppVersion: current });
    if (isFreshInstall) return;
    track('app_updated', { from_version: previous ?? 'unknown', to_version: current });
  });
}

const beforeShutdownFlush: Array<() => void> = [];

/** Run `fn` just before the quit flush, so anything it tracks rides along (errorReporting's
 * repeat summary uses this; a hook keeps this module from importing errorReporting). */
export function onBeforeShutdownFlush(fn: () => void): void {
  beforeShutdownFlush.push(fn);
}

/** Best-effort flush on quit, bounded so shutdown is never blocked on the network. */
export async function shutdownFlush(): Promise<void> {
  for (const fn of beforeShutdownFlush) {
    try {
      fn();
    } catch (error) {
      logger.error('[analytics] shutdown hook failed', error);
    }
  }
  await Promise.race([
    flushNow(boundService),
    new Promise((resolve) => setTimeout(resolve, QUIT_FLUSH_TIMEOUT_MS)),
  ]);
}
