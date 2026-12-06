// R87 usage instrumentation — the SINGLE writer for the UsageDaily /
// UsageOrganizer tables. Server-only.
//
// Privacy contract (mirrors the R54 legal position: no tracking cookies, no
// consent banner needed):
//   - cookieless: nothing is set or read client-side beyond an anonymous
//     fire-and-forget POST (no storage, no identifiers);
//   - no PII: no IPs, no user agents, no free text — integer increments per
//     (metric, UTC day, optional lang) only;
//   - organizer identity is a DOUBLE hash: sha256(server-salt + sha256(owner
//     key)). The salt lives in env (USAGE_SALT, default derived constant), so
//     a DB leak can neither link usage rows to events (different digest) nor
//     brute-force the underlying key.
//
// Fail-open invariant: instrumentation must NEVER break a tournament action.
// Every writer swallows its own errors after a console.warn — the worst case
// of a usage bug is a missing counter, never a 500.

import { createHash } from "node:crypto";
import { db } from "@/lib/db";

const SALT = process.env.USAGE_SALT ?? "tabletop-prime-usage-v1";

/** UTC day key "YYYY-MM-DD" — all aggregate windows use UTC days (funnel
 * math cares about weeks, not timezones; noted in the summary endpoint). */
export function usageDay(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10);
}

/** Double-hashed organizer identity for the UsageOrganizer table. */
export function saltedOwnerHash(ownerKeyHash: string): string {
  return createHash("sha256").update(`${SALT}:${ownerKeyHash}`).digest("hex");
}

/** Increment an aggregate counter by n (default 1). */
export async function bumpUsage(metric: string, opts: { lang?: string; n?: number } = {}): Promise<void> {
  try {
    const day = usageDay();
    const lang = opts.lang ?? "";
    const n = opts.n ?? 1;
    await db.usageDaily.upsert({
      where: { metric_day_lang: { metric, day, lang } },
      update: { n: { increment: n } },
      create: { metric, day, lang, n },
    });
  } catch (err) {
    console.warn("[usage] bump failed:", metric, err instanceof Error ? err.message : err);
  }
}

/** Record organizer device activity (distinct-day aware). No-op without an
 * owner key — passcode-only devices honestly don't appear in the funnel. */
export async function bumpOrganizerActivity(ownerKeyHash: string | null | undefined): Promise<void> {
  if (!ownerKeyHash) return;
  try {
    const ownerHash = saltedOwnerHash(ownerKeyHash);
    const now = new Date();
    const day = usageDay(now);
    const existing = await db.usageOrganizer.findUnique({ where: { ownerHash } });
    if (!existing) {
      await db.usageOrganizer.create({
        data: { ownerHash, firstActiveAt: now, lastActiveAt: now, lastActiveDay: day, activeDays: 1 },
      });
    } else if (existing.lastActiveDay !== day) {
      // First activity of this UTC day: count the distinct day, refresh recency.
      await db.usageOrganizer.update({
        where: { ownerHash },
        data: { lastActiveAt: now, lastActiveDay: day, activeDays: { increment: 1 } },
      });
    } else {
      await db.usageOrganizer.update({ where: { ownerHash }, data: { lastActiveAt: now } });
    }
  } catch (err) {
    console.warn("[usage] organizer bump failed:", err instanceof Error ? err.message : err);
  }
}

/** Player-count bucket stamped at FIRST pairing (the roster is real by then —
 * creation-time counts grow during check-in). Bucket names sort naturally. */
export function playerCountBucket(n: number): string {
  if (n <= 8) return "1_8";
  if (n <= 16) return "9_16";
  if (n <= 32) return "17_32";
  if (n <= 64) return "33_64";
  return "65_plus";
}

/** Metric name for a first-pairing roster bucket. */
export function pairBucketMetric(bucket: string): string {
  return `pair_bucket_${bucket}`;
}

// ---- known metrics (documentation + summary endpoint labels) ----------------
// Server-side bumps (after the action succeeds, never before):
//   event_created        — POST /api/events
//   round_paired         — POST /api/events/[id]/pairings (any format)
//   pair_bucket_<bucket> — first pairing only, roster-size cohort
//   table_locked         — score action "confirm" (MISSING→…→LOCKED machine)
//   judge_call_opened    — venue-side POST /api/events/by-code/[code]/judge-calls
//   csv_download         — server CSV exports, dimension lang=en|es
//   owner_rebind         — R106 POST /api/owner/rebind moved events between
//                          device keys (the cross-device merge; +1 per move)
//   owner_rebind_events  — R106 total events moved by rebinds (n = merged)
//   owner_rebind_empty   — R106 a valid key owned nothing (wrong-key demand
//                          signal, mirrors recovery_import_empty)
// Client pings (POST /api/usage, whitelist-enforced, server-decided magnitudes):
//   app_open             — once per page load of the SPA (R106: carries lang)
//   share_open           — once per page load with #/share/<code> (R106: lang)
//   tv_mode_seconds      — venue broadcast heartbeat, +60 per minute on-screen
//   csv_view_export      — client-side standings "export view" Blob download
//   recovery_key_exported   — R104: organizer saved/copied their pocket key
//   recovery_key_imported   — R104: a device adopted a recovery key AND it
//                             owns at least one event (the happy path)
//   recovery_import_empty   — R104: a device adopted a key that owns nothing
//                             — honest-zero demand signal for Option B (email)
//
// R106 lang dimension: app_open / share_open / csv_view_export carry
// lang=en|es (the ES-adoption funnel is now visible top-to-bottom); every
// other metric keeps lang="" so the aggregate keys stay a closed set.

/** The only metric names the public POST endpoint will count. Unknown names
 * get a 200 (never an error) and are silently dropped — a garbage flood must
 * neither fail nor pollute the aggregates. */
export const CLIENT_METRICS: ReadonlySet<string> = new Set([
  "app_open",
  "share_open",
  "tv_mode_seconds",
  "csv_view_export",
  "recovery_key_exported",
  "recovery_key_imported",
  "recovery_import_empty",
]);

/** Server-decided magnitude per client metric — the client NEVER sends a
 * count, only the metric name, so a tampered client can inflate at most one
 * increment per request (rate-limited per IP). */
export const CLIENT_METRIC_WEIGHTS: Readonly<Record<string, number>> = {
  app_open: 1,
  share_open: 1,
  tv_mode_seconds: 60,
  csv_view_export: 1,
  recovery_key_exported: 1,
  recovery_key_imported: 1,
  recovery_import_empty: 1,
};
