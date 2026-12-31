/**
 * The analytics event taxonomy (analytics-arch.md §5.2).
 *
 * Tier 1 — milestones. Things that happen roughly once per person, ever, and are worth a
 * row each with full attribution. Naming is `snake_case`, `object_verb_past`.
 *
 * This module is deliberately PURE — no `server-only`, no imports from the seam. The zod
 * enum is the ingest allowlist (§14: reject unknown names with a 400, which doubles as a
 * typo catcher), and unit tests plus the bot E2E suite both import it directly.
 */
import { z } from "zod";

export const ANALYTICS_EVENT_NAMES = [
  // --- Marketing / web -----------------------------------------------------
  "page_viewed",
  "pricing_page_viewed",
  "plan_selected",
  "signup_started",
  "account_created",
  "signed_in",
  "download_clicked",
  "blog_cta_clicked",

  // --- Desktop -------------------------------------------------------------
  "app_installed",
  "service_install_cancelled",
  "bootstrap_succeeded",
  "notification_fallback",
  "notification_fallback_result",
  "service_unavailable",

  "service_install_started",
  "service_installed",
  "service_install_failed",
  "onboarding_step_viewed",
  "onboarding_completed",
  "onboarding_skipped",
  "extension_connected",
  "usb_key_paired",
  "usb_pair_failed",
  "schedule_created",
  "schedule_edited",
  "focus_session_completed",
  "app_uninstalled",
  "bootstrap_failed",
  "window_load_failed",
  "window_recovered",
  "main_process_error",
  "renderer_error",
  "service_disconnected",
  "service_reconnected",
  "ipc_handler_error",
  // Release lifecycle: whether people take each update, and what it does to them.
  "app_updated",
  "update_downloaded",
  "update_prompt_answered",
  "update_failed",

  // --- Billing (all server-side; checkout_started fires from the checkout
  // routes, everything else from the Stripe webhook) ------------------------
  "checkout_started",
  "trial_ending_soon",
  "trial_started",
  "subscription_started",
  "lifetime_purchased",
  "subscription_renewed",
  "payment_failed",
  "subscription_canceled",
  "subscription_ended",
  "refund_issued",
  "comp_code_redeemed",

  // --- PMF survey (web account page, Sean-Ellis style) ----------------------
  "pmf_survey_responded",
] as const;

export type AnalyticsEventName = (typeof ANALYTICS_EVENT_NAMES)[number];

export const analyticsEventName = z.enum(ANALYTICS_EVENT_NAMES);

/** Where the event was emitted from. `server` covers webhooks and redirect routes. */
export const analyticsSource = z.enum(["web", "desktop", "server"]);
export type AnalyticsSource = z.infer<typeof analyticsSource>;

export const analyticsPlatform = z.enum(["win", "mac", "linux"]);
export type AnalyticsPlatform = z.infer<typeof analyticsPlatform>;

/**
 * Per-event prop schemas. Absent from this map means "no required props".
 *
 * `session_index` is typed as an int on purpose: `analytics_funnel` casts it in SQL, and a
 * single uncastable value from the public ingest endpoint would make that view raise for
 * every query. The view carries a regex guard too — this is the other half of that belt.
 */
export const ANALYTICS_EVENT_PROPS = {
  page_viewed: z.object({
    path: z.string().max(2048),
    title: z.string().max(512).optional(),
    referrer_host: z.string().max(253).optional(),
  }),
  // Fired once per pricing-page mount (not on every scroll/re-render) — the highest-intent
  // pre-checkout signal, and the first step of the pricing → plan_selected → checkout_started
  // → trial_started/subscription_started funnel.
  pricing_page_viewed: z.object({
    surface: z.enum(["web"]),
  }),
  // Fired when the visitor changes the billing-cycle toggle (monthly/yearly) and again,
  // idempotently duplicative but harmless, right before checkout is kicked off — so the
  // funnel step exists even for a visitor who never touches the toggle and accepts the default.
  plan_selected: z.object({
    price: z.enum(["monthly", "yearly"]),
    surface: z.enum(["web", "desktop"]),
  }),
  signup_started: z.object({
    method: z.enum(["password", "google"]),
    surface: z.enum(["web", "desktop"]),
  }),
  download_clicked: z.object({
    platform: analyticsPlatform,
    /** Linux package format; absent for Windows and macOS. */
    format: z.enum(["deb", "rpm", "pacman"]).optional(),
    app_version: z.string().max(64).optional(),
    /** The search page whose CTA led here (/download?from=<slug>). */
    from: z.string().regex(/^[a-z0-9-]{1,128}$/).optional(),
  }),
  // The universal CTA at the bottom of every blog post. Which post it was clicked on decides
  // a hybrid blog channel (analytics_blog_touch, migration 0021).
  blog_cta_clicked: z.object({
    slug: z.string().regex(/^[a-z0-9-]{1,128}$/),
  }),
  service_install_cancelled: z.object({
    platform: analyticsPlatform, phase: z.enum(["setup", "repair", "upgrade"]), reason: z.literal("user_cancelled"),
  }),
  notification_fallback: z.object({
    incident_id: z.string().uuid(), reason: z.enum(["settings_blocked", "unsupported", "native_failed"]),
  }),
  notification_fallback_result: z.object({
    incident_id: z.string().uuid(), action: z.enum(["open", "dismiss"]),
  }),
  service_unavailable: z.object({ incident_id: z.string().uuid(), message: z.string().max(2000) }),
  service_install_failed: z.object({
    platform: analyticsPlatform,
    // Older Windows clients send the entire PowerShell error (264+ characters).
    reason: z.string().max(2000),
  }),
  usb_pair_failed: z.object({ reason: z.string().max(256) }),
  bootstrap_failed: z.object({
    message: z.string().max(2000),
    stack: z.string().max(4000).optional(),
  }),
  window_recovered: z.object({ incident_id: z.string().uuid(), downtime_ms: z.number().int().min(0) }),
  window_load_failed: z.object({
    message: z.string().max(2000),
    stack: z.string().max(4000).optional(),
  }),
  main_process_error: z.object({
    message: z.string().max(2000),
    stack: z.string().max(4000).optional(),
    fatal: z.boolean().optional(),
    /** Where it happened (`updater`, `service`, `uncaughtException`, ...). Absent before 0.16. */
    context: z.string().max(200).optional(),
  }),
  renderer_error: z.object({
    message: z.string().max(2000),
    stack: z.string().max(4000).optional(),
  }),
  service_disconnected: z.object({ message: z.string().max(2000) }),
  service_reconnected: z.object({ downtime_ms: z.number().int().min(0) }),
  ipc_handler_error: z.object({
    channel: z.string().max(128),
    message: z.string().max(2000),
    stack: z.string().max(4000).optional(),
  }),
  app_updated: z.object({
    /** 'unknown' for installs that predate version tracking. */
    from_version: z.string().max(64),
    to_version: z.string().max(64),
  }),
  update_downloaded: z.object({
    from_version: z.string().max(64),
    to_version: z.string().max(64),
  }),
  update_prompt_answered: z.object({
    from_version: z.string().max(64),
    to_version: z.string().max(64),
    choice: z.enum(["install", "later"]),
  }),
  update_failed: z.object({
    phase: z.enum(["check", "download", "verify", "install"]),
    from_version: z.string().max(64),
    to_version: z.string().max(64).optional(),
    message: z.string().max(2000),
    stack: z.string().max(4000).optional(),
  }),
  onboarding_step_viewed: z.object({ step: z.number().int().min(0).max(64) }),
  focus_session_completed: z.object({
    duration_s: z.number().int().min(0).max(86_400),
    source: z.enum(["user", "schedule", "boot"]).optional(),
    ended_by: z.enum(["completed", "key", "recovery", "shutdown"]).optional(),
    // Capped at the first 3 per device; beyond that, tier 2 rollups carry the signal.
    session_index: z.number().int().min(1).max(3),
  }),
  app_uninstalled: z.object({ days_installed: z.number().int().min(0).optional() }),
  // The three canonical Sean Ellis PMF-survey questions. `disappointment` alone is the PMF
  // number (% "very" is the metric — the classic 40% threshold); the other two are free-text
  // context for reading *why*, so they're capped but optional.
  pmf_survey_responded: z.object({
    disappointment: z.enum(["very", "somewhat", "not"]),
    primary_benefit: z.string().max(500).optional(),
    main_alternative: z.string().max(200).optional(),
  }),
  // Distinguishes "came back and changed an existing schedule" (a stickiness signal) from
  // one-time schedule_created — both fire from the same `setSchedule` IPC method, split by
  // whether the schedule id already existed.
  schedule_edited: z.object({}),
  payment_failed: z.object({ attempt: z.number().int().min(0).optional() }),
} as const satisfies Partial<Record<AnalyticsEventName, z.ZodTypeAny>>;

/** §14 caps `props` so a junk-filled fact table cannot grow through the public endpoint. */
export const MAX_PROPS_KEYS = 30;

export const analyticsProps = z
  .record(z.unknown())
  .refine((v) => Object.keys(v).length <= MAX_PROPS_KEYS, {
    message: `props may not exceed ${MAX_PROPS_KEYS} keys`,
  });

/**
 * Validates props for a given event, when that event declares a schema. Unknown keys are
 * preserved rather than stripped — extra context is harmless and occasionally useful, and
 * the key cap is what actually bounds the column.
 */
export function parseEventProps(
  event: AnalyticsEventName,
  props: Record<string, unknown> | undefined,
): { ok: true; props: Record<string, unknown> } | { ok: false; message: string } {
  const raw = props ?? {};
  const capped = analyticsProps.safeParse(raw);
  if (!capped.success) return { ok: false, message: capped.error.issues[0].message };

  const schema = (ANALYTICS_EVENT_PROPS as Record<string, z.ZodTypeAny | undefined>)[event];
  if (!schema) return { ok: true, props: raw };

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, message: `props.${issue.path.join(".")}: ${issue.message}` };
  }
  // Merge so declared props are validated/coerced while undeclared extras survive.
  return { ok: true, props: { ...raw, ...(parsed.data as Record<string, unknown>) } };
}

/**
 * Events that must never occur more than once per person. `track()` derives an
 * `idempotency_key` for these so the database enforces it, rather than every call site
 * having to. This is what makes it safe for `account_created` to fire from both the signup
 * form (password flow) and the OAuth callback — see the note in §10 of analytics-arch.md,
 * which wrongly assumes the callback sees both.
 */
export const ONCE_PER_PERSON_EVENTS = new Set<AnalyticsEventName>([
  "account_created",
  "app_installed",
  "onboarding_completed",
  "trial_started",
  "subscription_started",
]);

/**
 * Desktop incidents shown in Insights. Push notifications use the subset that needs
 * attention, allowing informational cancellations and short reconnects to stay quiet.
 */
export const USER_FACING_ERROR_EVENTS = new Set<AnalyticsEventName>([
  "bootstrap_failed",
  "notification_fallback",
  "service_unavailable",
  "service_install_cancelled",
  "service_install_failed",
  "window_load_failed",
  "main_process_error",
  "renderer_error",
  "service_disconnected",
  "ipc_handler_error",
  "update_failed",
]);

/**
 * Tier-1 web events also go to PostHog; desktop and billing stay in Supabase only.
 * Per §3: PostHog earns its keep on session replay and ad-hoc funnels for the marketing
 * site. Rollups are not events, and per-event pricing punishes usage data.
 *
 * `download_clicked` is checked by event name rather than source: it's a marketing/web
 * milestone, but it's recorded from a server-side redirect route (no client component fires
 * it), so `source` is "server" even though it belongs in the same funnels as the other
 * marketing events.
 *
 * `page_viewed` is the exception among web events: posthog-js already captures `$pageview` in
 * the browser (providers.tsx), so a server-side copy duplicated it at the cost of an awaited
 * PostHog flush on every page view — the hottest analytics path.
 */
export function isPosthogFanoutEvent(source: AnalyticsSource, event: AnalyticsEventName): boolean {
  if (event === "page_viewed") return false;
  return source === "web" || event === "download_clicked";
}
