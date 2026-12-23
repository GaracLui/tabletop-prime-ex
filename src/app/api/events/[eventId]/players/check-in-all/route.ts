// POST /api/events/[eventId]/players/check-in-all — batch mark every
// non-dropped player present or absent. Mirrors the per-player check-in
// switch (same rules: no status guard) so a 40-player pre-made roster
// never means 40 individual toggles before the kiosk opens.

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, PayloadTooLargeError, rateLimit, readJson } from "@/lib/tournament/api";
import { requireOrganizer } from "@/lib/tournament/auth";

type RouteParams = { params: Promise<{ eventId: string }> };

const schema = z.object({ checkedIn: z.boolean() });

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  if (!rateLimit(clientKey(req, "players:checkin-all"), 30)) {
    return fail("Too many requests — try again in a minute.", 429);
  }
  try {
    return await checkInAllBody(req, eventId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[players:checkin-all]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function checkInAllBody(req: NextRequest, eventId: string) {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { id: true, passcodeHash: true } });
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
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }

  const result = await db.player.updateMany({
    where: { eventId, dropped: false },
    data: { checkedIn: parsed.data.checkedIn },
  });

  return ok({ updated: result.count, checkedIn: parsed.data.checkedIn });
}
