// POST /api/events/[eventId]/lifecycle — status transitions with honest guards
// DRAFT → CHECK_IN → ACTIVE → FINISHED (reopen FINISHED → ACTIVE allowed)

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { fail, ok, PayloadTooLargeError, readJson } from "@/lib/tournament/api";
import { requireOrganizer } from "@/lib/tournament/auth";

type RouteParams = { params: Promise<{ eventId: string }> };

const schema = z.object({ status: z.enum(["DRAFT", "CHECK_IN", "ACTIVE", "FINISHED"]) });

const VALID: Record<string, string[]> = {
  DRAFT: ["CHECK_IN", "ACTIVE"],
  CHECK_IN: ["ACTIVE", "DRAFT"],
  ACTIVE: ["FINISHED", "CHECK_IN"],
  FINISHED: ["ACTIVE"],
};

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
    if (!parsed.success) return fail("Unknown status.", 422, undefined, "VALIDATION");
    const next = parsed.data.status;

    if (!VALID[event.status]?.includes(next)) {
      return fail(`Cannot move from ${event.status} to ${next}.`, 409, undefined, "LIFECYCLE_INVALID_TRANSITION");
    }

    if (next === "ACTIVE") {
      const available = await db.player.count({ where: { eventId, checkedIn: true, dropped: false } });
      if (available < 2) {
        return fail("Check in at least 2 players before starting the event.", 409, undefined, "CHECKIN_TOO_FEW");
      }
    }

    if (next === "FINISHED") {
      const unresolved = await db.tableScore.count({
        where: { eventId, state: { in: ["PENDING_CONFIRM", "DISPUTED"] } },
      });
      if (unresolved > 0) {
        return fail(
          `${unresolved} table ${unresolved === 1 ? "score is" : "scores are"} still pending or disputed. Confirm everything before finishing.`,
          409,
          undefined,
          "FINISH_UNRESOLVED_SCORES"
        );
      }
    }

    const updated = await db.event.update({
      where: { id: eventId },
      // Leaving ACTIVE ends the round clock in EVERY direction — finishing
      // clears it (a FINISHED event must not tick) and stepping back to
      // CHECK_IN clears it too, or the venue screens keep counting down a
      // round that is no longer in play (R92: only the FINISHED path did
      // this; ACTIVE→CHECK_IN leaked a live countdown). Transitions INTO
      // ACTIVE can never carry a clock (only pairing/timer set one, both
      // require ACTIVE), so clearing on every non-ACTIVE target is safe.
      data: { status: next, ...(next !== "ACTIVE" && { roundStartedAt: null, roundDurationMin: null }) },
    });
    return ok({ status: updated.status });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[event:lifecycle]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
