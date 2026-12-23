// PATCH  /api/events/[eventId]/players/[playerId] — rename, check-in toggle, drop
// DELETE /api/events/[eventId]/players/[playerId] — remove player (with integrity guards)

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { fail, ok, PayloadTooLargeError, readJson } from "@/lib/tournament/api";
import { requireOrganizer } from "@/lib/tournament/auth";
import { serializePlayer } from "@/lib/tournament/serialize";

type RouteParams = { params: Promise<{ eventId: string; playerId: string }> };

const patchSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  checkedIn: z.boolean().optional(),
  dropped: z.boolean().optional(),
  // R71 groups/pools ("llaves"): move the player to a pool ("A", "Zona 1", …)
  // or out of one (null). Free-form, trimmed, max 40 — same cap as the name.
  // Past tables keep their results; the next seating respects the new pool.
  group: z.string().trim().max(40).nullable().optional(),
});

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { eventId, playerId } = await params;
  try {
    return await patchPlayer(req, eventId, playerId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[player:patch]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function patchPlayer(req: NextRequest, eventId: string, playerId: string) {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { id: true, passcodeHash: true } });
  if (!event) return fail("Event not found.", 404);
  const denied = await requireOrganizer(req, event);
  if (denied) return denied;

  const player = await db.player.findFirst({ where: { id: playerId, eventId } });
  if (!player) return fail("Player not found in this event.", 404);

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }
  const b = parsed.data;

  if (b.name !== undefined) {
    // SQLite has no case-insensitive filters — compare in JS (event rosters are small).
    const others = await db.player.findMany({ where: { eventId, id: { not: playerId } }, select: { name: true } });
    const newName = b.name;
    const clash = others.find((p) => (p.name ?? "").toLowerCase() === newName.toLowerCase());
    if (clash) return fail(`Another player is already named "${clash.name}".`, 409, undefined, "PLAYER_NAME_TAKEN");
  }

  const updated = await db.player.update({
    where: { id: playerId },
    data: {
      ...(b.name !== undefined && { name: b.name }),
      ...(b.checkedIn !== undefined && { checkedIn: b.checkedIn }),
      ...(b.dropped !== undefined && { dropped: b.dropped }),
      ...(b.group !== undefined && { group: b.group || null }),
    },
  });

  return ok(serializePlayer(updated));
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { eventId, playerId } = await params;
  try {
    return await deletePlayer(req, eventId, playerId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[player:delete]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function deletePlayer(req: NextRequest, eventId: string, playerId: string) {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { id: true, passcodeHash: true } });
  if (!event) return fail("Event not found.", 404);
  const denied = await requireOrganizer(req, event);
  if (denied) return denied;

  const player = await db.player.findFirst({ where: { id: playerId, eventId } });
  if (!player) return fail("Player not found in this event.", 404);

  // Integrity guard: cannot remove a player with recorded results.
  const scoredPairing = await db.pairing.findFirst({
    where: { eventId, playerIdsJson: { contains: playerId } },
  });
  if (scoredPairing) {
    return fail(
      "This player is seated in a paired round. Drop them instead (keeps results intact), or unpair the round first.",
      409,
      undefined,
      "PLAYER_SEATED_DELETE_BLOCKED"
    );
  }

  await db.player.delete({ where: { id: playerId } });
  return ok({ deleted: true });
}
