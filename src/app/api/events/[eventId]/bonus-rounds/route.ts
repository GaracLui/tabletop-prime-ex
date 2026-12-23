// POST   /api/events/[eventId]/bonus-rounds — create a labeled side round
//        (playoff / consolation / late arrivals) for a SUBSET of players.
// DELETE /api/events/[eventId]/bonus-rounds?round=N — remove an unscored bonus round.
//
// Mirrors the original repo's BonusRound model: label + player subset + optional
// table-size override, numbered after the regular schedule (totalRounds+1, +2…),
// never advancing currentRound. Scores count toward standings like any table.

import { NextRequest } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { fail, ok, fetchStandingsScores, PayloadTooLargeError, readJson } from "@/lib/tournament/api";
import { requireOrganizer } from "@/lib/tournament/auth";
import { assignGroupTables, buildHistory } from "@/lib/tournament/engine";
import { applyByeAwards, buildByeAverages, computeStandings, rescorePlacements } from "@/lib/tournament/scoring";
import { effectiveByeMode, parseScoringRules, type ByeAwardMode, type Placement } from "@/lib/tournament/types";

type RouteParams = { params: Promise<{ eventId: string }> };

const createSchema = z
  .object({
    label: z.string().trim().min(1, "Give the bonus round a name.").max(48),
    playerIds: z.array(z.string().min(1)).min(2, "Pick at least 2 players.").max(200),
    format: z.enum(["SWISS", "ROUND_ROBIN"]).default("SWISS"),
    /** Exhibition rounds are scored and recorded but never touch standings. */
    countsTowardStandings: z.boolean().default(true),
    /** Optional per-round table-size override (both bounds together). */
    minPerTable: z.coerce.number().int().min(2).max(12).optional(),
    maxPerTable: z.coerce.number().int().min(2).max(12).optional(),
    /** Optional per-round BYE consolation override (subset leftovers). */
    byePoints: z.coerce.number().int().min(0).max(100).optional(),
    /** Optional per-round BYE award mode override (omitted = event default). */
    byeAwardMode: z.enum(["fixed", "average"]).optional(),
  })
  .refine((b) => b.minPerTable === undefined || b.maxPerTable === undefined || b.maxPerTable >= b.minPerTable, {
    message: "Max table size must be ≥ min table size.",
  })
  .refine((b) => !(b.byeAwardMode === "average" && b.byePoints !== undefined), {
    message: "BYE points apply only in fixed mode — drop them when awarding averages.",
  })
  .refine((b) => new Set(b.playerIds).size === b.playerIds.length, {
    message: "Each player can only be seated once.",
  });

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    return await bonusRoundBody(req, eventId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[bonus-rounds:post]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function bonusRoundBody(req: NextRequest, eventId: string) {
  const event = await db.event.findUnique({ where: { id: eventId } });
  if (!event) return fail("Event not found.", 404);
  const denied = await requireOrganizer(req, event);
  if (denied) return denied;
  if (event.status === "DRAFT") {
    return fail("Move the event to CHECK IN or ACTIVE before creating a bonus round.", 409, undefined, "BONUS_NEEDS_ACTIVE");
  }
  if (event.status === "FINISHED") {
    return fail("This event has finished — reopen it to add a bonus round.", 409, undefined, "BONUS_EVENT_FINISHED");
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => i.message));
  }
  const { label, playerIds, format, countsTowardStandings } = parsed.data;

  if (parsed.data.minPerTable !== undefined && parsed.data.maxPerTable === undefined) {
    return fail("Provide both min and max table sizes for the override.", 422, undefined, "TABLE_OVERRIDE_INCOMPLETE");
  }
  if (parsed.data.minPerTable === undefined && parsed.data.maxPerTable !== undefined) {
    return fail("Provide both min and max table sizes for the override.", 422, undefined, "TABLE_OVERRIDE_INCOMPLETE");
  }
  const minPerTable = parsed.data.minPerTable ?? event.minPlayersPerTable;
  const maxPerTable = parsed.data.maxPerTable ?? event.maxPlayersPerTable;

  // Fail-closed subset validation: every picked player must exist here and be
  // checked in and not dropped — no silent skips.
  const picked = await db.player.findMany({ where: { id: { in: playerIds }, eventId } });
  const pickedById = new Map(picked.map((p) => [p.id, p]));
  const invalid: string[] = [];
  for (const id of playerIds) {
    const p = pickedById.get(id);
    if (!p) invalid.push("A picked player does not belong to this event.");
    else if (p.dropped) invalid.push("A picked player has dropped out of the event.");
    else if (!p.checkedIn) invalid.push("A picked player has not checked in.");
  }
  if (invalid.length > 0) {
    return fail("Some picked players can't be seated.", 422, [...new Set(invalid)].slice(0, 4), "BONUS_PLAYERS_INVALID");
  }

  // Numbering: always AFTER the highest existing round number (regular or
  // bonus) so it can never collide. The old formula (totalRounds + bonusCount
  // + 1) assumed bonus rounds are contiguous — deleting a lower-numbered one
  // (explicitly supported) made every subsequent create compute an existing
  // number and die on the unique constraint with a raw 500 (R92).
  const maxRound = await db.round.aggregate({ where: { eventId }, _max: { number: true } });
  const nextBonusNumber = Math.max(event.totalRounds, maxRound._max.number ?? 0) + 1;

  // Rematch history across ALL rounds (regular + bonus) — social-golfer honesty.
  const pastPairings = await db.pairing.findMany({
    where: { eventId },
    select: { playerIdsJson: true },
  });
  const pastTables = pastPairings
    .map((p) => {
      try {
        const ids = JSON.parse(p.playerIdsJson);
        return Array.isArray(ids) ? { playerIds: ids as string[] } : null;
      } catch {
        return null;
      }
    })
    .filter((t): t is { playerIds: string[] } => t !== null);
  const history = buildHistory(pastTables);

  // Swiss seeding inside the subset from LOCKED standings — exhibition rounds
  // never seed anything (they don't count, so they must not order tables).
  const rules = parseScoringRules(event.scoringRulesJson);
  // Per-round effective BYE award mode for honest seeding with average BYEs.
  const priorRounds = await db.round.findMany({
    where: { eventId, number: { lt: nextBonusNumber } },
    select: { number: true, byeAwardModeOverride: true },
  });
  const byeModeByRound = new Map(priorRounds.map((r) => [r.number, effectiveByeMode(r.byeAwardModeOverride, rules)]));
  const allPlayers = await db.player.findMany({ where: { eventId, dropped: false } });
  const lockedScores = await fetchStandingsScores(eventId);
  const standings = computeStandings(
    allPlayers.map((p) => ({ id: p.id, name: p.name })),
    lockedScores.map((s) => ({
      state: s.state,
      placements: parsePlacements(s.placementsJson),
      byeMode: byeModeByRound.get(s.round),
    })),
    rules
  );
  const standingsOrder = standings.map((s) => s.playerId);
  const standingsPoints = Object.fromEntries(standings.map((s) => [s.playerId, s.points]));
  // R73: shared-rank map — sequential swaps stay inside tied groups (see
  // engine.ts; the same "straight down the standings" rule as regular rounds).
  const standingsRank = Object.fromEntries(standings.map((s) => [s.playerId, s.rank]));

  let seating;
  try {
    // R71 groups/pools: a bonus round honors the same pools as regular
    // rounds — each label seats within itself (an exhibition round mixing
    // pools would break the "own podium" promise the roster makes).
    seating = assignGroupTables({
      playerIds,
      groupBy: Object.fromEntries(picked.map((p) => [p.id, p.group ?? ""])),
      roundNumber: nextBonusNumber,
      format,
      minPerTable,
      maxPerTable,
      standingsOrder: format === "SWISS" ? standingsOrder : undefined,
      standingsPoints,
      standingsRank,
      history,
      seed: `${event.id}:bonus`,
    });
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Bonus round pairing failed.", 409, undefined, "BONUS_PAIRING_CONFLICT");
  }

  // Subset leftovers get BYEs, auto-LOCKED (same modes as regular rounds:
  // fixed consolation or the holder's live average across locked rounds).
  let responseByePoints: number | null = null;
  let round;
  try {
    round = await db.$transaction(async (tx) => {
    const created = await tx.round.create({
      data: {
        eventId,
        number: nextBonusNumber,
        format,
        isBonus: true,
        label,
        countsTowardStandings,
        ...(parsed.data.minPerTable !== undefined && parsed.data.maxPerTable !== undefined && {
          minPerTableOverride: minPerTable,
          maxPerTableOverride: maxPerTable,
        }),
        ...(parsed.data.byePoints !== undefined && { byePointsOverride: parsed.data.byePoints }),
        ...(parsed.data.byeAwardMode !== undefined && { byeAwardModeOverride: parsed.data.byeAwardMode }),
      },
    });

    for (const table of seating.tables) {
      await tx.pairing.create({
        data: {
          roundId: created.id,
          eventId,
          tableNumber: table.tableNumber,
          playerIdsJson: JSON.stringify(table.playerIds),
        },
      });
    }

    // Subset leftovers get BYEs, auto-LOCKED (same modes as regular rounds:
    // fixed consolation or the holder's live average across locked rounds).
    if (seating.byes.length > 0) {
      const byeMode: ByeAwardMode = effectiveByeMode(parsed.data.byeAwardMode, rules);
      let awards: Map<string, number>;
      let note: string;
      if (byeMode === "average") {
        const rescored = lockedScores.map((s) => ({
          state: s.state,
          placements: rescorePlacements(parsePlacements(s.placementsJson), rules),
        }));
        awards = buildByeAverages(rescored);
        note = "BYE — average of locked rounds (updates live, bonus round).";
      } else {
        const byePoints = parsed.data.byePoints ?? rules.byePoints;
        responseByePoints = byePoints;
        awards = new Map(seating.byes.map((id) => [id, byePoints]));
        note = "BYE — automatic consolation points (bonus round).";
      }
      const byePairing = await tx.pairing.create({
        data: {
          roundId: created.id,
          eventId,
          tableNumber: 0,
          playerIdsJson: JSON.stringify(seating.byes),
        },
      });
      const byePlacements: Placement[] = applyByeAwards(
        seating.byes.map((playerId) => ({
          playerId,
          placement: 0,
          gamePoints: 0,
          bonus: 0,
          tiebreakPoints: 0,
          basePoints: 0,
          total: 0,
        })),
        awards
      );
      await tx.tableScore.create({
        data: {
          pairingId: byePairing.id,
          eventId,
          tableNumber: 0,
          round: nextBonusNumber,
          state: "LOCKED",
          placementsJson: JSON.stringify(byePlacements),
          note,
        },
      });
    }

    // Bonus rounds never advance currentRound, but a CHECK-IN event is clearly underway.
    if (event.status === "CHECK_IN") {
      await tx.event.update({ where: { id: eventId }, data: { status: "ACTIVE" } });
    }

      return created;
    });
  } catch (err) {
    // Two organizers clicking at once can race the same number even with the
    // max-based formula — answer an honest 409, never a raw 500.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return fail("That bonus round was just created from another device — refresh to see it.", 409, undefined, "BONUS_ROUND_EXISTS");
    }
    throw err;
  }

  return ok(
    {
      roundId: round.id,
      roundNumber: nextBonusNumber,
      label,
      countsTowardStandings,
      tables: seating.tables.length,
      byes: seating.byes.length,
      rematchCount: seating.rematchCount,
      byeAwardMode: effectiveByeMode(parsed.data.byeAwardMode, rules),
      // null in average mode — each holder's award is their own.
      byePoints: responseByePoints,
    },
    201
  );
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  const roundNumber = Number(new URL(req.url).searchParams.get("round"));
  try {
    return await removeBonusRoundBody(req, eventId, roundNumber);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[bonus-rounds:delete]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function removeBonusRoundBody(req: NextRequest, eventId: string, roundNumber: number) {
  const event = await db.event.findUnique({ where: { id: eventId } });
  if (!event) return fail("Event not found.", 404);

  const denied = await requireOrganizer(req, event);
  if (denied) return denied;

  if (!Number.isInteger(roundNumber) || roundNumber < 1) {
    return fail("Query parameter ?round=N is required.", 400);
  }

  const round = await db.round.findUnique({
    where: { eventId_number: { eventId, number: roundNumber } },
    include: { pairings: { include: { score: true } } },
  });
  if (!round) return fail("Round not found.", 404);
  if (!round.isBonus) {
    return fail("That's a regular round — unpair it from the round card instead.", 409, undefined, "BONUS_NOT_BONUS");
  }
  if (event.status === "FINISHED") {
    return fail("This event has finished — reopen it before removing a bonus round.", 409, undefined, "BONUS_EVENT_FINISHED");
  }

  const confirmed = round.pairings.some(
    (p) => p.tableNumber !== 0 && (p.score?.state === "LOCKED" || p.score?.state === "DISPUTED")
  );
  if (confirmed) {
    return fail(
      "This bonus round has confirmed results. Reopen and unconfirm them first if you really need to remove it.",
      409,
      undefined,
      "BONUS_HAS_LOCKED_SCORES"
    );
  }

  await db.round.delete({ where: { id: round.id } }); // cascades pairings + scores

  return ok({ removed: roundNumber, label: round.label });
}

function parsePlacements(json: string | null): Placement[] {
  if (!json) return [];
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}
