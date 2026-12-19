import "server-only";
import { cache } from "react";
import type { AnalyticsReleaseHealthRow } from "@/lib/supabase/types";
import { audienceView, type AnalyticsAudience } from "@/server/analytics/audience";
import type { AnalyticsTarget } from "@/server/analytics/db";
import { fetchProdSummary, pickSection } from "@/server/analytics/summary-client";
import { queryError, withAnalyticsTarget } from "./helpers";
import type { PanelData, ReleaseHealthMetrics } from "./types";

/** How many releases the panel and the summary API carry. */
export const RELEASE_HEALTH_LIMIT = 8;

/** Always queries Supabase directly. What GET /api/analytics/summary itself calls. */
export const queryReleaseHealthFromDb = cache(
  async (target: AnalyticsTarget, audience: AnalyticsAudience = "prod") =>
    withAnalyticsTarget<AnalyticsReleaseHealthRow[]>(target, async (db) => {
      const { data, error } = await db
        .from(audienceView(audience, "analytics_release_health", "analytics_dev_release_health"))
        .select("*")
        .order("first_seen", { ascending: false, nullsFirst: false })
        .limit(RELEASE_HEALTH_LIMIT);
      if (error) throw queryError(error.message);
      return data ?? [];
    }),
);

export function toReleaseHealthMetrics(rows: AnalyticsReleaseHealthRow[]): ReleaseHealthMetrics[] {
  return rows.map((row) => ({
    version: row.version,
    firstSeen: row.first_seen,
    devices: row.devices,
    freshInstalls: row.fresh_installs,
    updatedDevices: row.updated_devices,
    downloadedDevices: row.downloaded_devices,
    promptsAccepted: row.prompts_accepted,
    promptsDeferred: row.prompts_deferred,
    deferringDevices: row.deferring_devices,
    updateFailedDevices: row.update_failed_devices,
    uninstalls: row.uninstalls,
    uninstalledWithin7dOfUpdate: row.uninstalled_within_7d_of_update,
    errorEvents: row.error_events,
    errorDevices: row.error_devices,
    disconnectedDevices: row.disconnected_devices,
  }));
}

/** Marketing metrics use the deployed summary API; the internal audience reads its view directly. */
export const queryReleaseHealth = cache(
  async (
    target: AnalyticsTarget,
    audience: AnalyticsAudience = "prod",
  ): Promise<PanelData<ReleaseHealthMetrics[]>> => {
    if (target === "prod" && audience === "prod") {
      return pickSection(await fetchProdSummary(), (s) => s.releaseHealth);
    }
    const result = await queryReleaseHealthFromDb(target, audience);
    return result.ok ? { ok: true, rows: toReleaseHealthMetrics(result.rows) } : result;
  },
);
