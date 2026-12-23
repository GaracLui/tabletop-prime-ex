// POST /api/events/[eventId]/staff/verify — staff sign-in check.
//
// The lock screen and the judge-queue sign-in dialog ask the server "does
// this name + code match an active staff member?" before the client stores
// the identity for the session. Read-only: nothing is stored server-side.
// Failures are rate-limited per event+IP like the organizer passcode.

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, rateBudgetExhausted, rateLimit, PayloadTooLargeError, readJson } from "@/lib/tournament/api";
import { verifyPasscode } from "@/lib/tournament/auth";

type RouteParams = { params: Promise<{ eventId: string }> };

const bodySchema = z.object({
  staffId: z.string().min(1),
  code: z.string().min(1).max(16),
});

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;

  const failKey = clientKey(req, `staff-verify-fail:${eventId}`);
  // R48: peek BEFORE the DB+scrypt work — same early-reject rationale as the
  // other auth surfaces (over-budget guesses are cheap to refuse).
  if (rateBudgetExhausted(failKey, 10)) {
    return fail("Too many attempts — wait a minute and try again.", 429, undefined, "STAFF_RATE_LIMITED");
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return fail("Validation failed.", 422, ["staffId and code are required."]);

  try {
    const member = await db.staffMember.findFirst({
      where: { id: parsed.data.staffId, eventId, active: true },
      select: { id: true, name: true, role: true, codeHash: true, canEnterScores: true },
    });
    if (member && verifyPasscode(parsed.data.code, member.codeHash)) {
      return ok({
        valid: true,
        name: member.name,
        role: member.role,
        // Capability flag rides the sign-in result so the device knows whether
        // the scoring tab should offer entry (the server re-checks per request).
        canEnterScores: member.role === "ORGANIZER" || member.canEnterScores,
      });
    }

    if (!rateLimit(failKey, 10, 60_000)) {
      return fail("Too many attempts — wait a minute and try again.", 429, undefined, "STAFF_RATE_LIMITED");
    }
    return fail("That staff code is not valid.", 401, undefined, "STAFF_AUTH_INVALID");
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[staff:verify]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
