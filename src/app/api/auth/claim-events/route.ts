// POST /api/auth/claim-events — link this device's events to the signed-in
// organizer account (PROD-002).
//
// The migration path for the anonymous-first flow: an organizer who ran
// three league nights on one phone creates an account (maybe from a laptop),
// imports their recovery key there, and this endpoint links every event the
// DEVICE owns to the ACCOUNT — after which "Your events" shows the whole
// league history on every signed-in device. Only events whose ownerKeyHash
// matches the CALLING device are linked, so this can never claim someone
// else's events, and only UNLINKED events are touched (idempotent — a
// second call re-links nothing and reports 0).

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, rateLimit } from "@/lib/tournament/api";
import { resolveOwnerKeyHash } from "@/lib/tournament/auth";
import { accountsConfigured, resolveSessionAccount } from "@/lib/organizer-auth";

export async function POST(req: NextRequest) {
  if (!accountsConfigured()) {
    return fail("Organizer accounts are not configured on this deployment.", 503, undefined, "AUTH_DISABLED");
  }
  if (!rateLimit(clientKey(req, "auth:claim"), 10)) {
    return fail("Too many requests — try again in a minute.", 429, undefined, "RATE_LIMITED");
  }

  // Deploy hardening: both DB touches (session lookup + bulk link) were
  // unguarded — same empty-body-500 incident signature as GET /api/events.
  try {
    const account = await resolveSessionAccount(req);
    if (!account) {
      return fail("Sign in to link this device's events to your account.", 401, undefined, "AUTH_REQUIRED");
    }

    const ownerHash = resolveOwnerKeyHash(req);
    if (!ownerHash) {
      return fail("This device has no owner key to link.", 400, undefined, "OWNER_KEY_MISSING");
    }

    // Bulk link, scoped to the calling device's own events.
    const result = await db.event.updateMany({
      where: { ownerKeyHash: ownerHash, organizerAccountId: null },
      data: { organizerAccountId: account.id },
    });
    return ok({ linked: result.count });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[auth:claim]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
