// R87 — client-side usage pings (cookieless, fire-and-forget, no storage).
//
// Contract: this module NEVER stores anything (no cookies, no localStorage —
// dedup for "once per page load" metrics lives in a module-level Set that dies
// with the page), NEVER surfaces failures, and NEVER blocks a user action.
// The server decides every magnitude — the client only names the metric, so a
// tampered client can inflate at most one increment per rate-limited request.

export type ClientUsageMetric =
  | "app_open"
  | "share_open"
  | "tv_mode_seconds"
  | "csv_view_export"
  | "recovery_key_exported"
  | "recovery_key_imported"
  | "recovery_import_empty";

const sentOnce = new Set<string>();

/** Fire-and-forget usage ping. `once` marks a dedup key: the same key is
 * only sent once per page load (survives React StrictMode double-mounts). */
export function pingUsage(metric: ClientUsageMetric, opts: { lang?: string; once?: string } = {}): void {
  try {
    if (opts.once) {
      if (sentOnce.has(opts.once)) return;
      sentOnce.add(opts.once);
    }
    const body = JSON.stringify({ m: metric, ...(opts.lang ? { lang: opts.lang } : {}) });
    void fetch("/api/usage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {
      /* telemetry must never surface */
    });
  } catch {
    /* ignore — usage is never worth an exception */
  }
}
