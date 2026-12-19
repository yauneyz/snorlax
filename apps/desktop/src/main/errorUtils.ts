/**
 * Dependency-free error helpers, split out of errorReporting.ts so analytics.ts can use them
 * without an import cycle (errorReporting -> analytics -> errorReporting).
 */

import os from 'node:os';

export function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value === 'string') return new Error(value);
  try {
    return new Error(JSON.stringify(value));
  } catch {
    return new Error(String(value));
  }
}

/**
 * Strip the OS account name out of anything we send: Windows stack traces and PowerShell command
 * lines carry `C:\Users\<name>\...`, which is how a user's login name ended up in the errors feed.
 */
export function scrubUserPaths(text: string): string {
  let out = text;
  const home = safeHomedir();
  if (home && home.length > 3) {
    out = out.split(home).join('~');
    const forward = home.replace(/\\/g, '/');
    if (forward !== home) out = out.split(forward).join('~');
    const doubled = home.replace(/\\/g, '\\\\');
    if (doubled !== home) out = out.split(doubled).join('~');
  }
  return out
    // Windows account folders can contain spaces ("John Smith"), so only a separator or quote ends one.
    .replace(/[A-Za-z]:(\\+|\/)Users\1[^\\/"']+/gi, '~')
    .replace(/\/Users\/[^/"'\s]+/g, '~')
    .replace(/\/home\/[^/"'\s]+/g, '~');
}

function safeHomedir(): string | undefined {
  try {
    return os.homedir();
  } catch {
    return undefined; // no home directory to scrub; the regexes still cover the common shapes
  }
}

/** Recursively scrub every string inside an analytics props object. */
export function scrubProps<T>(value: T): T {
  if (typeof value === 'string') return scrubUserPaths(value) as T;
  if (Array.isArray(value)) return value.map((v) => scrubProps(v)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubProps(v)])) as T;
  }
  return value;
}

/** First-run style "the file isn't there" — the one case a read failure is expected. */
export function isMissingFileError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}


const NETWORK_ERROR_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/**
 * True when a fetch failed to reach the server at all (offline, DNS, timeout) as opposed to the
 * server answering badly or our own code throwing. The former is a laptop being a laptop; the
 * latter is a bug and gets reported.
 */
export function isNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true;
  const code = (error as NodeJS.ErrnoException).code ?? ((error.cause as NodeJS.ErrnoException | undefined)?.code);
  if (code && NETWORK_ERROR_CODES.has(code)) return true;
  return error instanceof TypeError && /fetch failed|network/i.test(error.message);
}
