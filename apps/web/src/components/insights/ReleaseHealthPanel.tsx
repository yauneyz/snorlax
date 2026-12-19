import type { AnalyticsAudience } from "@/server/analytics/audience";
import type { AnalyticsTarget } from "@/server/analytics/db";
import { queryReleaseHealth } from "@/server/analytics/queries/release-health";
import type { ReleaseHealthMetrics } from "@/server/analytics/queries/types";
import { PanelShell } from "./PanelShell";
import { Unavailable } from "./Unavailable";

/** "3 (40%)" — the share is what makes a small release comparable to a big one. */
function withShare(count: number, of: number): string {
  if (count === 0 || of === 0) return String(count);
  return `${count} (${Math.round((count / of) * 100)}%)`;
}

function ReleaseRow({ row }: { row: ReleaseHealthMetrics }) {
  const offered = Math.max(row.downloadedDevices, row.deferringDevices + row.updatedDevices);
  return (
    <tr>
      <td>
        <strong>{row.version}</strong>
        {row.firstSeen ? (
          <div className="insights-muted">{new Date(row.firstSeen).toISOString().slice(0, 10)}</div>
        ) : null}
      </td>
      <td>{row.devices}</td>
      <td>
        {row.updatedDevices} / {row.freshInstalls}
      </td>
      <td>{withShare(row.deferringDevices, offered)}</td>
      <td>{row.updateFailedDevices}</td>
      <td>{withShare(row.uninstalledWithin7dOfUpdate, row.updatedDevices)}</td>
      <td>{row.uninstalls}</td>
      <td>{withShare(row.errorDevices, row.devices)}</td>
      <td>{row.disconnectedDevices}</td>
    </tr>
  );
}

export async function ReleaseHealthPanel({
  target,
  audience,
}: {
  target: AnalyticsTarget;
  audience: AnalyticsAudience;
}) {
  const result = await queryReleaseHealth(target, audience);
  return (
    <PanelShell
      title="Release health"
      description="Per desktop version: who took the update, who put it off or couldn't get it, who left after it, and who hit errors on it."
      className="insights-panel--wide"
    >
      {!result.ok ? (
        <Unavailable message={result.message} />
      ) : result.rows.length === 0 ? (
        <p className="insights-muted">No desktop releases seen yet.</p>
      ) : (
        <>
          <div className="insights-table-wrap">
            <table className="insights-table">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Devices</th>
                  <th>Updated / fresh</th>
                  <th>Said “Later”</th>
                  <th>Couldn’t update</th>
                  <th>Uninstalled ≤7d after updating</th>
                  <th>Uninstalls on it</th>
                  <th>Devices with errors</th>
                  <th>Service drops</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <ReleaseRow key={row.version} row={row} />
                ))}
              </tbody>
            </table>
          </div>
          <p className="insights-footnote">
            “Said Later” and “Couldn’t update” count devices that were offered this version.
            Uninstalls carry a version only from installers built after 0.16; before that, every
            Windows auto-update was also miscounted as an uninstall.
          </p>
        </>
      )}
    </PanelShell>
  );
}
