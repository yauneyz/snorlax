import { describe, expect, it } from "vitest";
import {
  ANALYTICS_EVENT_NAMES,
  MAX_PROPS_KEYS,
  analyticsEventName,
  isPosthogFanoutEvent,
  parseEventProps,
} from "@/lib/analytics/events";

describe("the event allowlist", () => {
  it("rejects an unknown event name", () => {
    // §14: the main defence against a junk-filled fact table, since the ingest endpoint is
    // public and unauthenticated. It doubles as a typo catcher during development.
    expect(analyticsEventName.safeParse("page_view").success).toBe(false);
    expect(analyticsEventName.safeParse("account_created").success).toBe(true);
  });

  it("has no duplicate names", () => {
    expect(new Set(ANALYTICS_EVENT_NAMES).size).toBe(ANALYTICS_EVENT_NAMES.length);
  });

  it("names every event object_verb_past in snake_case", () => {
    for (const name of ANALYTICS_EVENT_NAMES) {
      expect(name, `${name} should be snake_case`).toMatch(/^[a-z]+(_[a-z]+)+$/);
    }
  });
});

describe("parseEventProps", () => {
  it("requires a slug-shaped slug on blog_cta_clicked", () => {
    expect(parseEventProps("blog_cta_clicked", { slug: "attention-armor" }).ok).toBe(true);
    expect(parseEventProps("blog_cta_clicked", {}).ok).toBe(false);
    expect(parseEventProps("blog_cta_clicked", { slug: "../x" }).ok).toBe(false);
  });

  it("accepts a valid payload for a declared event", () => {
    const result = parseEventProps("download_clicked", { platform: "linux" });
    expect(result.ok).toBe(true);
  });

  it("rejects an invalid enum value", () => {
    const result = parseEventProps("download_clicked", { platform: "solaris" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("props.platform");
  });

  it("rejects a non-integer session_index", () => {
    // This is the other half of the regex guard in the analytics_funnel view: a string here
    // would make the whole view raise on every query once it reached the table.
    const bad = parseEventProps("focus_session_completed", {
      duration_s: 60,
      source: "user",
      ended_by: "completed",
      session_index: "two",
    });
    expect(bad.ok).toBe(false);
  });

  it("caps the number of props keys", () => {
    const tooMany = Object.fromEntries(
      Array.from({ length: MAX_PROPS_KEYS + 1 }, (_, i) => [`k${i}`, i]),
    );
    const result = parseEventProps("signed_in", tooMany);
    expect(result.ok).toBe(false);
  });

  it("allows undeclared events through with arbitrary props", () => {
    const result = parseEventProps("subscription_started", { plan: "yearly" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.props).toEqual({ plan: "yearly" });
  });

  it("preserves extra keys alongside declared ones", () => {
    const result = parseEventProps("download_clicked", { platform: "win", referrer: "x" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.props.referrer).toBe("x");
  });

  it("treats missing props as an empty object", () => {
    expect(parseEventProps("signed_in", undefined).ok).toBe(true);
  });
});

describe("isPosthogFanoutEvent", () => {
  it("sends web events to PostHog but keeps desktop and server events in Supabase only", () => {
    // §3: rollups are not events and per-event pricing punishes usage data, so tier 2 and
    // desktop signals stay in the system of record.
    expect(isPosthogFanoutEvent("web", "pricing_page_viewed")).toBe(true);
    // posthog-js captures $pageview in the browser; the server copy was a duplicate.
    expect(isPosthogFanoutEvent("web", "page_viewed")).toBe(false);
    expect(isPosthogFanoutEvent("desktop", "app_installed")).toBe(false);
    expect(isPosthogFanoutEvent("server", "trial_started")).toBe(false);
  });

  it("fans out download_clicked even though it's recorded with source \"server\"", () => {
    // The download redirect route (api/desktop/download/route.ts) has no client component to
    // fire it from, so it's recorded server-side — but it's still a marketing/web milestone.
    expect(isPosthogFanoutEvent("server", "download_clicked")).toBe(true);
  });
});
