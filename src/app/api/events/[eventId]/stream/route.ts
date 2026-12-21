// GET /api/events/[eventId]/stream — Server-Sent Events change feed (ARCH-002).
//
// A lightweight push channel for live venue surfaces: instead of every open
// workspace/queue screen polling the full aggregate, the client opens one
// EventSource and this endpoint watches the event's change signature. When
// anything material changes (a score lands, a round is paired, the timer
// starts, a judge call opens, the lifecycle moves), subscribers receive an
// `event: change` and refetch instantly; otherwise only heartbeat comments
// cross the wire.
//
// Design notes:
// - The signature is DB-derived (updatedAt + row counts + per-status
//   fingerprints), not an in-process emitter — it works across serverless
//   instances and across the standalone-server restarts, and it needs no
//   write-path changes anywhere.
// - Signatures are computed through the shared micro-cache (2.5 s TTL), so
//   N concurrent subscribers on the same event share ONE poll: the fan-in
//   makes total load INDEPENDENT of viewer count, which is exactly the
//   audit's complaint about per-client polling.
// - The stream ends after ~55 s and the client reconnects natively (the
//   `retry:` hint below). This bounds serverless function duration and
//   proxies that cap connection time; EventSource handles the rest.
// - No auth: the feed carries only a bare "something changed" signal — no
//   domain data — and the underlying aggregate GET is already public.
// - The 30-second React Query polling fallback stays in place; the stream
//   makes updates near-instant where it works and costs nothing where it
//   doesn't.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { fail } from "@/lib/tournament/api";
import { cached } from "@/lib/micro-cache";

type RouteParams = { params: Promise<{ eventId: string }> };

export const dynamic = "force-dynamic";

const POLL_MS = 3_000;
const HEARTBEAT_MS = 15_000;
// Serverless platforms commonly cap streaming responses around a minute;
// ending just under keeps every environment inside its budget.
const MAX_LIFETIME_MS = 55_000;

/** Cheap change fingerprint for one event. Null = the event is gone. */
async function computeSignature(eventId: string): Promise<string | null> {
  const [event, scoreMax, calls, lastNote, playerGroups] = await Promise.all([
    db.event.findUnique({
      where: { id: eventId },
      select: {
        updatedAt: true,
        status: true,
        currentRound: true,
        published: true,
        roundStartedAt: true,
        roundDurationMin: true,
        _count: { select: { players: true, rounds: true, pairings: true, judgeCalls: true, staff: true } },
      },
    }),
    // Score submit/confirm/dispute all bump TableScore.updatedAt (@updatedAt).
    db.tableScore.aggregate({ _max: { updatedAt: true }, where: { eventId } }),
    // Judge calls have no updatedAt — fingerprint the live queue directly
    // (status flips, staff claims) instead of trusting timestamps.
    db.judgeCall.findMany({ where: { eventId }, select: { status: true, assigneeId: true } }),
    db.judgeCallNote.findFirst({
      where: { call: { eventId } },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    // Player rows carry no updatedAt either — check-in / drop / group edits
    // are covered by a compact per-state count fingerprint.
    db.player.groupBy({ by: ["checkedIn", "dropped"], where: { eventId }, _count: { _all: true } }),
  ]);
  if (!event) return null;
  return JSON.stringify([
    event.updatedAt,
    event.status,
    event.currentRound,
    event.published,
    event.roundStartedAt,
    event.roundDurationMin,
    event._count.players,
    event._count.rounds,
    event._count.pairings,
    event._count.judgeCalls,
    event._count.staff,
    scoreMax._max.updatedAt,
    calls.length,
    calls.map((c) => `${c.status}:${c.assigneeId ?? "-"}`).join(","),
    lastNote?.createdAt,
    playerGroups.map((g) => `${g.checkedIn ? 1 : 0}${g.dropped ? 1 : 0}:${g._count._all}`).join(","),
  ]);
}

/** Signature with a 2.5 s shared TTL — N subscribers, one poll per window. */
async function eventSignature(eventId: string): Promise<string | null> {
  const { value } = await cached(`sig:v1:${eventId}`, 2_500, () => computeSignature(eventId));
  return value;
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  const exists = await db.event.findUnique({ where: { id: eventId }, select: { id: true } });
  if (!exists) return fail("Event not found.", 404);

  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          closed = true;
        }
      };

      send("retry: 3000\n\n");

      let last: string | null = null;
      const started = Date.now();

      const poll = setInterval(() => {
        void (async () => {
          try {
            const sig = await eventSignature(eventId);
            if (sig === null) {
              // The event was deleted while screens were watching.
              send(`event: change\ndata: ${JSON.stringify({ deleted: true })}\n\n`);
              cleanup?.();
              return;
            }
            // First successful read only arms the baseline — a screen that
            // joins mid-tournament must not refetch on connect.
            if (last !== null && sig !== last) {
              send(`event: change\ndata: ${JSON.stringify({ rev: Date.now() })}\n\n`);
            }
            last = sig;
          } catch {
            // Transient DB error — say nothing; the 30 s query fallback and
            // EventSource reconnect keep the surface honest.
          }
          if (Date.now() - started >= MAX_LIFETIME_MS) cleanup?.();
        })();
      }, POLL_MS);

      const beat = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);

      cleanup = () => {
        clearInterval(poll);
        clearInterval(beat);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            /* already closed by the runtime (client disconnect) */
          }
        }
      };

      // Arm the baseline immediately so a subscriber never waits 3 s before
      // it can notice its first change.
      void (async () => {
        try {
          const sig = await eventSignature(eventId);
          if (sig !== null) last = sig;
        } catch {
          /* the poll loop retries */
        }
      })();
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Defensive: some proxies buffer SSE unless this header is present.
      "X-Accel-Buffering": "no",
    },
  });
}
