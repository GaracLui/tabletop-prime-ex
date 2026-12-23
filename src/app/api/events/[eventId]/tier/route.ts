// POST /api/events/[eventId]/tier — OPERATOR-ONLY Pro tier grant (PROD-001).
//
// The honest upgrade path while checkout doesn't exist: after handling
// payment out-of-band, the operator flips an event's tier with the
// TIER_GRANT_TOKEN secret (src/lib/tier-config.ts). Nothing else may write
// Event.tier — not the create body, not PATCH — so a client can never
// self-unlock. Unset token → 404 (feature off, probing learns nothing);
// wrong token → 403. Every call is rate-limited like the other mutators.
//
// Body: { "tier": "pro" | "free" } — "free" is also the revoke path, so an
// operator can undo a mistaken grant. The response returns the refreshed
// event summary so the operator's dashboard can show the new state.

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, rateLimit, readJson } from "@/lib/tournament/api";
import { serializeEventSummary } from "@/lib/tournament/serialize";
import { tierGrantTokenServer } from "@/lib/tier-config";
import { asEventTier } from "@/lib/tiers";

type RouteParams = { params: Promise<{ eventId: string }> };

const grantSchema = z.object({
  tier: z.enum(["free", "pro"]),
});

export async function POST(req: NextRequest, { params }: RouteParams) {
  if (!rateLimit(clientKey(req, "tier:grant"), 20)) {
    return fail("Too many requests — try again in a minute.", 429, undefined, "RATE_LIMITED");
  }

  const secret = tierGrantTokenServer();
  if (!secret) return fail("Not found.", 404);
  const provided = req.headers.get("x-tier-grant-token")?.trim();
  if (!provided || provided !== secret) {
    return fail("Tier grant token is not valid.", 403, undefined, "TIER_GRANT_INVALID");
  }

  const { eventId } = await params;
  let body: unknown;
  try {
    body = await readJson(req);
  } catch {
    return fail("Invalid JSON body.", 400);
  }
  const parsed = grantSchema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }

  try {
    const event = await db.event.findUnique({ where: { id: eventId }, include: { players: { select: { checkedIn: true, dropped: true } } } });
    if (!event) return fail("Event not found.", 404);

    // Coercing through asEventTier keeps the column value canonical even if a
    // future body grows more options (fail-closed to "free" for junk).
    const tier = asEventTier(parsed.data.tier);
    const updated = await db.event.update({
      where: { id: eventId },
      data: { tier },
      include: { players: { select: { checkedIn: true, dropped: true } } },
    });
    return ok(serializeEventSummary(updated));
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[tier:grant]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
