/** Per-window budget. A crash loop must never keep reopening the renderer. */
export class RendererRecovery {
  private last?: { key: string; at: number };
  private attempted = false;
  private pending?: { incident_id: string; at: number };
  private loaded = false;

  gone(reason: string, exitCode: number, quitting: boolean, now = Date.now()) {
    if (reason === 'clean-exit') return;
    const key = `${reason}:${exitCode}`;
    if (this.last?.key === key && now - this.last.at < 2000) return;
    this.last = { key, at: now };
    const incident_id = crypto.randomUUID();
    const reload = !quitting && !this.attempted && (reason === 'crashed' || reason === 'oom');
    this.pending = reload ? { incident_id, at: now } : undefined;
    this.attempted ||= reload;
    const loaded_before_crash = this.loaded;
    this.loaded = false;
    return { incident_id, reload, loaded_before_crash };
  }

  finished(now = Date.now()) {
    this.loaded = true;
    const pending = this.pending;
    this.pending = undefined;
    if (pending) return { incident_id: pending.incident_id, downtime_ms: Math.max(0, now - pending.at) };
  }
}
