// POST /api/events/[eventId]/timer — round timer control (venue countdown).
//
// The organizer starts a per-round time limit from the workspace; every venue
// screen renders a live countdown from roundStartedAt + roundDurationMin (no
// per-second server work — clients just subtract). Honest-by-default rules:
// - start: only while the event is ACTIVE (a round is actually in play) and
//   with an explicit duration (5–240 min) — no silent defaults.
// - stop: always allowed for the organizer; clears both fields.
// - A NEW round pairing invalidates the old clock (pairings route clears it —
//   a fresh round never inherits the previous countdown), finishing the event
//   clears it, stepping back to CHECK_IN clears it (lifecycle route), and
//   unpairing the round clears it (pairings DELETE) — leaving ACTIVE in any
//   direction never leaves a countdown ticking (R92).
// Owner-key/passcode/staff authority is verified per request (requireOrganizer).

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { fail, ok, PayloadTooLargeError, readJson } from "@/lib/tournament/api";
import { requireOrganizer } from "@/lib/tournament/auth";

type RouteParams = { params: Promise<{ eventId: string }> };

const schema = z.object({
  action: z.enum(["start", "stop"]),
  // Round time limits are whole minutes; 5–240 covers every real format
  // (blitz side rounds to long finals) while rejecting fat-fingered values.
  durationMin: z.number().int().min(5).max(240).optional(),
});

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;

  try {
    const event = await db.event.findUnique({ where: { id: eventId } });
    if (!event) return fail("Event not found.", 404);

    const denied = await requireOrganizer(req, event);
    if (denied) return denied;

    let body: unknown;
    try {
      body = await readJson(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
      return fail("Invalid JSON body.", 400);
    }

    const parsed = schema.safeParse(body);
    if (!parsed.success) return fail("Unknown timer action.", 422, undefined, "VALIDATION");
    const { action, durationMin } = parsed.data;

    if (action === "start") {
      if (event.status !== "ACTIVE") {
        return fail("The round timer can only run while the event is active.", 409, undefined, "TIMER_NOT_ACTIVE");
      }
      if (durationMin === undefined) {
        return fail("A duration in minutes is required to start the timer.", 422, undefined, "VALIDATION");
      }
      const updated = await db.event.update({
        where: { id: eventId },
        data: { roundStartedAt: new Date(), roundDurationMin: durationMin },
      });
      return ok({
        roundTimer: {
          startedAt: updated.roundStartedAt!.toISOString(),
          durationMin: updated.roundDurationMin!,
        },
      });
    }

    // stop — idempotent: clearing an already-cleared timer stays 200.
    await db.event.update({
      where: { id: eventId },
      data: { roundStartedAt: null, roundDurationMin: null },
    });
    return ok({ roundTimer: null });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[event:timer]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
