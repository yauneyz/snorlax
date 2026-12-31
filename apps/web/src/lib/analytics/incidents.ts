type Signal = {
  event: string;
  device_id: string | null;
  occurred_at: string;
  props: unknown;
};

export const recoveryEvents = [
  "service_reconnected",
  "window_recovered",
  "service_installed",
  "bootstrap_succeeded",
  "notification_fallback_result",
  "app_updated",
  "focus_session_completed",
];

function fields(row: Signal): Record<string, unknown> {
  return row.props && typeof row.props === "object" ? (row.props as Record<string, unknown>) : {};
}

const allowed = [
  "build_commit",
  "launch_id",
  "incident_id",
  "os_version",
  "arch",
  "app_uptime_s",
  "daemon_instance_id",
  "daemon_version",
  "protocol_version",
  "daemon_uptime_at_ping_s",
  "daemon_uptime_s",
  "last_ping_age_ms",
  "focus_active",
  "service_manager_status",
  "previous_unclean",
  "connected_for_s",
  "reconnect_attempts",
  "downtime_ms",
  "action",
  "phase",
  "code",
  "occurrence",
  "suppressed_count",
  "first_at",
  "last_at",
  "lifecycle_state",
  "exit_code",
  "during_quit",
  "reload",
  "loaded_before_crash",
  "window_visible",
  "free_memory_mb",
  "socket_code",
  "pending_rpc_count",
  "pending_methods",
];

function diagnostics(row: Signal) {
  const p = fields(row);
  return allowed
    .flatMap((key) => {
      const value = p[key];
      return ["number", "boolean", "string"].includes(typeof value)
        ? [`${key}=${String(value).slice(0, 100)}`]
        : [];
    })
    .join(" · ");
}

export function isTransientUpdateFailure(event: string, props: unknown): boolean {
  if (event !== "update_failed" || !props || typeof props !== "object") return false;
  const { phase, message } = props as Record<string, unknown>;
  return (phase === "check" || phase === "download") &&
    typeof message === "string" &&
    /^net::ERR_(NETWORK_CHANGED|NETWORK_IO_SUSPENDED|EMPTY_RESPONSE|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|CONNECTION_RESET|CONNECTION_TIMED_OUT|TIMED_OUT)\b/.test(message);
}

export function incident(row: Signal, successes: Signal[], errors: Signal[]) {
  const p = fields(row);
  const message = typeof p.message === "string" ? p.message : "";
  const tag = typeof p.context === "string" ? p.context : row.event;
  const id = typeof p.incident_id === "string" ? p.incident_id : undefined;
  const time = Date.parse(row.occurred_at);
  const related = (other: Signal) => !!row.device_id && row.device_id === other.device_id;
  const install =
    row.event === "bootstrap_failed" &&
    errors.find(
      (other) =>
        related(other) &&
        other.event === "service_install_failed" &&
        (id
          ? fields(other).incident_id === id
          : /\(-128\)/.test(message) &&
            fields(other).reason === "user_cancelled" &&
            Math.abs(time - Date.parse(other.occurred_at)) < 1000),
    );
  const cause = install ? fields(install) : p;
  const cancelled = row.event === "service_install_cancelled" || cause.reason === "user_cancelled";
  const disconnected = ["service_disconnected", "service_unavailable"].includes(row.event);
  const fallback = row.event === "notification_fallback";
  const rejected = tag === "analytics" && message.includes("focus_session_completed rejected");
  const upgrade = install || row.event === "service_install_failed" || cancelled;
  const expected = row.event === "window_load_failed" ? "window_recovered" : disconnected
    ? "service_reconnected"
    : fallback
      ? "notification_fallback_result"
      : upgrade
        ? "service_installed"
        : rejected
          ? "focus_session_completed"
          : row.event === "bootstrap_failed"
            ? "bootstrap_succeeded"
            : row.event === "update_failed"
              ? "app_updated"
              : null;
  const success = successes.find((other) => {
    if (!related(other) || other.event !== expected || Date.parse(other.occurred_at) < time) return false;
    const next = fields(other);
    if (fallback || disconnected || expected === "window_recovered") return !!id && next.incident_id === id;
    if (upgrade && cause.phase) return next.phase === cause.phase;
    if (expected === "app_updated" && p.to_version) return next.to_version === p.to_version;
    return true;
  });
  const recovery = success ? fields(success) : {};
  const quick = typeof recovery.downtime_ms === "number" && recovery.downtime_ms <= 5000;
  const network = isTransientUpdateFailure(row.event, p);
  const issue = network
    ? "Update interrupted by network"
    : disconnected
      ? "Service connection lost"
      : cancelled
        ? "Administrator approval cancelled"
        : upgrade
          ? "Service installation failed"
          : rejected
            ? "Focus session rejected"
            : fallback
              ? "Notification fallback"
              : typeof p.code === "string"
                ? p.code
                : `${tag} · ${message.replace(/[0-9a-f]{8,}|\d+/gi, "#").slice(0, 100)}`;
  const escalated =
    disconnected &&
    !!id &&
    errors.some(
      (other) => related(other) && other.event === "service_unavailable" && fields(other).incident_id === id,
    );
  const severity =
    p.fatal === true
      ? "critical"
      : cancelled
        ? "info"
        : disconnected && quick && p.lifecycle_state === "upgrade"
          ? "info"
          : network || fallback || (disconnected && !escalated)
            ? "warning"
            : "error";
  const crumbs = Array.isArray(p.breadcrumbs)
    ? p.breadcrumbs.filter((v) => typeof v === "string" && /^\d+s [a-z_]{1,64}$/.test(v)).slice(-20)
    : [];
  return {
    issue,
    severity,
    incidentId: id ?? (install || row).occurred_at,
    recovery: success ? `${success.event} · ${success.occurred_at}` : null,
    diagnostics: [diagnostics(row), ...crumbs, success && diagnostics(success)].filter(Boolean).join("\n"),
  };
}
