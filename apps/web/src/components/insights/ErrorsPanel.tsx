import type { AnalyticsAudience } from "@/server/analytics/audience";
import type { AnalyticsTarget } from "@/server/analytics/db";
import { queryRecentErrors } from "@/server/analytics/queries/errors";
import { PanelShell } from "./PanelShell";
import { Unavailable } from "./Unavailable";

export async function ErrorsPanel({ target, audience }: { target: AnalyticsTarget; audience: AnalyticsAudience }) {
  const result = await queryRecentErrors(target, audience);
  const groups = new Map<string, Extract<typeof result, { ok: true }>["rows"]>();
  if (result.ok)
    for (const row of result.rows) {
      const key = [
        row.severity ?? "error",
        row.issue ?? row.event,
        row.recovery ? "Recovery observed" : "Recovery unknown",
      ].join(" · ");
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
  return (
    <PanelShell
      title="Desktop incidents"
      description="Latest 200 reports grouped by severity, issue and recovery. Expand for device details."
    >
      {!result.ok ? (
        <Unavailable message={result.message} />
      ) : result.rows.length === 0 ? (
        <p className="insights-muted">No errors reported.</p>
      ) : (
        <ul className="insights-failures">
          {[...groups].map(([key, rows]) => (
            <li key={key}>
              <details>
                <summary style={{ cursor: "pointer", overflowWrap: "anywhere" }}>
                  <strong>{key}</strong>
                  <div className="insights-muted">
                    {new Set(rows.map((r) => r.deviceId).filter(Boolean)).size} known devices ·{" "}
                    {new Set(rows.map((r) => [r.deviceId, r.incidentId ?? r.occurredAt].join("/"))).size} incidents
                    · {rows.length} reports
                  </div>
                </summary>
                <ul>
                  {rows.map((row) => (
                    <li key={`${row.deviceId}:${row.event}:${row.occurredAt}`}>
                      <code>{row.platform ?? "?"}</code> {row.event} · {row.appVersion} · {row.occurredAt}
                      {row.recovery && <div>{row.recovery}</div>}
                      {row.diagnostics && (
                        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{row.diagnostics}</pre>
                      )}
                      <div className="insights-muted">
                        {row.account
                          ? `${row.account.name ? `${row.account.name} · ` : ""}${row.account.email}`
                          : "Anonymous (never signed in)"}
                      </div>
                      <pre style={{ whiteSpace: "pre-wrap", margin: "4px 0 0" }}>{row.message}</pre>
                      {row.stack ? (
                        <details>
                          <summary>Stack</summary>
                          <pre style={{ whiteSpace: "pre-wrap" }}>{row.stack}</pre>
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      )}
    </PanelShell>
  );
}
