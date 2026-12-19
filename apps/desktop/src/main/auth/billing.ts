/**
 * Billing intents from the desktop. The web backend owns all Stripe logic; here we just call
 * the bearer-authenticated `/api/desktop/*` routes and open the returned Stripe URL in the
 * system browser. The checkout/portal return trips back in via `talysman://billing/*` deep
 * links (see window.ts), which trigger an entitlement refresh.
 */

import { shell } from 'electron';
import { subscriptionDetailSchema, type CheckoutPrice, type SubscriptionDetail } from '@talysman/product';
import { config } from '../config.js';
import { bridgedUrl } from '../analyticsBridge.js';
import { getAccessToken } from './supabase.js';
import { track } from '../analytics.js';
import { logger } from '../logging.js';

interface BillingResult {
  ok: boolean;
  message?: string;
}

type ApiResult =
  | { ok: true; data: unknown }
  | { ok: false; message: string };

async function callDesktopApi(
  path: string,
  method: 'GET' | 'POST',
  body?: unknown,
): Promise<ApiResult> {
  const token = await getAccessToken();
  if (!token) return { ok: false, message: 'Sign in first.' };

  try {
    const res = await fetch(`${config.apiBaseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json().catch((error: unknown) => {
      logger.error(`[billing] ${path} returned a non-JSON body (HTTP ${res.status})`, error);
      return null;
    })) as { error?: string } | null;
    if (!res.ok) {
      return { ok: false, message: data?.error ?? `Request failed: ${res.status}` };
    }
    return { ok: true, data };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

async function postForUrl(path: string, body?: unknown): Promise<BillingResult> {
  const res = await callDesktopApi(path, 'POST', body);
  if (!res.ok) return res;
  const url = (res.data as { url?: string } | null)?.url;
  if (!url) return { ok: false, message: 'Unexpected billing response.' };
  // Via the bridge so the browser's tal_aid cookie and this install's device_id are seen in
  // one request; Stripe URLs never touch our domain otherwise.
  await shell.openExternal(await bridgedUrl(url));
  return { ok: true };
}

/** Open Stripe Checkout for the chosen plan in the system browser. */
export function startCheckout(price: CheckoutPrice): Promise<BillingResult> {
  // Fired here rather than in the renderer: there is no generic renderer→main analytics
  // bridge (only the single-purpose reportRendererError channel), so every desktop milestone
  // is tracked from main, as a side effect of the action it accompanies — same pattern as
  // onboarding_completed in ipc/handlers.ts.
  track('plan_selected', { price, surface: 'desktop' });
  return postForUrl('/api/desktop/checkout', { price });
}

/** Open the Stripe billing portal for an existing subscriber. */
export function openBillingPortal(): Promise<BillingResult> {
  return postForUrl('/api/desktop/portal');
}

/** Same reasoning as the entitlement cache: anything that changes billing invalidates this
 * (via applyPlanLimitsNow), so otherwise a day-old snapshot is fine for display. */
const SUBSCRIPTION_DETAIL_CACHE_MS = 24 * 60 * 60_000;
let cachedDetail: { value: SubscriptionDetail; at: number } | undefined;

export function invalidateSubscriptionDetailCache(): void {
  cachedDetail = undefined;
}

/** Current subscription snapshot for the Account page (display only). */
export async function fetchSubscriptionDetail(): Promise<{
  ok: boolean;
  detail?: SubscriptionDetail;
  message?: string;
}> {
  if (cachedDetail && Date.now() - cachedDetail.at < SUBSCRIPTION_DETAIL_CACHE_MS) {
    return { ok: true, detail: cachedDetail.value };
  }
  const res = await callDesktopApi('/api/desktop/subscription', 'GET');
  if (!res.ok) return res;
  const parsed = subscriptionDetailSchema.safeParse(res.data);
  if (!parsed.success) return { ok: false, message: 'Unexpected subscription response.' };
  cachedDetail = { value: parsed.data, at: Date.now() };
  return { ok: true, detail: parsed.data };
}

/** Schedule cancellation at the end of the current billing period. */
export async function cancelSubscription(): Promise<BillingResult> {
  const res = await callDesktopApi('/api/desktop/subscription/cancel', 'POST');
  return res.ok ? { ok: true } : res;
}

/** Un-schedule a pending cancellation. */
export async function resumeSubscription(): Promise<BillingResult> {
  const res = await callDesktopApi('/api/desktop/subscription/resume', 'POST');
  return res.ok ? { ok: true } : res;
}

/**
 * Redeem a complimentary-access code. The server decides everything (the code is
 * matched by hash and burned in one transaction); we only report the outcome so
 * the caller can refresh the entitlement.
 */
export async function redeemCompCode(
  code: string,
): Promise<BillingResult & { granted?: boolean }> {
  const res = await callDesktopApi('/api/desktop/comp/redeem', 'POST', { code });
  if (!res.ok) return res;
  const data = res.data as { outcome?: string; message?: string } | null;
  const granted = data?.outcome === 'ok' || data?.outcome === 'already_comped';
  return { ok: true, granted, message: data?.message };
}
