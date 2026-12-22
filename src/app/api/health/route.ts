import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { clientKey, rateLimit } from "@/lib/tournament/api";
import { accountsConfigured } from "@/lib/organizer-auth";

/**
 * GET /api/health — R94 "protect what's live" (priority #1).
 *
 * Three jobs, one endpoint:
 * 1. Uptime signal: returns 200 {status:"ok"} or 503 {status:"degraded"} so
 *    an external monitor (the GitHub Actions keep-alive workflow) can detect
 *    an outage and record the failure in its run history.
 * 2. Keep-warm: executes a REAL Postgres query on every hit. Supabase pauses
 *    free-tier projects after ~7 days without activity; the keep-alive
 *    workflow pings this every 3 days, so the database never sits idle long
 *    enough to sleep mid-season. The query must be real — a static 200 would
 *    keep Vercel happy while the database quietly pauses.
 * 3. Schema-drift discriminator (deploy hardening): `SELECT 1` passes even
 *    when the deployed database predates the code — the exact setup behind
 *    the "every DB endpoint 500s after a deploy" incident. The probe touches
 *    the newest schema additions (Event.tier, OrganizerAccount); if they are
 *    missing, `"schema": false` tells the operator to run the latest dated
 *    block from scripts/supabase-init.sql instead of debugging blind.
 *
 * Privacy/safety posture:
 * - Returns NO application data — no event names, no player names, no
 *   counts. Just booleans and a timestamp. Safe to expose unauthenticated.
 *   (The probes use findFirst + select of one column, and the rows are
 *   discarded — nothing beyond booleans leaves the endpoint.)
 * - SELECT 1 cannot read or mutate anything.
 * - Rate-limited like every other public endpoint: each hit costs one
 *   pooled connection query, so hammering is capped per client IP.
 */

export async function GET(req: NextRequest) {
  if (!rateLimit(clientKey(req, "health"), 30, 60_000)) {
    return NextResponse.json(
      { status: "rate_limited", db: null, schema: null, accounts: accountsConfigured(), time: new Date().toISOString() },
      { status: 429 }
    );
  }

  let dbOk = false;
  try {
    // A real round-trip through the Prisma engine → Supabase sees activity.
    await db.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch {
    // Fall through: the response shape carries the failure; the body never
    // includes error details (connection strings etc. must not leak).
    dbOk = false;
  }

  let schemaOk = false;
  if (dbOk) {
    try {
      // Newest schema additions only (PROD-001/002). If the database predates
      // them, these throw P2021/P2022 while SELECT 1 still passes.
      await db.event.findFirst({ select: { tier: true } });
      await db.organizerAccount.findFirst({ select: { id: true } });
      schemaOk = true;
    } catch {
      schemaOk = false;
    }
  }

  return NextResponse.json(
    {
      status: dbOk && schemaOk ? "ok" : "degraded",
      db: dbOk,
      schema: schemaOk,
      accounts: accountsConfigured(),
      time: new Date().toISOString(),
    },
    { status: dbOk && schemaOk ? 200 : 503, headers: { "cache-control": "no-store" } }
  );
}
