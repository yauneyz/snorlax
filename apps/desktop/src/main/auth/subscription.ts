/**
 * Entitlement check (architecture §10). The web backend owns billing; the desktop just
 * pings `GET {API_BASE_URL}/api/desktop/entitlement` with the Supabase access token and
 * gates UI on the result.
 *
 * Offline policy: while a session exists we keep the last server-verified entitlement for
 * up to 30 days. This lets a paying user retain premium features during extended offline use,
 * while still requiring the app to reconnect periodically to verify billing state.
 *
 * Development builds can still override the plan from Settings (dev-override) so gated UI
 * can be exercised without a real subscription.
 */

import { app } from 'electron';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir, hostname } from 'node:os';
import {
  DEVICE_HEADERS,
  type Entitlement,
  type SubscriptionPlan,
  entitlementForPlan,
  entitlementSchema,
} from '@talysman/product';
import { config } from '../config.js';
import { loadDeviceIdentity } from '../deviceIdentity.js';
import { logger } from '../logging.js';
import {
  LOCAL_ENTITLEMENT_FILE,
  verifyLocalEntitlementLicense,
} from './localEntitlement.js';
import { entitlementForOfflineUse } from './offlineEntitlement.js';
import { getAccessToken } from './supabase.js';
import { isMissingFileError, isNetworkError } from '../errorUtils.js';

const DEFAULT_DEV_PLAN: SubscriptionPlan = 'pro';
const DEV_ENTITLEMENT_FILE = 'dev-entitlement.json';
const ENTITLEMENT_CACHE_FILE = 'entitlement-cache.json';
/**
 * Entitlement changes rarely, and every path that grants or removes access invalidates this
 * explicitly: sign-in/out, the billing-success deep link, comp redemption, cancel/resume, the
 * "check again" button, and the post-checkout upgrade watch below. So a day is safe, and it keeps
 * a long-running app at about one /api/desktop/entitlement call per day.
 */
const MEMORY_CACHE_MS = 24 * 60 * 60_000;
/** After a checkout opens, poll briefly so access lands without waiting for the cache, even when
 * the Stripe webhook trails the success deep link or the deep link never fires. */
const UPGRADE_WATCH_INTERVAL_MS = 10_000;
const UPGRADE_WATCH_DURATION_MS = 15 * 60_000;

const SIGNED_OUT: Entitlement = entitlementForPlan('free', 'server');

let cachedDevEntitlement: Entitlement | undefined;
let cachedEntitlement: { value: Entitlement; at: number } | undefined;
let entitlementRequest: Promise<Entitlement> | undefined;
// A local release starts with its signed license enabled on every app launch. Keeping this
// override in memory makes the Free-plan test mode deliberately temporary.
let localEntitlementEnabled = true;

function isSubscriptionPlan(value: unknown): value is SubscriptionPlan {
  return value === 'free' || value === 'pro';
}

async function userDataFile(name: string): Promise<string> {
  const dir = app.getPath('userData');
  await mkdir(dir, { recursive: true });
  return join(dir, name);
}

function xdgConfigFile(name: string): string {
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'talysman', name);
}

// --- dev override (non-production only) ---------------------------------------------------

async function loadDevEntitlement(): Promise<Entitlement> {
  if (cachedDevEntitlement) return cachedDevEntitlement;
  try {
    const raw = await readFile(await userDataFile(DEV_ENTITLEMENT_FILE), 'utf8');
    const parsed = JSON.parse(raw) as { plan?: unknown };
    cachedDevEntitlement = isSubscriptionPlan(parsed.plan)
      ? entitlementForPlan(parsed.plan, 'dev-override')
      : entitlementForPlan(DEFAULT_DEV_PLAN, 'dev-override');
  } catch (error) {
    if (!isMissingFileError(error)) logger.error('[entitlement] dev override unreadable; using default plan', error);
    cachedDevEntitlement = entitlementForPlan(DEFAULT_DEV_PLAN, 'dev-override');
  }
  return cachedDevEntitlement;
}

export async function setDevEntitlementPlan(plan: SubscriptionPlan): Promise<Entitlement> {
  invalidateEntitlementCache();
  cachedDevEntitlement = entitlementForPlan(plan, 'dev-override');
  await writeFile(
    await userDataFile(DEV_ENTITLEMENT_FILE),
    `${JSON.stringify({ plan }, null, 2)}\n`,
    'utf8',
  );
  return cachedDevEntitlement;
}

// --- server entitlement cache (offline grace) --------------------------------------------

async function readCache(): Promise<Entitlement | undefined> {
  try {
    const raw = await readFile(await userDataFile(ENTITLEMENT_CACHE_FILE), 'utf8');
    return entitlementSchema.parse(JSON.parse(raw));
  } catch (error) {
    if (!isMissingFileError(error)) logger.error('[entitlement] cached entitlement unreadable', error);
    return undefined;
  }
}

async function writeCache(entitlement: Entitlement): Promise<void> {
  try {
    await writeFile(
      await userDataFile(ENTITLEMENT_CACHE_FILE),
      `${JSON.stringify(entitlement, null, 2)}\n`,
      'utf8',
    );
  } catch (e) {
    logger.error('[entitlement] failed to persist cache', e);
  }
}

/**
 * Identifies this computer to the server, which counts it against the Pro device limit
 * (PRO_DEVICE_LIMIT). The name is what the account page lists it as.
 */
async function deviceHeaders(): Promise<Record<string, string>> {
  const { identity } = await loadDeviceIdentity();
  return {
    [DEVICE_HEADERS.id]: identity.deviceId,
    [DEVICE_HEADERS.name]: hostname(),
    [DEVICE_HEADERS.platform]: process.platform,
  };
}

async function fetchServerEntitlement(token: string): Promise<Entitlement | undefined> {
  const url = `${config.apiBaseUrl}/api/desktop/entitlement`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, ...(await deviceHeaders()) },
  });
  if (res.status === 401) return undefined; // signed out / invalid token
  if (!res.ok) throw new Error(`Entitlement request failed: ${res.status}`);
  return entitlementSchema.parse(await res.json());
}

// --- signed local entitlement (release-local / offline) ----------------------------------

async function localEntitlementFiles(): Promise<string[]> {
  const files = [await userDataFile(LOCAL_ENTITLEMENT_FILE), xdgConfigFile(LOCAL_ENTITLEMENT_FILE)];
  return [...new Set(files)];
}

async function loadLocalEntitlement(): Promise<Entitlement | undefined> {
  if (!config.localEntitlementPublicKey || !localEntitlementEnabled) return undefined;

  for (const file of await localEntitlementFiles()) {
    let raw: string;
    try {
      raw = await readFile(file, 'utf8');
    } catch (error) {
      if (!isMissingFileError(error)) logger.error(`[entitlement] cannot read local entitlement ${file}`, error);
      continue;
    }

    const result = verifyLocalEntitlementLicense(raw, {
      publicKey: config.localEntitlementPublicKey,
    });
    if (result.ok) return result.entitlement;

    logger.error(`[entitlement] ignoring invalid local entitlement ${file}: ${result.reason}`);
  }

  return undefined;
}

// --- public API ---------------------------------------------------------------------------

export function isLocalEntitlementEnabled(): boolean {
  return localEntitlementEnabled;
}

export function setLocalEntitlementEnabled(enabled: boolean): void {
  localEntitlementEnabled = enabled;
  invalidateEntitlementCache();
}

export function invalidateEntitlementCache(): void {
  cachedEntitlement = undefined;
}

let upgradeWatch: { timer: ReturnType<typeof setInterval>; until: number } | undefined;

/**
 * Re-check entitlement every few seconds for a while, calling `onUpgraded` once the account
 * shows Pro. Started when a checkout opens and again on the billing-success deep link; a second
 * call while one is running just extends it.
 */
export function watchForUpgrade(onUpgraded: () => Promise<void> | void): void {
  const until = Date.now() + UPGRADE_WATCH_DURATION_MS;
  if (upgradeWatch) {
    upgradeWatch.until = until;
    return;
  }
  let checking = false;
  const tick = async () => {
    if (checking || !upgradeWatch) return;
    checking = true;
    try {
      invalidateEntitlementCache();
      const entitlement = await getEntitlement().catch((error: unknown) => {
        logger.error('[entitlement] purchase watch could not refresh entitlement', error);
        return undefined;
      });
      const upgraded = entitlement?.plan === 'pro';
      if (upgraded || Date.now() > upgradeWatch.until) {
        clearInterval(upgradeWatch.timer);
        upgradeWatch = undefined;
        if (upgraded) await onUpgraded();
      }
    } finally {
      checking = false;
    }
  };
  upgradeWatch = { until, timer: setInterval(() => void tick(), UPGRADE_WATCH_INTERVAL_MS) };
}

async function loadEntitlement(): Promise<Entitlement> {
  // Dev override short-circuits the network in non-production builds.
  if (config.appEnv !== 'production') return loadDevEntitlement();

  const localEntitlement = await loadLocalEntitlement();
  if (localEntitlement) return localEntitlement;

  const token = await getAccessToken();
  if (!token) return SIGNED_OUT;

  try {
    const entitlement = await fetchServerEntitlement(token);
    if (!entitlement) return SIGNED_OUT;
    await writeCache(entitlement);
    return entitlement;
  } catch (e) {
    // Offline is expected; the server failing or answering garbage is not.
    if (!isNetworkError(e)) logger.error('[entitlement] server entitlement request failed', e);
    const cached = await readCache();
    const offlineEntitlement = cached ? entitlementForOfflineUse(cached) : undefined;
    if (offlineEntitlement) {
      logger.warn('[entitlement] offline — serving cached entitlement', (e as Error).message);
      return offlineEntitlement;
    }
    if (cached) {
      logger.warn(
        '[entitlement] offline cache needs verification — defaulting to free',
        (e as Error).message,
      );
      return SIGNED_OUT;
    }
    logger.warn('[entitlement] offline with no cache — defaulting to free', (e as Error).message);
    return SIGNED_OUT;
  }
}

export async function getEntitlement(): Promise<Entitlement> {
  if (cachedEntitlement && Date.now() - cachedEntitlement.at < MEMORY_CACHE_MS) {
    return cachedEntitlement.value;
  }
  if (entitlementRequest) return entitlementRequest;

  entitlementRequest = loadEntitlement()
    .then((value) => {
      cachedEntitlement = { value, at: Date.now() };
      return value;
    })
    .finally(() => {
      entitlementRequest = undefined;
    });
  return entitlementRequest;
}
