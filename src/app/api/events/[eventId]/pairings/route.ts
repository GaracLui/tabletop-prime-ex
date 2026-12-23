// POST   /api/events/[eventId]/pairings — generate the next round's seating
// DELETE /api/events/[eventId]/pairings?round=N — unpair round N (guarded)

import { NextRequest } from "next/server";
import { z } from "zod";
import { Prisma, type Round } from "@prisma/client";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { fail, ok, fetchStandingsScores, PayloadTooLargeError, readJson } from "@/lib/tournament/api";
import { requireOrganizer, resolveOwnerKeyHash } from "@/lib/tournament/auth";
import { bumpOrganizerActivity, bumpUsage, pairBucketMetric, playerCountBucket } from "@/lib/usage";
import { assignBracket, assignGroupTables, buildHistory } from "@/lib/tournament/engine";
import { applyByeAwards, buildByeAverages, computeStandings, rescorePlacements } from "@/lib/tournament/scoring";
import { effectiveByeMode, parseScoringRules, type BracketSeed, type ByeAwardMode, type Placement, type SeatingResult, type SeatingTable } from "@/lib/tournament/types";
import { serializeRound, type ByeAwardContext } from "@/lib/tournament/serialize";

type RouteParams = { params: Promise<{ eventId: string }> };

const schema = z
  .object({
    // Explicit per-round choice — the client always sends it; an absent body
    // still pairs a SWISS round (the long-standing default). There is no
    // event-level format to inherit (format lives on Round, not Event).
    format: z.enum(["SWISS", "ROUND_ROBIN", "SINGLE_ELIM"]).default("SWISS"),
    /** SWISS pairing method (default "adjacent"): the classic walk seats
     *  1st with 2nd, 3rd with 4th — skipping past opponents down the
     *  standings — while "sequential" top-fills the standings order and
     *  reduces rematches with same-score-group swaps. */
    pairingMethod: z.enum(["adjacent", "sequential"]).optional(),
    /** Optional per-round table-size override. Both bounds must be given together. */
    minPerTable: z.coerce.number().int().min(2).max(12).optional(),
    maxPerTable: z.coerce.number().int().min(2).max(12).optional(),
    /** Optional per-round BYE consolation points (null-able via omission —
     * omitted = use the event's scoring rules). Applies in "fixed" mode only.
     * Bakes into the auto-LOCKED synthetic BYE score for THIS round only. */
    byePoints: z.coerce.number().int().min(0).max(100).optional(),
    /** Optional per-round BYE award mode override (omitted = event default):
     * "fixed" = constant consolation, "average" = floor of each BYE player's
     * average total across their locked countable rounds. */
    byeAwardMode: z.enum(["fixed", "average"]).optional(),
    /** R80 SINGLE_ELIM: the cut for the FIRST bracket round ("Top 8").
     *  Per pool on grouped events; clamped to each pool's size; ignored on
     *  later bracket rounds (winners advance — there is nothing to cut). */
    cut: z.coerce.number().int().min(2).max(1000).optional(),
    /** R85: players the organizer names to sit this round out — a manual BYE
     *  with the same synthetic consolation as an odd-count bye. SWISS and
     *  round-robin only; bracket rounds decide their own byes. */
    byePlayerIds: z.array(z.string().min(1)).max(200).optional(),
  })
  .refine((b) => b.minPerTable === undefined || b.maxPerTable === undefined || b.maxPerTable >= b.minPerTable, {
    message: "Max table size must be ≥ min table size.",
  })
  .refine((b) => !(b.byeAwardMode === "average" && b.byePoints !== undefined), {
    message: "BYE points apply only in fixed mode — drop them when awarding averages.",
  });

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    return await pairBody(req, eventId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[pairings:post]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function pairBody(req: NextRequest, eventId: string) {
  const event = await db.event.findUnique({ where: { id: eventId } });
  if (!event) return fail("Event not found.", 404);

  const denied = await requireOrganizer(req, event);
  if (denied) return denied;

  if (event.status === "DRAFT") {
    return fail("Move the event to CHECK IN or ACTIVE before pairing.", 409, undefined, "PAIRING_NEEDS_ACTIVE");
  }
  if (event.status === "FINISHED") {
    return fail("This event has finished — no more rounds can be paired.", 409, undefined, "EVENT_FINISHED");
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    // Optional body: an absent/unparseable payload still means "default options",
    // but an OVERSIZED payload gets an honest 413 instead of being silently
    // swallowed into {}.
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    body = {};
  }
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) return fail("Unknown format.", 422);
  const format = parsed.data.format;

  // R85: named BYEs are a seat-pool concept (SWISS / round-robin). Bracket
  // rounds decide their own byes — the cut's top seeds absorb odd counts —
  // so an organizer-named bye would contradict the bracket's honesty story.
  if (format === "SINGLE_ELIM" && (parsed.data.byePlayerIds?.length ?? 0) > 0) {
    return fail(
      "Bracket rounds can't name BYEs — bracket BYEs fall to the top seeds automatically.",
      422,
      undefined,
      "BYE_MANUAL_BRACKET"
    );
  }
  const manualByeIds = [...new Set(parsed.data.byePlayerIds ?? [])];

  const nextRound = event.currentRound + 1;
  if (nextRound > event.totalRounds) {
    return fail(`All ${event.totalRounds} rounds have been paired.`, 409, undefined, "ALL_ROUNDS_PAIRED");
  }

  // Honest gating: every prior round must be fully locked before the next one.
  const prevRounds = await db.round.findMany({
    where: { eventId, number: { lt: nextRound } },
    include: { pairings: { include: { score: true } } },
  });
  const unresolved: string[] = [];
  for (const round of prevRounds) {
    for (const pairing of round.pairings) {
      const state = pairing.score?.state ?? "MISSING";
      if (state !== "LOCKED") {
        unresolved.push(`Round ${round.number} · Table ${pairing.tableNumber} is ${state.replace("_", " ").toLowerCase()}`);
      }
    }
  }
  if (unresolved.length > 0) {
    return fail(
      `Round ${nextRound} can't be paired until every previous table is confirmed.`,
      409,
      unresolved.slice(0, 8),
      "PAIRING_BLOCKED_SCORES"
    );
  }

  // Table-size override: both bounds together, honest 422 when half-specified.
  const hasOverride = parsed.data.minPerTable !== undefined || parsed.data.maxPerTable !== undefined;
  if (parsed.data.minPerTable !== undefined && parsed.data.maxPerTable === undefined) {
    return fail("Provide both min and max table sizes for the override.", 422, undefined, "TABLE_OVERRIDE_INCOMPLETE");
  }
  if (parsed.data.minPerTable === undefined && parsed.data.maxPerTable !== undefined) {
    return fail("Provide both min and max table sizes for the override.", 422, undefined, "TABLE_OVERRIDE_INCOMPLETE");
  }
  const minPerTable = parsed.data.minPerTable ?? event.minPlayersPerTable;
  const maxPerTable = parsed.data.maxPerTable ?? event.maxPlayersPerTable;

  const players = await db.player.findMany({ where: { eventId, checkedIn: true, dropped: false } });
  if (players.length < 2) {
    return fail("At least 2 checked-in players are needed to seat tables.", 409, undefined, "PAIRING_NEEDS_PLAYERS");
  }

  // R85: named BYEs must be live roster members who could otherwise be
  // seated — every rejection says exactly which player and why. Duplicates
  // collapse above, so the same name twice still pairs once.
  const manualByeSet = new Set(manualByeIds);
  if (manualByeIds.length > 0) {
    const roster = await db.player.findMany({ where: { id: { in: manualByeIds }, eventId } });
    const byId = new Map(roster.map((p) => [p.id, p]));
    for (const id of manualByeIds) {
      const p = byId.get(id);
      if (!p) {
        return fail("One of the named BYE players isn't on this event's roster.", 422, undefined, "BYE_MANUAL_UNKNOWN");
      }
      if (p.dropped) {
        return fail(`${p.name} has dropped — dropped players can't take a BYE.`, 422, undefined, "BYE_MANUAL_DROPPED");
      }
      if (!p.checkedIn) {
        return fail(`${p.name} isn't checked in yet — check them in or drop them instead.`, 422, undefined, "BYE_MANUAL_NOT_CHECKED_IN");
      }
    }
  }
  // The seat pool excludes named BYEs up front: the engine seats everyone
  // else exactly as if those players weren't there (per pool — a pool whose
  // remaining count seats oddly may still earn its own automatic bye).
  const seatPool = manualByeIds.length > 0 ? players.filter((p) => !manualByeSet.has(p.id)) : players;
  if (seatPool.length < 2) {
    return fail(
      `Naming ${manualByeIds.length} BYE${manualByeIds.length === 1 ? "" : "s"} leaves ${seatPool.length} player${seatPool.length === 1 ? "" : "s"} to seat — at least 2 are needed.`,
      409,
      undefined,
      "PAIRING_NEEDS_PLAYERS"
    );
  }

  // Rematch history from all previous rounds.
  const pastPairings = await db.pairing.findMany({
    where: { eventId, round: { number: { lt: nextRound } } },
    select: { playerIdsJson: true, tableNumber: true },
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
  // Who already sat out with a BYE — the adjacent method's bye ladder
  // (classic rule: nobody sits out twice while someone still hasn't).
  const byeHistory = pastPairings
    .filter((p) => p.tableNumber === 0)
    .flatMap((p) => {
      try {
        const ids = JSON.parse(p.playerIdsJson);
        return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
      } catch {
        return [];
      }
    });

  // Swiss order from LOCKED scores (exhibition rounds never seed the bracket).
  // Average-mode BYE rows re-derive per round so the seeding order is honest.
  const rules = parseScoringRules(event.scoringRulesJson);
  const byeModeByRound = new Map(
    prevRounds.map((r) => [r.number, effectiveByeMode(r.byeAwardModeOverride, rules)])
  );
  const lockedScores = await fetchStandingsScores(eventId);
  // R85: the seeding order covers the SEAT POOL — named BYEs don't need a
  // seat, and everyone else's order is unchanged (standings aggregate per
  // player independently, so removing rows can't reorder the rest).
  const standings = computeStandings(
    seatPool.map((p) => ({ id: p.id, name: p.name })),
    lockedScores.map((s) => ({
      state: s.state,
      placements: parsePlacements(s.placementsJson),
      byeMode: byeModeByRound.get(s.round),
    })),
    rules
  );
  const standingsOrder = standings.map((s) => s.playerId);
  const standingsPoints = Object.fromEntries(standings.map((s) => [s.playerId, s.points]));
  // R73: competition rank per player (tied players share it) — sequential
  // pairing's swap search may only trade seats INSIDE a shared rank, so the
  // seating always matches the standings the organizer reads straight down.
  const standingsRank = Object.fromEntries(standings.map((s) => [s.playerId, s.rank]));

  const pairingMethod =
    format === "SWISS" ? (parsed.data.pairingMethod ?? "adjacent") : undefined;

  // R80 — single-elimination bracket. The bracket is a different pairing
  // animal: 2-seat tables fixed by seeds, no rematch avoidance, BYEs fall to
  // the TOP seeds. First elim round cuts the standings (per pool); later
  // ones advance the winners (placement 1) + BYE holders of the previous
  // elim round, carrying their original seed numbers. The global guard
  // above already guarantees every previous table is LOCKED, so "decided
  // matches" is precondition, not a check.
  const isElim = format === "SINGLE_ELIM";
  // R85: pool labels come from the seat pool — a named-BYE player's group
  // only matters if someone else in it is still seating.
  const groupBy = Object.fromEntries(seatPool.map((p) => [p.id, p.group ?? ""]));
  const poolKeys = [...new Set(seatPool.map((p) => p.group ?? ""))].sort((a, b) => a.localeCompare(b));

  let seating: SeatingResult;
  let elimCutSize: number | null = null;
  const seedsByTable = new Map<number, BracketSeed[]>();
  let byeSeeds: BracketSeed[] = [];
  const skippedPools: string[] = [];

  if (isElim) {
    // Seeds for THIS round, per pool ("" = the open pool).
    const lastElim = prevRounds
      .filter((r) => r.format === "SINGLE_ELIM")
      .sort((a, b) => a.number - b.number)
      .at(-1);
    const activeIds = new Set(seatPool.map((p) => p.id));
    // R92: a pool left with ONE advancer can't fill a bracket table — it now
    // gets an honest table-0 BYE (auto-locked consolation, seed carried) and
    // is reported in skippedPools, instead of silently playing nothing and
    // earning nothing for the round.
    const loneAdvancers: BracketSeed[] = [];
    let seedsByPool: Map<string, BracketSeed[]>;
    if (lastElim) {
      // Later bracket round: advance placement-1 finishers + BYE holders,
      // keeping their original seed numbers (re-seed = original cut order).
      const seedByPlayer = new Map<string, number>();
      for (const p of lastElim.pairings) {
        for (const s of parseSeedsJson(p.seedsJson)) seedByPlayer.set(s.playerId, s.seed);
      }
      const advanced: BracketSeed[] = [];
      for (const p of lastElim.pairings) {
        let ids: string[] = [];
        try {
          const arr = JSON.parse(p.playerIdsJson);
          if (Array.isArray(arr)) ids = arr.filter((x): x is string => typeof x === "string");
        } catch {
          ids = [];
        }
        if (p.tableNumber === 0) {
          // BYE holder advances without playing.
          for (const id of ids) {
            if (activeIds.has(id)) advanced.push({ playerId: id, seed: seedByPlayer.get(id) ?? Number.MAX_SAFE_INTEGER });
          }
          continue;
        }
        const winners = parsePlacements(p.score?.placementsJson ?? null)
          .filter((pl) => pl.placement === 1)
          .map((pl) => pl.playerId);
        for (const id of winners) {
          if (activeIds.has(id)) advanced.push({ playerId: id, seed: seedByPlayer.get(id) ?? Number.MAX_SAFE_INTEGER });
        }
      }
      advanced.sort((a, b) => a.seed - b.seed);
      if (advanced.length < 2) {
        return fail(
          "The bracket is decided — fewer than two players advanced, so there is no next bracket round.",
          409,
          undefined,
          "BRACKET_COMPLETE"
        );
      }
      seedsByPool = new Map();
      for (const key of poolKeys) {
        const inPool = advanced.filter((s) => (groupBy[s.playerId] ?? "") === key);
        if (inPool.length >= 2) seedsByPool.set(key, inPool);
        else if (inPool.length === 1) {
          skippedPools.push(key);
          loneAdvancers.push(...inPool);
        }
      }
    } else {
      // FIRST bracket round: cut the standings (per pool), best-first.
      const cut = parsed.data.cut;
      elimCutSize = cut ?? null;
      seedsByPool = new Map();
      for (const key of poolKeys) {
        const poolStandings = standings.filter((s) => (groupBy[s.playerId] ?? "") === key);
        const sliced = cut ? poolStandings.slice(0, cut) : poolStandings;
        if (sliced.length < 2) {
          // A pool too small for a bracket sits this round out — and is
          // always REPORTED (an uncut pool of one used to vanish silently).
          // Its single player gets the same BYE a SWISS pool-of-one earns.
          if (poolStandings.length > 0) skippedPools.push(key);
          if (sliced.length === 1) {
            loneAdvancers.push({ playerId: sliced[0].playerId, seed: 1 });
          }
          continue;
        }
        seedsByPool.set(
          key,
          sliced.map((s, i) => ({ playerId: s.playerId, seed: i + 1 }))
        );
      }
      if (seedsByPool.size === 0) {
        return fail(
          cut
            ? "The cut is larger than every pool — no bracket can be paired. Try a smaller cut."
            : "Not enough players for a bracket round.",
          409,
          undefined,
          "BRACKET_CUT_EMPTY"
        );
      }
    }

    // Pair each pool's bracket; table numbers run on across pools.
    const tables: SeatingTable[] = [];
    const byes: string[] = [];
    let offset = 0;
    // R92: lone advancers take their BYE before any bracket tables — the
    // synthetic auto-LOCKED bye row below gives them the round's consolation,
    // and the bye seeds keep them advancing with their original cut position.
    byeSeeds.push(...loneAdvancers);
    byes.push(...loneAdvancers.map((s) => s.playerId));
    for (const [key, poolSeeds] of seedsByPool) {
      let bracket;
      try {
        bracket = assignBracket(poolSeeds);
      } catch (err) {
        return fail(err instanceof Error ? err.message : "Bracket pairing failed.", 409);
      }
      for (const t of bracket.tables) {
        seedsByTable.set(offset + t.tableNumber, t.seeds);
        tables.push({ tableNumber: offset + t.tableNumber, playerIds: t.playerIds, isBye: false });
      }
      byeSeeds.push(...bracket.byes);
      byes.push(...bracket.byes.map((s) => s.playerId));
      offset += bracket.tables.length;
    }
    seating = { tables, rematchCount: 0, byes };
  } else {
    let assigned;
    try {
      // R71 groups/pools: players sharing a label seat only against each other
      // (each pool runs its own mini-tournament; the open pool is just another
      // partition — ungrouped events behave exactly as before).
      assigned = assignGroupTables({
        playerIds: seatPool.map((p) => p.id),
        groupBy,
        roundNumber: nextRound,
        format,
        minPerTable,
        maxPerTable,
        standingsOrder: format === "SWISS" ? standingsOrder : undefined,
        standingsPoints,
        standingsRank,
        pairingMethod,
        byeHistory,
        history,
        seed: event.id,
        // R60: scale the rematch-optimizer budget with the roster. The guided
        // descent does the heavy lifting; the tail budget gives the stochastic
        // polisher a little room on big events while small events keep the
        // classic snappy ~60ms. Per-pool budgets are re-scaled inside.
        optimizerBudgetMs: Math.min(300, 60 + seatPool.length * 4),
      });
    } catch (err) {
      return fail(err instanceof Error ? err.message : "Pairing failed.", 409);
    }
    seating = assigned;
  }

  // R85: organizer-named BYEs join the pool's own byes at table 0 — listed
  // first so the pairing reads in the organizer's order. The synthetic
  // auto-LOCKED consolation row below treats them exactly like an
  // odd-count bye (fixed points or the live average), and the table-0
  // pairing feeds the bye ladder of later rounds like any other.
  if (manualByeIds.length > 0) {
    seating = { ...seating, byes: [...manualByeIds, ...seating.byes] };
  }

  let round: Round;
  try {
    round = await db.$transaction(async (tx) => {
      const created = await tx.round.create({
        data: {
          eventId,
          number: nextRound,
          format,
          // Record how this seating was built — the round card labels it.
          ...(pairingMethod !== undefined && { pairingMethod }),
          ...(hasOverride && {
            minPerTableOverride: minPerTable,
            maxPerTableOverride: maxPerTable,
          }),
          ...(isElim && elimCutSize !== null && { cutSize: elimCutSize }),
          ...(parsed.data.byePoints !== undefined && { byePointsOverride: parsed.data.byePoints }),
          ...(parsed.data.byeAwardMode !== undefined && { byeAwardModeOverride: parsed.data.byeAwardMode }),
        },
      });

      for (const table of seating.tables) {
        const seeds = seedsByTable.get(table.tableNumber);
        await tx.pairing.create({
          data: {
            roundId: created.id,
            eventId,
            tableNumber: table.tableNumber,
            playerIdsJson: JSON.stringify(table.playerIds),
            // R80 bracket: the persisted "(1) vs (8)" story, written at pairing
            // time so later standings movement can't rewrite it.
            ...(seeds && { seedsJson: JSON.stringify(seeds) }),
          },
        });
      }

      // BYE players: auto-LOCKED score, placement 0 (no win credit). Two award
      // modes: fixed (this round's consolation override, else the event rules)
      // and average (floor of each holder's average across their locked
      // countable rounds — stored as a snapshot here, but every reader
      // re-derives it from the whole event so it stays honest as results land).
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
          note = "BYE — average of locked rounds (updates live).";
        } else {
          const byePoints = parsed.data.byePoints ?? rules.byePoints;
          awards = new Map(seating.byes.map((id) => [id, byePoints]));
          note = "BYE — automatic consolation points.";
        }
        const byePairing = await tx.pairing.create({
          data: {
            roundId: created.id,
            eventId,
            tableNumber: 0,
            playerIdsJson: JSON.stringify(seating.byes),
            // R80 bracket: BYE holders carry seeds too — they advance in the
            // next bracket round with their original cut position.
            ...(byeSeeds.length > 0 && { seedsJson: JSON.stringify(byeSeeds) }),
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
            round: nextRound,
            state: "LOCKED",
            placementsJson: JSON.stringify(byePlacements),
            note,
          },
        });
      }

      await tx.event.update({
        where: { id: eventId },
        // A freshly paired round invalidates the previous round's clock — the
        // venue countdown never leaks across rounds (the organizer restarts it
        // for the new round if they want a time limit).
        data: {
          currentRound: nextRound,
          ...(event.status === "CHECK_IN" && { status: "ACTIVE" }),
          roundStartedAt: null,
          roundDurationMin: null,
        },
      });

      return created;
    });
  } catch (err) {
    // Two organizers tapping “Pair” at once: both passed the pre-checks, one
    // unique constraint wins. The loser gets an honest 409 instead of a raw
    // 500 — the transaction rolled back cleanly (bye row and all).
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return fail("That round was just paired from another device — refresh to see it.", 409, undefined, "ROUND_ALREADY_PAIRED");
    }
    throw err;
  }

  // R87: usage counters — fail-open, only after the round transaction committed.
  await bumpUsage("round_paired");
  // First-pairing roster cohort: the roster is REAL once a round 1 exists
  // (creation-time counts still grow through check-in). Unpair → re-pair of
  // round 1 re-counts — the bucket measures first-pairing events, honestly.
  if (nextRound === 1) {
    const seated = await db.player.count({ where: { eventId, dropped: false, checkedIn: true } });
    await bumpUsage(pairBucketMetric(playerCountBucket(seated)));
  }
  await bumpOrganizerActivity(resolveOwnerKeyHash(req));

  const effectiveMode = effectiveByeMode(parsed.data.byeAwardMode, rules);
  return ok(
    {
      roundId: round.id,
      roundNumber: nextRound,
      format,
      // R80 bracket extras: the cut that seeded the bracket (first elim
      // round only) and pools too small to bracket (they sat this out).
      cutSize: elimCutSize,
      skippedPools,
      rematchCount: seating.rematchCount,
      byes: seating.byes.length,
      // R85: how many of those BYEs the organizer named by hand.
      manualByes: manualByeIds.length,
      minPerTable,
      maxPerTable,
      byeAwardMode: effectiveMode,
      pairingMethod: pairingMethod ?? null,
      // Fixed mode reports the constant consolation; average mode reports null
      // — each BYE holder's award is their own (returned via the round data).
      byePoints: effectiveMode === "fixed" ? (parsed.data.byePoints ?? rules.byePoints) : null,
    },
    201
  );
}

/** R80: persisted bracket seeds on elim pairings. */
function parseSeedsJson(json: string | null): BracketSeed[] {
  if (!json) return [];
  try {
    const arr = JSON.parse(json);
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (s): s is BracketSeed =>
        s && typeof s === "object" && typeof (s as BracketSeed).playerId === "string" && typeof (s as BracketSeed).seed === "number"
    );
  } catch {
    return [];
  }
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

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  const roundNumber = Number(new URL(req.url).searchParams.get("round"));
  try {
    return await unpairBody(req, eventId, roundNumber);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[pairings:delete]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function unpairBody(req: NextRequest, eventId: string, roundNumber: number) {
  const event = await db.event.findUnique({ where: { id: eventId } });
  if (!event) return fail("Event not found.", 404);

  const denied = await requireOrganizer(req, event);
  if (denied) return denied;

  if (!Number.isInteger(roundNumber) || roundNumber < 1) {
    return fail("Query parameter ?round=N is required.", 400);
  }
  if (roundNumber !== event.currentRound) {
    return fail(`Only the latest round (${event.currentRound}) can be unpaired.`, 409);
  }

  const round = await db.round.findUnique({
    where: { eventId_number: { eventId, number: roundNumber } },
    include: { pairings: { include: { score: true } } },
  });
  if (!round) return fail("Round not found.", 404);

  // R92: ANY recorded result blocks unpairing — the old guard only checked
  // LOCKED/DISPUTED, so a round with a submitted-but-unconfirmed table could
  // be deleted and cascade its score row away silently (the PATCH path
  // freezes seat edits for exactly this reason). Reset pending tables first.
  const scored = round.pairings.filter(
    (p) => p.tableNumber !== 0 && p.score && p.score.state !== "MISSING"
  );
  if (scored.length > 0) {
    return fail(
      "This round has submitted or confirmed results — reset or reopen them before unpairing.",
      409,
      scored
        .slice(0, 6)
        .map(
          (p) =>
            `Table ${p.tableNumber} has a ${p.score!.state === "LOCKED" ? "confirmed" : p.score!.state === "DISPUTED" ? "disputed" : "submitted"} score — ${p.score!.state === "LOCKED" || p.score!.state === "DISPUTED" ? "reopen" : "reset"} it first.`
        ),
      "UNPAIR_HAS_SCORES"
    );
  }

  await db.$transaction(async (tx) => {
    await tx.round.delete({ where: { id: round.id } }); // cascades pairings + scores
    await tx.event.update({
      where: { id: eventId },
      // Unpairing kills the round — its countdown must die with it (R92:
      // the venue screen used to keep ticking for a round that no longer
      // exists).
      data: { currentRound: Math.max(0, roundNumber - 1), roundStartedAt: null, roundDurationMin: null },
    });
  });

  return ok({ unpaired: roundNumber });
}

// PATCH — manual seat edits inside one paired round. Two actions:
//   { players: [a, b] }            → swap two players' tables
//   { replace: { remove, add } }   → seat replacement ("no-show fix"): a roster
//                                    player not seated this round takes over a
//                                    seated player's place. Works for regular
//                                    seats AND the BYE: a BYE holder can trade
//                                    places with a seated player, and a late
//                                    arrival can take over the BYE itself (the
//                                    synthetic BYE score row is rewritten).
// A real-organizer escape hatch: no-shows, late arrivals, a wrong table
// assignment, two friends who must not play each other — fix the seating
// without repairing. Fail-closed: tip-of-sequence rounds only, nothing
// submitted yet, table sizes preserved (a swap/replacement, never a move) so
// the solver's constraints and every min/max guarantee still hold — and the
// edit must respect the round's own structure: bracket rounds are frozen
// (their seedsJson would fall out of sync with the tables, R92) and grouped
// rounds never swap across pools (the pool-isolation promise, R92).
const swapSchema = z
  .object({
    roundNumber: z.coerce.number().int().min(1),
    players: z.tuple([z.string().min(1), z.string().min(1)]).optional(),
    replace: z
      .object({
        removePlayerId: z.string().min(1),
        addPlayerId: z.string().min(1),
      })
      .optional(),
  })
  .refine((b) => (b.players ? 1 : 0) + (b.replace ? 1 : 0) === 1, {
    message: "Provide either players (swap) or replace (seat replacement) — not both.",
  });

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    return await seatSwapBody(req, eventId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[pairings:patch]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function seatSwapBody(req: NextRequest, eventId: string) {
  const event = await db.event.findUnique({ where: { id: eventId } });
  if (!event) return fail("Event not found.", 404);
  const rules = parseScoringRules(event.scoringRulesJson);

  const denied = await requireOrganizer(req, event);
  if (denied) return denied;

  if (event.status === "DRAFT") {
    return fail("Pair a round before editing seats.", 409, undefined, "SEAT_NEEDS_PAIRED");
  }
  if (event.status === "FINISHED") {
    return fail("This event has finished — reopen it to edit seating.", 409, undefined, "SEAT_EVENT_FINISHED");
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }
  const parsed = swapSchema.safeParse(body);
  if (!parsed.success) {
    return fail("Provide the round number plus either two players (swap) or a replace pair.", 422);
  }
  const { roundNumber } = parsed.data;

  const round = await db.round.findUnique({
    where: { eventId_number: { eventId, number: roundNumber } },
    include: { pairings: { include: { score: true } } },
  });
  if (!round) return fail("Round not found.", 404);

  // Seat edits apply to the "tips" of the pairing sequences only: the current
  // regular round (later regular rounds imply earlier ones are fully locked,
  // so the all-MISSING rule below would reject them anyway) and any bonus
  // round (independent player subsets — their seatings never feed other rounds).
  if (!round.isBonus && round.number !== event.currentRound) {
    return fail("Only the latest round's seating can be edited.", 409, undefined, "SEAT_ROUND_NOT_EDITABLE");
  }

  // R92: bracket rounds are hand-edit frozen. A swap rewrites playerIdsJson
  // but the persisted "(1) vs (8)" seedsJson stays behind — the next bracket
  // round then re-seeds from stale data and the bracket story breaks.
  if (round.format === "SINGLE_ELIM") {
    return fail(
      "Bracket rounds can't be hand-edited — unpair and re-pair them instead.",
      409,
      undefined,
      "SEAT_BRACKET_LOCKED"
    );
  }

  // Honest gate: seat changes are locked once ANY score has been submitted —
  // placements recorded against old seats would silently go stale. The BYE
  // row (table 0) is exempt: it is synthetic, auto-LOCKED at pairing time and
  // rewritten by the server on BYE-touching replacements — it was never a
  // user submission, so it must not freeze seat edits (that bug made every
  // BYE round uneditable).
  const submitted = round.pairings.filter(
    (p) => p.tableNumber !== 0 && p.score && p.score.state !== "MISSING"
  );
  if (submitted.length > 0) {
    return fail(
      "Seat changes are locked once scores are submitted for this round.",
      409,
      submitted
        .slice(0, 6)
        .map(
          (p) =>
            `Table ${p.tableNumber} has a ${p.score!.state === "LOCKED" ? "confirmed" : p.score!.state === "DISPUTED" ? "disputed" : "submitted"} score — ${p.score!.state === "LOCKED" ? "reopen" : "reset"} it first.`
        ),
      "SEAT_LOCKED_SCORES"
    );
  }

  // Locate every seated player (table 0 = BYE included — replacements may
  // involve it; plain swaps may not).
  const seatOf = new Map<string, { tableNumber: number; pairingId: string }>();
  for (const pairing of round.pairings) {
    let ids: string[] = [];
    try {
      const arr = JSON.parse(pairing.playerIdsJson);
      if (Array.isArray(arr)) ids = arr;
    } catch {
      ids = [];
    }
    for (const id of ids) seatOf.set(id, { tableNumber: pairing.tableNumber, pairingId: pairing.id });
  }

  if (parsed.data.players) {
    // -------- Swap path --------
    const [playerA, playerB] = parsed.data.players;
    if (playerA === playerB) {
      return fail("Pick two different players to swap.", 422, undefined, "SEAT_SAME_PLAYER");
    }
    const seatA = seatOf.get(playerA);
    const seatB = seatOf.get(playerB);
    if (!seatA || !seatB) {
      return fail("One of those players isn't seated in this round.", 422, undefined, "SEAT_PLAYER_NOT_SEATED");
    }
    if (seatA.pairingId === seatB.pairingId) {
      return fail("Those players are already at the same table.", 422, undefined, "SEAT_SAME_TABLE");
    }
    if (seatA.tableNumber === 0 || seatB.tableNumber === 0) {
      return fail(
        "BYE seats can't be swapped — use “Replace a no-show” to move a BYE holder into a seat.",
        409,
        undefined,
        "SEAT_BYE_LOCKED"
      );
    }

    // R92: grouped rounds promise that a label's players only ever seat
    // against each other — a cross-pool swap would print a mixed table and
    // pollute both group podiums and the CSV's per-group sections.
    const pairPlayers = await db.player.findMany({
      where: { id: { in: [playerA, playerB] }, eventId },
      select: { id: true, name: true, group: true },
    });
    const groupA = pairPlayers.find((p) => p.id === playerA)?.group ?? "";
    const groupB = pairPlayers.find((p) => p.id === playerB)?.group ?? "";
    if (groupA !== groupB) {
      return fail(
        `Those players are in different groups (“${groupA}” vs “${groupB}”) — seat edits stay inside a pool.`,
        409,
        undefined,
        "SEAT_CROSS_GROUP"
      );
    }

    const updated = await db.$transaction(async (tx) => {
      const fresh = await tx.pairing.findMany({ where: { roundId: round.id } });
      const pairingA = fresh.find((p) => p.id === seatA.pairingId)!;
      const pairingB = fresh.find((p) => p.id === seatB.pairingId)!;

      const listA = JSON.parse(pairingA.playerIdsJson) as string[];
      const listB = JSON.parse(pairingB.playerIdsJson) as string[];
      const idxA = listA.indexOf(playerA);
      const idxB = listB.indexOf(playerB);
      if (idxA === -1 || idxB === -1) {
        throw new Error("The round changed while you were editing — please retry.");
      }
      listA[idxA] = playerB;
      listB[idxB] = playerA;

      await tx.pairing.update({ where: { id: pairingA.id }, data: { playerIdsJson: JSON.stringify(listA) } });
      await tx.pairing.update({ where: { id: pairingB.id }, data: { playerIdsJson: JSON.stringify(listB) } });

      return tx.round.findUnique({
        where: { id: round.id },
        include: { pairings: { orderBy: { tableNumber: "asc" }, include: { score: true } } },
      });
    });

    if (!updated) return fail("Round not found.", 404);
    return ok({ round: serializeRound(updated, rules, await loadByeCtx(eventId, rules)) });
  }

  // -------- Replace path --------
  const { removePlayerId, addPlayerId } = parsed.data.replace!;
  if (removePlayerId === addPlayerId) {
    return fail("Pick two different players.", 422, undefined, "SEAT_SAME_PLAYER");
  }

  const removeSeat = seatOf.get(removePlayerId);
  if (!removeSeat) {
    return fail("The player to replace isn't seated in this round.", 422, undefined, "SEAT_PLAYER_NOT_SEATED");
  }

  // The replacement must be a live roster member of THIS event who isn't
  // already at a real table. Being at the BYE is allowed — that's the
  // trade-places flow. Every rejection is explicit (no silent skips).
  const addPlayer = await db.player.findFirst({ where: { id: addPlayerId, eventId } });
  if (!addPlayer) {
    return fail("The replacement must be on this event's roster.", 422, undefined, "SEAT_PLAYER_INVALID");
  }
  if (addPlayer.dropped) {
    return fail(`${addPlayer.name} has dropped — dropped players can't be seated.`, 422, undefined, "SEAT_PLAYER_INVALID");
  }
  if (!addPlayer.checkedIn) {
    return fail(`${addPlayer.name} isn't checked in yet.`, 422, undefined, "SEAT_PLAYER_INVALID");
  }

  const addSeat = seatOf.get(addPlayerId);
  if (addSeat && addSeat.tableNumber !== 0) {
    return fail(
      `${addPlayer.name} is already seated at a table this round.`,
      422,
      undefined,
      "SEAT_PLAYER_ALREADY_SEATED"
    );
  }
  if (removeSeat.tableNumber === 0 && addSeat?.tableNumber === 0) {
    return fail(`${addPlayer.name} already has the BYE.`, 422, undefined, "SEAT_SAME_SEAT");
  }

  // R92: pool isolation on replacement — a real table loses one member and
  // gains another, so the incoming player must belong to the same pool as
  // the one they replace (BYE take-over changes no table's membership and is
  // exempt). Same rule the pairing engine itself seats by.
  if (removeSeat.tableNumber !== 0) {
    const pairPlayers = await db.player.findMany({
      where: { id: { in: [removePlayerId, addPlayerId] }, eventId },
      select: { id: true, name: true, group: true },
    });
    const groupOut = pairPlayers.find((p) => p.id === removePlayerId)?.group ?? "";
    const groupIn = pairPlayers.find((p) => p.id === addPlayerId)?.group ?? "";
    if (groupOut !== groupIn) {
      return fail(
        `Those players are in different groups (“${groupOut}” vs “${groupIn}”) — seat edits stay inside a pool.`,
        409,
        undefined,
        "SEAT_CROSS_GROUP"
      );
    }
  }

  const outcome = await db.$transaction(async (tx) => {
    const fresh = await tx.pairing.findMany({ where: { roundId: round.id }, include: { score: true } });
    const target = fresh.find((p) => p.id === removeSeat.pairingId);
    if (!target) throw new Error("The round changed while you were editing — please retry.");
    const ids = JSON.parse(target.playerIdsJson) as string[];
    const idx = ids.indexOf(removePlayerId);
    if (idx === -1) throw new Error("The round changed while you were editing — please retry.");

    if (removeSeat.tableNumber === 0) {
      // Late arrival (or anyone unseated) takes over the BYE; the old BYE
      // holder is out of this round. Rewrite the synthetic BYE score row so
      // the consolation points follow the seat, not the name.
      ids[idx] = addPlayerId;
      await tx.pairing.update({ where: { id: target.id }, data: { playerIdsJson: JSON.stringify(ids) } });
      await rewriteByeScore(tx, target.id, removePlayerId, addPlayerId);
      return { tableNumber: 0, displacedToBye: false };
    }

    if (!addSeat) {
      // Classic no-show fix: an unseated roster player takes the seat; the
      // replaced player simply misses this round.
      ids[idx] = addPlayerId;
      await tx.pairing.update({ where: { id: target.id }, data: { playerIdsJson: JSON.stringify(ids) } });
      return { tableNumber: removeSeat.tableNumber, displacedToBye: false };
    }

    // Trade places: the BYE holder takes the no-show's seat and the no-show
    // inherits the BYE — consolation points move with it.
    const bye = fresh.find((p) => p.tableNumber === 0);
    if (!bye) throw new Error("The round changed while you were editing — please retry.");
    const byeIds = JSON.parse(bye.playerIdsJson) as string[];
    const byeIdx = byeIds.indexOf(addPlayerId);
    if (byeIdx === -1) throw new Error("The round changed while you were editing — please retry.");
    ids[idx] = addPlayerId;
    byeIds[byeIdx] = removePlayerId;
    await tx.pairing.update({ where: { id: target.id }, data: { playerIdsJson: JSON.stringify(ids) } });
    await tx.pairing.update({ where: { id: bye.id }, data: { playerIdsJson: JSON.stringify(byeIds) } });
    await rewriteByeScore(tx, bye.id, addPlayerId, removePlayerId);
    return { tableNumber: removeSeat.tableNumber, displacedToBye: true };
  });

  const updated = await db.round.findUnique({
    where: { id: round.id },
    include: { pairings: { orderBy: { tableNumber: "asc" }, include: { score: true } } },
  });
  if (!updated) return fail("Round not found.", 404);
  return ok({
    round: serializeRound(updated, rules, await loadByeCtx(eventId, rules)),
    tableNumber: outcome.tableNumber,
    displacedToBye: outcome.displacedToBye,
    removePlayerId,
    addPlayerId,
  });
}

/** Event-wide average-BYE context for serializing one round honestly after a
 *  seat edit (a BYE trade must immediately show the new holder's award). */
async function loadByeCtx(eventId: string, rules: ReturnType<typeof parseScoringRules>): Promise<ByeAwardContext> {
  const [rows, rounds] = await Promise.all([
    fetchStandingsScores(eventId),
    db.round.findMany({ where: { eventId }, select: { number: true, byeAwardModeOverride: true } }),
  ]);
  const modeByRound = new Map(rounds.map((r) => [r.number, effectiveByeMode(r.byeAwardModeOverride, rules)]));
  return {
    averages: buildByeAverages(
      rows.map((s) => ({ state: s.state, placements: rescorePlacements(parsePlacements(s.placementsJson), rules) }))
    ),
    modeFor: (round) => modeByRound.get(round) ?? rules.byeAwardMode,
  };
}

/** Move a synthetic BYE placement entry from one player to another. The BYE
 * score row is server-generated (never user-entered), so rewriting it in a
 * transaction is honest bookkeeping — the consolation points follow the seat. */
async function rewriteByeScore(
  tx: Prisma.TransactionClient,
  pairingId: string,
  fromPlayerId: string,
  toPlayerId: string
) {
  const score = await tx.tableScore.findUnique({ where: { pairingId } });
  if (!score || !score.placementsJson) return;
  let placements: Placement[];
  try {
    const arr = JSON.parse(score.placementsJson);
    if (!Array.isArray(arr)) return;
    placements = arr as Placement[];
  } catch {
    return;
  }
  let changed = false;
  for (const pl of placements) {
    if (pl.playerId === fromPlayerId) {
      pl.playerId = toPlayerId;
      changed = true;
    }
  }
  if (changed) {
    await tx.tableScore.update({ where: { pairingId }, data: { placementsJson: JSON.stringify(placements) } });
  }
}
