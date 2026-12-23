// POST /api/owner/rebind — pull events from ANOTHER device key into this one.
//
// R106 — the cross-device merge half of the ownership layer. R104's import
// makes a new device ADOPT the old key (one identity, exported pocket format
// in src/lib/owner-recovery.ts) — but an organizer who already created events
// on the new device ends up split across two identities: adopting the old key
// orphans the new device's own events. Rebind is the missing direction:
//
//   present the OTHER key as proof (body.previousKey, raw — the pocket
//   envelope is a UI concern and stays parsed client-side) + this device's
//   usual x-owner-key as the destination → every event stamped with the
//   other key's hash is re-stamped with THIS device's hash in one
//   conditional updateMany. No copies, no shared ownership — the other
//   device's "Your events" empties by design, and moving back means doing
//   the same from that device. Both halves of that trade are stated in the
//   UI copy and the /help FAQ.
//
// Security posture mirrors the rest of the layer:
// - the previous key is required IN FULL (hashing is deterministic; knowing
//   it IS the authority — same rationale as the x-owner-key header, see
//   auth.ts. Probing "does a key own events?" costs a full valid key);
// - the move is a single conditional updateMany on ownerKeyHash — a race
//   with claim/creation still lands exactly one final state;
// - rate-limited per IP (rare administrative action, claim-route budget);
// - the raw keys are never stored — only their SHA-256 hashes touch the DB.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { PayloadTooLargeError, clientKey, fail, ok, rateLimit, readJson } from "@/lib/tournament/api";
import { hashOwnerKey, resolveOwnerKeyHash } from "@/lib/tournament/auth";
import { isValidOwnerKey } from "@/lib/owner-recovery";
import { bumpOrganizerActivity, bumpUsage } from "@/lib/usage";

export async function POST(req: NextRequest) {
  if (!rateLimit(clientKey(req, "owner:rebind"), 20)) {
    return fail("Too many requests — wait a minute and try again.", 429, undefined, "RATE_LIMITED");
  }

  // Destination identity: the calling device's key (same rule as claim).
  const ownerHash = resolveOwnerKeyHash(req);
  if (!ownerHash) {
    return fail(
      "This device has no organizer identity — reload the page so a device key can be created.",
      422,
      undefined,
      "OWNER_KEY_REQUIRED"
    );
  }

  let body: unknown;
  try {
    // The body is ONE key (≤128 chars) — 1 KB is generous headroom for JSON.
    body = await readJson(req, 1024);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }

  const previousKey = (body as { previousKey?: unknown } | null)?.previousKey;
  if (typeof previousKey !== "string" || !isValidOwnerKey(previousKey)) {
    return fail(
      "That doesn't look like a device key — it must be 16–128 characters of letters, digits, dashes or underscores.",
      422,
      undefined,
      "PREVIOUS_KEY_INVALID"
    );
  }
  // Validation + hashing stay outside the DB guard; the count/updateMany and
  // their fail-open telemetry are what can hit the database.
  try {
    return await rebindBody(ownerHash, previousKey);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[owner:rebind]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function rebindBody(ownerHash: string, previousKey: string) {
  const previousHash = hashOwnerKey(previousKey);

  // Same key presented twice: honest no-op, not an error and not a move.
  if (previousHash === ownerHash) {
    return ok({ same: true, merged: 0 });
  }

  // Only events actually owned by the previous key move — unclaimed (legacy)
  // events are NOT pulled in (they're visible to every device already, and
  // claiming them stays a deliberate per-event action with its own guards).
  const owned = await db.event.count({ where: { ownerKeyHash: previousHash } });
  if (owned === 0) {
    // Demand signal for "pasted the wrong key" — mirrors recovery_import_empty.
    await bumpUsage("owner_rebind_empty");
    return fail(
      "That key doesn't own any events. Double-check you pasted the other device's key.",
      404,
      undefined,
      "REBIND_NO_EVENTS"
    );
  }

  const moved = await db.event.updateMany({
    where: { ownerKeyHash: previousHash },
    data: { ownerKeyHash: ownerHash },
  });

  // Fail-open telemetry, only after the move succeeded (usage.ts contract).
  await bumpUsage("owner_rebind");
  await bumpUsage("owner_rebind_events", { n: moved.count });
  await bumpOrganizerActivity(ownerHash);

  return ok({ merged: moved.count, same: false });
}
