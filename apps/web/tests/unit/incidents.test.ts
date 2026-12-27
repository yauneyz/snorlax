import { expect, it } from "vitest";
import { incident } from "@/lib/analytics/incidents";

const drop = {
  event: "service_disconnected",
  device_id: "one",
  occurred_at: "2026-12-20T09:00:00Z",
  props: { incident_id: "abc", lifecycle_state: "upgrade", breadcrumbs: ["2s schedule_created", "private text"] },
};
const reconnect = {
  ...drop,
  event: "service_reconnected",
  occurred_at: "2026-12-20T09:00:04Z",
  props: { incident_id: "abc", downtime_ms: 4000 },
};

it("requires matching incident, device and time for recovery", () => {
  const unrelated = [
    { ...reconnect, device_id: "two" },
    { ...reconnect, props: {} },
    { ...reconnect, occurred_at: "2026-12-20T08:59:59Z" },
  ];
  expect(incident(drop, unrelated, []).recovery).toBeNull();
  const report = incident(drop, [reconnect], []);
  expect(report.severity).toBe("info");
  expect(report.recovery).toContain("service_reconnected");
  expect(report.diagnostics).toContain("schedule_created");
  expect(report.diagnostics).not.toContain("private text");
});

it("links the legacy -128 bootstrap report only to a nearby cancellation", () => {
  const install = { ...drop, event: "service_install_failed", props: { reason: "user_cancelled" } };
  const boot = {
    ...drop,
    event: "bootstrap_failed",
    props: { message: "(-128)" },
    occurred_at: "2026-12-20T09:00:00.013Z",
  };
  expect(incident(boot, [], [install]).incidentId).toBe(incident(install, [], []).incidentId);
  expect(incident(boot, [], [{ ...install, device_id: "two" }]).severity).toBe("error");
});

it.each(["net::ERR_NETWORK_CHANGED", "net::ERR_NAME_NOT_RESOLVED"])("treats %s as transient during checks and downloads only", (message) => {
  const update = { ...drop, event: "update_failed", props: { phase: "check", message } };
  expect(incident(update, [], [])).toMatchObject({ severity: "warning", issue: "Update interrupted by network" });
  expect(incident({ ...update, props: { ...update.props, phase: "download" } }, [], []).severity).toBe("warning");
  expect(incident({ ...update, props: { ...update.props, phase: "verify" } }, [], []).severity).toBe("error");
});
