// GET /api/events/[eventId]/stream — Server-Sent Events change feed (ARCH-002).
//
// A lightweight push channel for live workspace surfaces: instead of every
// open workspace/queue screen polling the full aggregate, the client opens
// one EventSource and this endpoint watches the event's change signature.
// When anything material changes (a score lands, a round is paired, the
// timer starts, a judge call opens, the lifecycle moves), subscribers
// receive an `event: change` and refetch instantly; otherwise only heartbeat
// comments cross the wire.
//
// PROD-003: the mechanics (signature, heartbeat, lifetime cap) moved to
// src/lib/tournament/live-feed.ts so the VENUE surface — keyed by the public
// event code, with no internal ids in its payload — can ride the same feed
// (see api/events/by-code/[code]/stream).
//
// - The signature is DB-derived (updatedAt + row counts + per-status
//   fingerprints), not an in-process emitter — it works across serverless
//   instances and across the standalone-server restarts, and it needs no
//   write-path changes anywhere.
// - Signatures are computed through the shared micro-cache (2.5 s TTL), so
//   N concurrent subscribers on the same event share ONE poll: the fan-in
//   makes total load INDEPENDENT of viewer count, which is exactly the
//   audit's complaint about per-client polling.
// - The stream ends after ~55 s and the client reconnects natively (the
//   `retry:` hint). This bounds serverless function duration and proxies
//   that cap connection time; EventSource handles the rest.
// - No auth: the feed carries only a bare "something changed" signal — no
//   domain data — and the underlying aggregate GET is already public.
// - The 30-second React Query polling fallback stays in place; the stream
//   makes updates near-instant where it works and costs nothing where it
//   doesn't.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { fail } from "@/lib/tournament/api";
import { sseChangeFeed } from "@/lib/tournament/live-feed";

type RouteParams = { params: Promise<{ eventId: string }> };

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    // Deploy hardening: pre-stream resolution only (the poll loop inside
    // live-feed.ts owns its own error lifecycle once the stream is up).
    const exists = await db.event.findUnique({ where: { id: eventId }, select: { id: true } });
    if (!exists) return fail("Event not found.", 404);
    return sseChangeFeed(eventId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[sse:id]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
