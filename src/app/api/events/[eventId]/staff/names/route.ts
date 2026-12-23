// GET /api/events/[eventId]/staff/names — public roster of ACTIVE staff names.
//
// Powers the staff sign-in picker (lock screen + judge queue) on devices that
// hold no organizer passcode. Names alone grant nothing — the 6-digit code is
// the credential and is verified server-side per request. Rate-limited to
// keep enumeration pointless.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, rateLimit } from "@/lib/tournament/api";

type RouteParams = { params: Promise<{ eventId: string }> };

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  if (!rateLimit(clientKey(req, "staff:names"), 60, 60_000)) {
    return fail("Too many requests — slow down a little.", 429);
  }
  try {
    const event = await db.event.findUnique({ where: { id: eventId }, select: { id: true } });
    if (!event) return fail("Event not found.", 404);

    const staff = await db.staffMember.findMany({
      where: { eventId, active: true },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, role: true, canEnterScores: true },
    });
    return ok({
      staff: staff.map((s) => ({
        id: s.id,
        name: s.name,
        role: s.role,
        // Capability flag (not a secret): labels score runners in pickers.
        canEnterScores: s.role === "ORGANIZER" || s.canEnterScores,
      })),
    });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[staff:names]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
