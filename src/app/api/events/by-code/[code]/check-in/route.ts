// POST /api/events/by-code/[code]/check-in — public kiosk self check-in.
//
// Players tap their own name on the venue screen during the check-in phase.
// Fail-closed guards (the audit's S-series pattern):
// - 404 unknown code or player not on this event's roster
// - 429 rate limited (kiosk taps shouldn't hammer the server)
// - 409 when the event is not in CHECK_IN, or the player dropped
// Idempotent by design: tapping an already-checked-in name is a harmless
// no-op answered with { already: true } — the kiosk says so honestly.

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { PayloadTooLargeError, fail, ok, rateLimit, clientKey, readJson } from "@/lib/tournament/api";
import { invalidateEventCache } from "@/lib/micro-cache";

type RouteParams = { params: Promise<{ code: string }> };

const bodySchema = z.object({
  playerId: z.string().min(1).max(64),
});

export async function POST(req: NextRequest, { params }: RouteParams) {
  if (!rateLimit(clientKey(req, "self-checkin"), 30, 60_000)) {
    return fail("Too many check-in attempts — wait a moment and try again.", 429, undefined, "CHECKIN_RATE_LIMITED");
  }

  const { code } = await params;
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,10}$/.test(normalized)) return fail("No event with that code.", 404, undefined, "CODE_NOT_FOUND");

  try {
    return await selfCheckInBody(req, normalized);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[checkin:self]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function selfCheckInBody(req: NextRequest, normalized: string) {
  const event = await db.event.findUnique({
    where: { eventCode: normalized },
    select: { id: true, status: true },
  });
  if (!event) return fail("No event with that code.", 404, undefined, "CODE_NOT_FOUND");
  if (event.status !== "CHECK_IN") {
    return fail("Self check-in is only open while the event is in the check-in phase.", 409, undefined, "CHECKIN_NOT_OPEN");
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`), "VALIDATION");
  }

  const player = await db.player.findFirst({
    where: { id: parsed.data.playerId, eventId: event.id },
    select: { id: true, name: true, checkedIn: true, dropped: true },
  });
  if (!player) {
    return fail("That player is not on this event's roster.", 404, undefined, "CHECKIN_PLAYER_NOT_FOUND");
  }
  if (player.dropped) {
    // R92: the old message pointed at a dead end — re-adding the same name
    // 409s while the dropped row exists; the real path is un-dropping.
    return fail("That player dropped from the event — the organizer can un-drop them from the roster.", 409, undefined, "CHECKIN_PLAYER_DROPPED");
  }

  // Idempotent no-op: the name is already checked in — honest, zero state change.
  if (player.checkedIn) {
    return ok({ checkedIn: true, already: true, name: player.name });
  }

  await db.player.update({
    where: { id: player.id },
    data: { checkedIn: true },
  });
  // R76: the by-code payload (kiosk check-in roster) must reflect the new
  // check-in on the next poll, not one TTL window later.
  invalidateEventCache(normalized);

  return ok({ checkedIn: true, already: false, name: player.name });
}
