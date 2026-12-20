/**
 * One place every failure in the main process goes to be seen remotely.
 *
 * The rule this module exists to enforce: nothing that goes wrong on a user's machine is silent.
 * A catch block either handles an *expected* condition (a state file that doesn't exist yet on a
 * first run, a malformed third-party shortcut) or it reports. `logger.error` reports
 * automatically (see the reporter installed below), so most call sites only need to log.
 *
 * Reports land as `main_process_error` with a `context` prop naming where they came from, which
 * the Insights errors feed shows ahead of the message.
 *
 * Repeats: a failure inside a loop (a reconnect, a flush timer) could otherwise queue thousands
 * of identical events. The first MAX_REPORTS_PER_FINGERPRINT occurrences of each distinct
 * failure are sent individually; the rest are *counted*, not dropped, and summarized every five minutes
 * and at quit.
 */

import { onBeforeShutdownFlush, track } from './analytics.js';
import { isMissingFileError, toError } from './errorUtils.js';
import { setErrorReporter } from './logging.js';

export { isMissingFileError, scrubProps, scrubUserPaths, toError } from './errorUtils.js';

export const MAX_REPORTS_PER_FINGERPRINT = 20;

const occurrences = new Map<string, number>();
const suppressed = new Map<string, { context: string; message: string; count: number; first_at: string; last_at: string }>();

/** Ids, counters and hex blobs vary per occurrence; they must not defeat the repeat cap. */
function fingerprint(context: string, message: string): string {
  return `${context}|${message.slice(0, 300).replace(/[0-9a-f]{8,}|\d+/gi, '#')}`;
}

/**
 * Report a failure. Never throws. `context` is a short, stable tag for where it happened
 * (`updater`, `service.client`, the logger's `[tag] message` prefix, ...).
 */
export function reportError(context: string, error: unknown, extra: Record<string, unknown> = {}): void {
  const err = toError(error);
  const message = err.message || context;
  const key = fingerprint(context, message);
  const count = (occurrences.get(key) ?? 0) + 1;
  occurrences.set(key, count);
  if (count > MAX_REPORTS_PER_FINGERPRINT) {
    const now = new Date().toISOString();
    const entry = suppressed.get(key) ?? { context, message, count: 0, first_at: now, last_at: now };
    entry.last_at = now;
    entry.count += 1;
    suppressed.set(key, entry);
    return;
  }
  track('main_process_error', {
    context: context.slice(0, 200),
    message: message.slice(0, 2000),
    stack: err.stack?.slice(0, 4000),
    fatal: false,
    occurrence: count,
    ...extra,
  });
}

/** Send one summary event per failure that went past the repeat cap. Counts cover just the latest interval. */
export function reportSuppressedErrors(): void {
  for (const { context, message, count, first_at, last_at } of suppressed.values()) {
    track('main_process_error', {
      context: 'repeated_error',
      message: `${context.slice(0, 200)}: "${message.slice(0, 1500)}" repeated ${count} more time(s) during this interval`,
      fatal: false,
      repeat_of: context.slice(0, 200),
      suppressed_count: count, first_at, last_at,
    });
  }
  suppressed.clear();
}

/**
 * For state-file reads that fall back to a default: a missing file is normal, anything else
 * (corrupt JSON, permissions, a failed decrypt) is a real problem worth hearing about.
 */
export function reportUnlessMissing(context: string, error: unknown): void {
  if (!isMissingFileError(error)) reportError(context, error);
}

/** `[tag] message` → `tag`; the logger's own convention for naming the subsystem. */
function contextFromLogArgs(args: unknown[]): { context: string; error: unknown } {
  const first = typeof args[0] === 'string' ? args[0] : undefined;
  const tag = first?.match(/^\[([^\]]+)\]/)?.[1];
  const rest = first === undefined ? args : args.slice(1);
  const thrown = rest.find((a) => a instanceof Error);
  if (thrown) {
    return { context: tag ?? first ?? 'logger', error: thrown };
  }
  const detail = rest.map((a) => (typeof a === 'string' ? a : safeStringify(a))).join(' ');
  const text = [first?.replace(/^\[[^\]]+\]\s*/, ''), detail].filter(Boolean).join(' ');
  return { context: tag ?? 'logger', error: new Error(text || 'logger.error called with no message') };
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Route every `logger.error` to `reportError`. Call once, as early as possible in main. */
export function installErrorReporting(): void {
  const timer = setInterval(reportSuppressedErrors, 5 * 60_000);
  timer.unref();
  onBeforeShutdownFlush(() => {
    clearInterval(timer);
    reportSuppressedErrors();
  });
  setErrorReporter((args) => {
    const { context, error } = contextFromLogArgs(args);
    reportError(context, error);
  });
}
