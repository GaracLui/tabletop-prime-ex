// /api/usage — R87 usage instrumentation surface (cookieless, aggregate-only).
//
// POST /api/usage      — anonymous fire-and-forget ping from the client SPA.
//                        Whitelist-enforced metric names, server-decided
//                        magnitudes (the client NEVER sends a count), rate
//                        limited per IP, malformed bodies answered with a
//                        200 {accepted:false} so tampered or garbage requests
//                        never produce client-console noise. Nothing about the
//                        caller is stored — no IP, no UA, no identifier.
//
// GET  /api/usage      — aggregate funnel summary for the operator. Gated by
//                        the USAGE_KEY env var (sent as the x-usage-key
//                        header). When the variable is unset (or the key does
//                        not match) the endpoint answers 404 — existence is
//                        not advertised, and the aggregates stay private.
//                        Query: ?days=N (1–120, default 30).

import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { clientKey, ok, rateLimit, readJson } from "@/lib/tournament/api";
import { bumpUsage, CLIENT_METRICS, CLIENT_METRIC_WEIGHTS, usageDay } from "@/lib/usage";

/** Constant-time secret comparison: both sides are SHA-256 digested first, so
 * the comparison length is fixed (no length oracle) and early-exit timing
 * leaks nothing about the key. Used for the USAGE_KEY gate below. */
function keyMatches(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  // Generous but bounded: honest clients fire ~1/min (TV heartbeat) or a
  // handful per page load. 30/min per IP leaves huge headroom for multi-tab
  // venue devices while capping garbage floods.
  if (!rateLimit(clientKey(req, "usage:ping"), 30)) {
    return ok({ accepted: false });
  }

  let body: { m?: unknown; lang?: unknown } | null = null;
  try {
    body = (await readJson(req, 1024)) as { m?: unknown; lang?: unknown };
  } catch {
    return ok({ accepted: false });
  }

  const metric = typeof body?.m === "string" ? body.m : "";
  if (!CLIENT_METRICS.has(metric)) {
    return ok({ accepted: false });
  }

  // Language dimension only where it carries meaning: CSV exports (R87) and —
  // since R106 — the two top-of-funnel pings, so the ES-adoption funnel is
  // visible end to end. Anything else stays "" so the aggregate keys remain a
  // closed set; "es" is the only explicit value (en is the default bucket).
  const LANG_AWARE_METRICS = new Set(["csv_view_export", "app_open", "share_open"]);
  const lang = LANG_AWARE_METRICS.has(metric) ? (body?.lang === "es" ? "es" : "en") : "";

  await bumpUsage(metric, { lang, n: CLIENT_METRIC_WEIGHTS[metric] ?? 1 });
  return ok({ accepted: true });
}

type DailyRow = {
  day: string;
  event_created: number;
  round_paired: number;
  table_locked: number;
  judge_call_opened: number;
  app_open: number;
  share_open: number;
  tv_mode_seconds: number;
  csv_view_export: number;
  csv_en: number;
  csv_es: number;
  // R102 monetization: breached free-plan player slots (soft mode). The
  // demand signal behind Phase 2 pricing — how often organizers actually
  // need more than 32 players.
  player_cap_breach: number;
  buckets: Record<string, number>;
};

const DAILY_KEYS: Array<keyof Omit<DailyRow, "day" | "buckets">> = [
  "event_created",
  "round_paired",
  "table_locked",
  "judge_call_opened",
  "app_open",
  "share_open",
  "tv_mode_seconds",
  "csv_view_export",
  "csv_en",
  "csv_es",
  "player_cap_breach",
];

function emptyRow(day: string): DailyRow {
  return {
    day,
    event_created: 0,
    round_paired: 0,
    table_locked: 0,
    judge_call_opened: 0,
    app_open: 0,
    share_open: 0,
    tv_mode_seconds: 0,
    csv_view_export: 0,
    csv_en: 0,
    csv_es: 0,
    player_cap_breach: 0,
    buckets: {},
  };
}

const DAY_MS = 86_400_000;

/** The three aggregate reads behind the summary. Kept in one helper so the
 * caller can fail-open on a single .catch — mirrors usage.ts's fail-open
 * invariant: a broken/missing store must never surface as a raw 500. */
function loadUsageData(sinceDay: string) {
  return Promise.all([
    db.usageDaily.findMany({ where: { day: { gte: sinceDay } } }),
    db.usageOrganizer.findMany(),
    db.event.findMany({
      select: { createdAt: true, status: true, ownerKeyHash: true, _count: { select: { players: true } } },
    }),
  ]);
}

export async function GET(req: NextRequest) {
  const expected = process.env.USAGE_KEY;
  // Unset or wrong key → identical 404: the endpoint's existence is not a
  // public fact, and aggregate business data is not for visitors. Comparison
  // is constant-time (R89 audit) so key probing can't time-branch.
  if (!expected || !keyMatches(req.headers.get("x-usage-key") ?? "", expected)) {
    return ok({ summary: null, note: "not available" }, 404);
  }
  if (!rateLimit(clientKey(req, "usage:summary"), 60)) {
    return ok({ summary: null, note: "slow down" }, 429);
  }

  const daysRaw = Number(new URL(req.url).searchParams.get("days") ?? "30");
  const days = Number.isFinite(daysRaw) ? Math.min(120, Math.max(1, Math.floor(daysRaw))) : 30;
  const now = new Date();
  const since = new Date(now.getTime() - days * DAY_MS);
  const sinceDay = usageDay(since);

  // Fail-open read: databases provisioned before R87 lack the usage tables
  // (and any transient store outage lands here too). Answer with an
  // actionable operator note instead of an unhandled Prisma 500.
  const loaded = await loadUsageData(sinceDay).catch((err: unknown) => {
    console.warn("[usage] summary read failed:", err instanceof Error ? err.message : err);
    return null;
  });
  if (!loaded) {
    return ok(
      {
        summary: null,
        note: "usage store unavailable — provision the R87 block of scripts/supabase-init.sql on the database (existing tables and rows are untouched)",
      },
      503
    );
  }
  const [rows, organizers, events] = loaded;

  // Day-keyed series (UTC days — funnel math cares about weeks, not tz).
  const byDay = new Map<string, DailyRow>();
  for (let i = 0; i < days; i++) {
    const day = usageDay(new Date(now.getTime() - i * DAY_MS));
    byDay.set(day, emptyRow(day));
  }
  for (const r of rows) {
    const row = byDay.get(r.day);
    if (!row) continue;
    if (r.metric === "csv_download") {
      if (r.lang === "es") row.csv_es += r.n;
      else row.csv_en += r.n;
    } else if (r.metric.startsWith("pair_bucket_")) {
      row.buckets[r.metric] = (row.buckets[r.metric] ?? 0) + r.n;
    } else if (DAILY_KEYS.includes(r.metric as keyof Omit<DailyRow, "day" | "buckets">)) {
      row[r.metric as keyof Omit<DailyRow, "day" | "buckets">] += r.n;
    }
  }
  const daily = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));

  const totals = emptyRow("total");
  for (const row of daily) {
    for (const k of DAILY_KEYS) totals[k] += row[k];
    for (const [bucket, n] of Object.entries(row.buckets)) {
      totals.buckets[bucket] = (totals.buckets[bucket] ?? 0) + n;
    }
  }

  // Organizer funnel — counts only, identities never leave the table.
  const week7 = new Date(now.getTime() - 7 * DAY_MS);
  const d21 = new Date(now.getTime() - 21 * DAY_MS);
  const active = organizers.filter((o) => o.lastActiveAt >= since);
  const organizersBlock = {
    activeInWindow: active.length,
    newInWindow: organizers.filter((o) => o.firstActiveAt >= since).length,
    recurring: active.filter((o) => o.activeDays >= 8).length,
    returningProxy: organizers.filter((o) => o.firstActiveAt < d21 && o.lastActiveAt >= week7).length,
  };

  // Event cohorts — the >32-player counts are the would-be Pro upgrade signal.
  const eventsBlock = {
    total: events.length,
    createdInWindow: events.filter((e) => e.createdAt >= since).length,
    distinctCreatorsInWindow: new Set(
      events.filter((e) => e.createdAt >= since && e.ownerKeyHash).map((e) => e.ownerKeyHash)
    ).size,
    over32AllTime: events.filter((e) => e._count.players > 32).length,
    over32CreatedInWindow: events.filter((e) => e.createdAt >= since && e._count.players > 32).length,
    maxPlayersAllTime: events.reduce((max, e) => Math.max(max, e._count.players), 0),
  };

  return ok({
    window: { days, since: sinceDay, until: usageDay(now), tz: "UTC" },
    daily,
    totals,
    organizers: organizersBlock,
    events: eventsBlock,
  });
}
