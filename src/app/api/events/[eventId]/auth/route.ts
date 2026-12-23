// POST /api/events/[eventId]/auth — verify an organizer passcode.
// Used by the workspace lock screen: the client asks "does this passcode
// unlock the event?" before storing it for this session. Failures are
// rate-limited per event+IP. Read-only: never stores anything server-side.
// Multi-organizer: an active ORGANIZER-role staff member's personal code
// also verifies — co-organizers unlock with their own credential.

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, rateBudgetExhausted, rateLimit, PayloadTooLargeError, readJson } from "@/lib/tournament/api";
import { verifyPasscode } from "@/lib/tournament/auth";

type RouteParams = { params: Promise<{ eventId: string }> };

const bodySchema = z.object({ passcode: z.string().min(1).max(64) });

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    const event = await db.event.findUnique({ where: { id: eventId }, select: { passcodeHash: true } });
    if (!event) return fail("Event not found.", 404);

    if (!event.passcodeHash) return ok({ valid: true, protected: false });

    const failKey = clientKey(req, `auth-verify-fail:${eventId}`);
    // R48: peek BEFORE the scrypt work — an exhausted budget is answered
    // without any hash computation (flood ≠ hash-DoS).
    if (rateBudgetExhausted(failKey, 10)) {
      return fail("Too many attempts — wait a minute and try again.", 429, undefined, "ORGANIZER_RATE_LIMITED");
    }

    let body: unknown;
    try {
      body = await readJson(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
      return fail("Invalid JSON body.", 400);
    }
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) return fail("Validation failed.", 422, ["passcode: required"]);

    if (verifyPasscode(parsed.data.passcode, event.passcodeHash)) {
      return ok({ valid: true, protected: true });
    }
    // Staff fallback: active ORGANIZER-role members' codes unlock the event.
    const organizers = await db.staffMember.findMany({
      where: { eventId, active: true, role: "ORGANIZER" },
      select: { codeHash: true },
    });
    for (const member of organizers) {
      if (verifyPasscode(parsed.data.passcode, member.codeHash)) {
        return ok({ valid: true, protected: true });
      }
    }

    // Only FAILED verifications consume the brute-force budget; a correct
    // passcode on the first try must never be throttled behind failures.
    if (!rateLimit(failKey, 10, 60_000)) {
      return fail("Too many attempts — wait a minute and try again.", 429, undefined, "ORGANIZER_RATE_LIMITED");
    }
    return fail("That passcode is not correct.", 401, undefined, "ORGANIZER_AUTH_INVALID");
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[event:auth]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
