// POST /api/events/[eventId]/players — add player(s): single, bulk, or demo seed

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, PayloadTooLargeError, rateLimit, readJson } from "@/lib/tournament/api";
import { requireOrganizer } from "@/lib/tournament/auth";
import { serializePlayer } from "@/lib/tournament/serialize";
import { asEventTier, batchFitsPlan, playerLimitFor, slotsLeftFor } from "@/lib/tiers";
import { tierEnforcementServer } from "@/lib/tier-config";
import { bumpUsage } from "@/lib/usage";
import { DEMO_NAMES } from "@/lib/demo-names";

type RouteParams = { params: Promise<{ eventId: string }> };

const addSchema = z.union([
  z.object({
    name: z.string().trim().min(1, "Player name is required.").max(40),
    // R71 groups/pools ("llaves"): optional free-form label. Trimmed, capped,
    // empty string normalizes to null (the open pool).
    group: z.string().trim().max(40).optional(),
  }),
  z.object({
    names: z.array(z.string().trim().min(1).max(40)).min(1, "Provide at least one name.").max(100),
    group: z.string().trim().max(40).optional(),
  }),
  z.object({ demo: z.literal(true).optional(), count: z.coerce.number().int().min(1).max(24).optional() }),
]);

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  if (!rateLimit(clientKey(req, "players:add"), 60)) {
    return fail("Too many requests — try again in a minute.", 429);
  }
  try {
    return await addPlayersBody(req, eventId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[players:add]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function addPlayersBody(req: NextRequest, eventId: string) {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { id: true, status: true, passcodeHash: true, tier: true } });
  if (!event) return fail("Event not found.", 404);
  const denied = await requireOrganizer(req, event);
  if (denied) return denied;
  if (event.status === "FINISHED") return fail("This event has finished — the roster is closed.", 409, undefined, "ROSTER_CLOSED");

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }

  const parsed = addSchema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }

  let names: string[];
  if ("names" in parsed.data) {
    names = parsed.data.names;
  } else if ("name" in parsed.data && typeof parsed.data.name === "string") {
    names = [parsed.data.name];
  } else {
    const count = "count" in parsed.data ? parsed.data.count : undefined;
    names = DEMO_NAMES.slice(0, count ?? 12);
  }

  // Normalize + dedupe within the batch.
  const cleaned = names.map((n) => n.replace(/\s+/g, " ").trim()).filter(Boolean);
  const batchUnique = [...new Set(cleaned.map((n) => n.toLowerCase()))]
    .map((lower) => cleaned.find((n) => n.toLowerCase() === lower)!);

  // Reject names already present (case-insensitive) — honest 409, not silent skip.
  const existing = await db.player.findMany({ where: { eventId }, select: { name: true } });
  const existingLower = new Set(existing.map((p) => (p.name ?? "").toLowerCase()));
  const clashes = batchUnique.filter((n) => existingLower.has(n.toLowerCase()));
  if (clashes.length > 0) {
    return fail(
      `Already on the roster: ${clashes.slice(0, 5).join(", ")}${clashes.length > 5 ? "…" : ""}`,
      409,
      undefined,
      "PLAYER_NAME_TAKEN"
    );
  }

  // Plan ceiling (PROD-001, tier-aware; was the R101 free-only hard gate →
  // R102 mode-aware). The event's own tier picks the limit — free 32, Pro
  // 128 (operator-granted, never client-settable). "block" keeps the honest
  // 403; "allow" (the pre-checkout default) lets the add through but records
  // EVERY breached slot in the player_cap_breach usage metric — the demand
  // signal Phase 2 pricing rides on. The API is the only place the mode is
  // decided; the client mirrors it for UX only.
  const tier = asEventTier(event.tier);
  const limit = playerLimitFor(tier);
  if (!batchFitsPlan(tier, existing.length, batchUnique.length)) {
    if (tierEnforcementServer() === "block") {
      const left = slotsLeftFor(tier, existing.length);
      return fail(
        tier === "pro"
          ? `Pro plan holds up to ${limit} players — roster at ${existing.length}, batch of ${batchUnique.length}. Split the batch, drop players, or contact the operator to raise the cap.`
          : `Free plan holds up to ${limit} players — roster at ${existing.length}, ${left} free spot${left === 1 ? "" : "s"}, batch of ${batchUnique.length}. Split the batch, drop players, or wait for Pro.`,
        403,
        undefined,
        "TIER_PLAYER_LIMIT"
      );
    }
    await bumpUsage("player_cap_breach", {
      n: batchUnique.length - slotsLeftFor(tier, existing.length),
    });
  }

  const created = await db.$transaction(
    batchUnique.map((name) =>
      db.player.create({
        data: {
          name,
          eventId,
          // Optional pool label for the batch (R71). Demo seed stays ungrouped.
          ...("group" in parsed.data && {
            group: (parsed.data as { group?: string }).group?.trim() || null,
          }),
        },
      })
    )
  );

  return ok(created.map(serializePlayer), 201);
}
