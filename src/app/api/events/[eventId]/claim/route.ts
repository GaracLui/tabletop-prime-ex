// POST /api/events/[eventId]/claim — adopt an event onto this device.
//
// The account layer's migration path: events created before the ownership
// layer (and events whose organizer never claimed them) show a claim banner
// in the workspace. Claiming stamps the calling device's owner key so the
// event stops being listed on every browser and its deletion stops being
// open. Guards:
// - a valid x-owner-key is required (the client always sends one);
// - unclaimed + protected → the organizer passcode/staff code must unlock
//   first (claiming IS a mutation);
// - unclaimed + unprotected → open, first-come (unprotected events are
//   honor-system by design — documented in auth.ts);
// - already claimed by another device → 409 EVENT_ALREADY_CLAIMED;
//   same device → idempotent 200.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, rateLimit } from "@/lib/tournament/api";
import { requireOrganizer, resolveOwnerKeyHash } from "@/lib/tournament/auth";

type RouteParams = { params: Promise<{ eventId: string }> };

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  if (!rateLimit(clientKey(req, `claim:${eventId}`), 20, 60_000)) {
    return fail("Too many requests — wait a minute and try again.", 429, undefined, "RATE_LIMITED");
  }

  const ownerHash = resolveOwnerKeyHash(req);
  if (!ownerHash) {
    return fail(
      "This device has no organizer identity — reload the page so a device key can be created.",
      422,
      undefined,
      "OWNER_KEY_REQUIRED"
    );
  }

  try {
    const event = await db.event.findUnique({
      where: { id: eventId },
      select: { passcodeHash: true, ownerKeyHash: true },
    });
    if (!event) return fail("Event not found.", 404);

    // Idempotent re-claim by the owning device is fine (no-op).
    if (event.ownerKeyHash === ownerHash) {
      return ok({ claimed: true, already: true });
    }
    if (event.ownerKeyHash) {
      return fail(
        "This event is already claimed by another organizer device.",
        409,
        undefined,
        "EVENT_ALREADY_CLAIMED"
      );
    }

    // Unclaimed + protected: claiming needs the passcode (or an ORGANIZER
    // staff code) — same gate as every other mutation on the event.
    const denied = await requireOrganizer(req, { id: eventId, passcodeHash: event.passcodeHash });
    if (denied) return denied;

    // R92: conditional write — two devices racing "first-come" used to both
    // see null and both write (last write wins, the loser believing it owns
    // the event). updateMany only lands while the event is still unclaimed.
    const claimed = await db.event.updateMany({
      where: { id: eventId, ownerKeyHash: null },
      data: { ownerKeyHash: ownerHash },
    });
    if (claimed.count === 0) {
      // Lost a race: either another device claimed it, or OUR earlier claim
      // just landed (double-tap) — same device stays an idempotent 200.
      const now = await db.event.findUnique({ where: { id: eventId }, select: { ownerKeyHash: true } });
      if (now?.ownerKeyHash === ownerHash) return ok({ claimed: true, already: true });
      return fail("This event is already claimed by another organizer device.", 409, undefined, "EVENT_ALREADY_CLAIMED");
    }
    return ok({ claimed: true, already: false }, 201);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[event:claim]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
