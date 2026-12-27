// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  persistEvent: vi.fn(),
  track: vi.fn().mockResolvedValue(undefined),
  reportUsage: vi.fn().mockResolvedValue(undefined),
  reportActiveDay: vi.fn().mockResolvedValue(undefined),
  requireBearerUser: vi.fn(),
}));

vi.mock("@/server/analytics/track", () => ({
  persistEvent: mocks.persistEvent,
  track: mocks.track,
  reportUsage: mocks.reportUsage,
  reportActiveDay: mocks.reportActiveDay,
}));
vi.mock("@/lib/auth/require-bearer-user", () => ({
  UnauthorizedError: class UnauthorizedError extends Error {},
  requireBearerUser: mocks.requireBearerUser,
}));

import { POST as trackPost } from "@/app/api/analytics/track/route";
import { POST as usagePost } from "@/app/api/analytics/usage/route";
import { POST as activePost } from "@/app/api/analytics/active/route";
import {
  attributionFromRequest,
  resetAnalyticsRateLimitsForTests,
  visitorDimensions,
} from "@/server/analytics/ingest";

const anonId = "00000000-0000-4000-8000-000000000001";
const deviceId = "00000000-0000-4000-8000-000000000002";

function request(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetAnalyticsRateLimitsForTests();
});

describe("POST /api/analytics/track", () => {
  it("acknowledges legacy focus sessions only after storage", async () => {
    const body = { event: "focus_session_completed", source: "desktop", device_id: deviceId,
      props: { session_index: 1, duration_s: 60 } };
    mocks.persistEvent.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect((await trackPost(request("/api/analytics/track", body))).status).toBe(503);
    expect((await trackPost(request("/api/analytics/track", body))).status).toBe(202);
  });
  it("rejects unknown event names and excessive props", async () => {
    const unknown = await trackPost(
      request("/api/analytics/track", { event: "made_up", source: "web" }),
    );
    expect(unknown.status).toBe(400);

    const props = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`key_${i}`, i]));
    const excessive = await trackPost(
      request("/api/analytics/track", { event: "signed_in", source: "web", props }),
    );
    expect(excessive.status).toBe(400);
  });

  it("enforces the byte cap", async () => {
    const response = await trackPost(
      request(
        "/api/analytics/track",
        JSON.stringify({
          event: "signed_in",
          source: "web",
          props: { padding: "x".repeat(9_000) },
        }),
      ),
    );
    expect(response.status).toBe(413);
  });

  it("takes anon_id only from the cookie and classifies HeadlessChrome reversibly", async () => {
    const response = await trackPost(
      request(
        "/api/analytics/track?utm_source=reddit",
        { event: "page_viewed", source: "web", props: { path: "/" } },
        { cookie: `tal_aid=${anonId}`, "user-agent": "HeadlessChrome/131" },
      ),
    );
    expect(response.status).toBe(202);
    expect(mocks.track).toHaveBeenCalledWith(
      expect.objectContaining({
        anonId,
        attribution: expect.objectContaining({ utm_source: "reddit" }),
        props: expect.objectContaining({ ua_class: "bot" }),
      }),
    );

    const bodyAnon = await trackPost(
      request("/api/analytics/track", {
        event: "signed_in",
        source: "web",
        anon_id: anonId,
      }),
    );
    expect(bodyAnon.status).toBe(400);
  });

  it("never runs BotID's browser challenge against desktop-sourced events", async () => {
    // The desktop app has no way to produce BotID's client-side proof (that only runs in a
    // real browser via BotIdClient), so checkBotId() must never be consulted for it -- or
    // every desktop event would be permanently mislabeled ua_class: "bot" in production.
    const response = await trackPost(
      request("/api/analytics/track", {
        event: "extension_connected",
        source: "desktop",
        device_id: deviceId,
      }),
    );
    expect(response.status).toBe(202);
    expect(mocks.track).toHaveBeenCalledWith(
      expect.objectContaining({ props: expect.objectContaining({ ua_class: "human" }) }),
    );
  });

  it("adds privacy-safe device and OS dimensions to page views", async () => {
    const response = await trackPost(
      request(
        "/api/analytics/track",
        { event: "page_viewed", source: "web", props: { path: "/" } },
        { "user-agent": "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Mobile" },
      ),
    );
    expect(response.status).toBe(202);
    expect(mocks.track).toHaveBeenCalledWith(
      expect.objectContaining({
        props: expect.objectContaining({ device_type: "Mobile", os: "Android" }),
      }),
    );
  });

  it("passes timestamps to the seam, where source-specific clamping is enforced", async () => {
    const occurredAt = "2020-01-01T00:00:00.000Z";
    const response = await trackPost(
      request("/api/analytics/track", {
        event: "signed_in",
        source: "web",
        occurred_at: occurredAt,
      }),
    );
    expect(response.status).toBe(202);
    expect(mocks.track).toHaveBeenCalledWith(expect.objectContaining({ occurredAt }));
  });
});

describe("POST /api/analytics/usage", () => {
  const today = new Date().toISOString().slice(0, 10);

  it("accepts a bounded partial daily row and stamps the top-level device", async () => {
    const response = await usagePost(
      request("/api/analytics/usage", {
        device_id: deviceId,
        rows: [
          { local_date: today, tz_offset_minutes: -420, platform: "linux", focus_seconds: 86_400 },
        ],
      }),
    );
    expect(response.status).toBe(202);
    expect(mocks.reportUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceId,
        rows: [expect.objectContaining({ device_id: deviceId, focus_seconds: 86_400 })],
      }),
    );
  });

  it("acknowledges expired days from older clients and only stores current rows", async () => {
    const stale = { local_date: "2020-01-01", tz_offset_minutes: 0, platform: "linux" };
    for (const rows of [[stale], [stale, { ...stale, local_date: today }]]) {
      const response = await usagePost(request("/api/analytics/usage", { device_id: deviceId, rows }));
      expect(response.status).toBe(202);
      expect(mocks.reportUsage).toHaveBeenLastCalledWith(expect.objectContaining({
        rows: rows.slice(1).map(row => ({ ...row, device_id: deviceId })),
      }));
    }
  });

  it("rejects counter overflow, too many rows, and dates too far ahead", async () => {
    const overflow = await usagePost(
      request("/api/analytics/usage", {
        device_id: deviceId,
        rows: [{ local_date: today, tz_offset_minutes: 0, platform: "linux", app_opens: 32_768 }],
      }),
    );
    expect(overflow.status).toBe(400);

    const tooMany = await usagePost(
      request("/api/analytics/usage", {
        device_id: deviceId,
        rows: Array.from({ length: 41 }, () => ({
          local_date: today,
          tz_offset_minutes: 0,
          platform: "linux",
        })),
      }),
    );
    expect(tooMany.status).toBe(400);

    const future = await usagePost(
      request("/api/analytics/usage", {
        device_id: deviceId,
        rows: [{ local_date: "2099-01-01", tz_offset_minutes: 0, platform: "linux" }],
      }),
    );
    expect(future.status).toBe(400);
  });
});

describe("POST /api/analytics/active", () => {
  it("accepts an anonymous protected ping from the service", async () => {
    const response = await activePost(
      request("/api/analytics/active", { device_id: deviceId, kind: "protected" }),
    );
    expect(response.status).toBe(202);
    expect(mocks.requireBearerUser).not.toHaveBeenCalled();
    expect(mocks.reportActiveDay).toHaveBeenCalledWith({
      deviceId,
      userId: null,
      kind: "protected",
    });
  });

  it("links a ui ping to the bearer's account", async () => {
    mocks.requireBearerUser.mockResolvedValueOnce({ id: "user-1" });
    const response = await activePost(
      request(
        "/api/analytics/active",
        { device_id: deviceId, kind: "ui" },
        { authorization: "Bearer token" },
      ),
    );
    expect(response.status).toBe(202);
    expect(mocks.reportActiveDay).toHaveBeenCalledWith({ deviceId, userId: "user-1", kind: "ui" });
  });

  it("rejects unknown kinds, client-supplied dates, and bad device ids", async () => {
    for (const body of [
      { device_id: deviceId, kind: "opened" },
      { device_id: deviceId, kind: "ui", utc_date: "2020-01-01" },
      { device_id: "nope", kind: "ui" },
    ]) {
      const response = await activePost(request("/api/analytics/active", body));
      expect(response.status).toBe(400);
    }
    expect(mocks.reportActiveDay).not.toHaveBeenCalled();
  });
});

describe("attributionFromRequest", () => {
  function attrRequest(headers: Record<string, string>) {
    return new NextRequest("https://talysman.app/api/analytics/track", {
      method: "POST",
      headers,
    });
  }

  it("prefers the client's document.referrer over the beacon's own Referer header", () => {
    const attribution = attributionFromRequest(
      attrRequest({ referer: "https://talysman.app/pricing" }),
      { path: "/", referrer_host: "old.reddit.com" },
    );
    expect(attribution.referrer_host).toBe("old.reddit.com");
  });

  it("drops a self-referral so first-touch stays open for a real channel", () => {
    const attribution = attributionFromRequest(
      attrRequest({ referer: "https://www.talysman.app/download" }),
      { path: "/" },
    );
    expect(attribution.referrer_host).toBeUndefined();
  });

  it("drops a self-referral reported by the client too", () => {
    const attribution = attributionFromRequest(attrRequest({}), {
      path: "/",
      referrer_host: "talysman.app",
    });
    expect(attribution.referrer_host).toBeUndefined();
  });

  it("keeps a cross-site Referer header when the client sent no referrer", () => {
    const attribution = attributionFromRequest(
      attrRequest({ referer: "https://chatgpt.com/c/abc" }),
      { path: "/" },
    );
    expect(attribution.referrer_host).toBe("chatgpt.com");
  });

  it("ignores an unparseable client referrer_host", () => {
    const attribution = attributionFromRequest(
      attrRequest({ referer: "https://chatgpt.com/c/abc" }),
      { path: "/", referrer_host: "not a host" },
    );
    expect(attribution.referrer_host).toBe("chatgpt.com");
  });

  it("recovers paid channel attribution from common click ids", () => {
    const attribution = attributionFromRequest(
      new NextRequest("https://talysman.app/api/analytics/track?gclid=click-id", {
        method: "POST",
      }),
      { path: "/" },
    );
    expect(attribution).toEqual(
      expect.objectContaining({ utm_source: "google", utm_medium: "cpc" }),
    );
  });
});

describe("visitorDimensions", () => {
  it("classifies common desktop, phone, and tablet user agents", () => {
    expect(visitorDimensions("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toEqual({
      device_type: "Desktop",
      os: "Windows",
    });
    expect(visitorDimensions("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toEqual({
      device_type: "Mobile",
      os: "iOS / iPadOS",
    });
    expect(visitorDimensions("Mozilla/5.0 (Linux; Android 15; Pixel Tablet)")).toEqual({
      device_type: "Tablet",
      os: "Android",
    });
  });
});
