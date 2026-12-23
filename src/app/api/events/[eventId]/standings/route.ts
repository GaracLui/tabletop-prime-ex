// GET /api/events/[eventId]/standings — computed standings from LOCKED scores

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { conditionalOk, fail, fetchStandingsScores } from "@/lib/tournament/api";
import { computeStandings } from "@/lib/tournament/scoring";
import { effectiveByeMode, parseScoringRules, type Placement } from "@/lib/tournament/types";

type RouteParams = { params: Promise<{ eventId: string }> };

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    return await standingsBody(req, eventId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[standings:read]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function standingsBody(req: NextRequest, eventId: string) {
  const event = await db.event.findUnique({ where: { id: eventId } });
  if (!event) return fail("Event not found.", 404);

  const [players, allScores, scores, rounds] = await Promise.all([
    db.player.findMany({ where: { eventId }, select: { id: true, name: true, group: true, dropped: true } }),
    db.tableScore.findMany({
      where: { eventId },
      select: {
        state: true,
        placementsJson: true,
        disputedPlacementsJson: true,
        pairing: { select: { round: { select: { isBonus: true, countsTowardStandings: true } } } },
      },
    }),
    // LOCKED-only + exhibition rounds excluded — the honest, countable set.
    fetchStandingsScores(eventId),
    db.round.findMany({ where: { eventId }, select: { number: true, byeAwardModeOverride: true } }),
  ]);

  // R92 meta parity: a table counts as "locked" for the meta counters when
  // it is LOCKED, or DISPUTED with a stored proposal (its confirmed result
  // keeps counting) — the same rule the replay's time machine applies.
  const countsForMeta = (s: { state: string; disputedPlacementsJson: string | null }) =>
    s.state === "LOCKED" || (s.state === "DISPUTED" && s.disputedPlacementsJson !== null);

  const rules = parseScoringRules(event.scoringRulesJson);
  // Per-round effective BYE award mode — average-mode BYE rows re-derive in
  // the engine so the standings always show the honest award.
  const byeModeByRound = new Map(rounds.map((r) => [r.number, effectiveByeMode(r.byeAwardModeOverride, rules)]));
  const scoreInputs = scores.map((s) => ({
    state: s.state,
    placements: parsePlacements(s.placementsJson),
    byeMode: byeModeByRound.get(s.round),
  }));
  const standings = computeStandings(
    players.map((p) => ({ id: p.id, name: p.name })),
    scoreInputs,
    rules
  );

  // R71 groups/pools ("llaves"): each label gets its OWN podium — ranks 1,
  // 2, 3… computed WITHIN the pool by the same engine (global rows would
  // mix Group A's leader with Group B's). The open pool ("") is just
  // another partition, so mixed rosters stay coherent. Ungrouped events
  // return empty groups and no group table — the classic single board.
  const groupKeys = [...new Set(players.map((p) => p.group ?? ""))].sort((a, b) => a.localeCompare(b));
  const grouped = groupKeys.some((k) => k !== "");
  const groupStandings: Record<string, typeof standings> | null = grouped
    ? Object.fromEntries(
        groupKeys.map((key) => [
          key,
          computeStandings(
            players.filter((p) => (p.group ?? "") === key).map((p) => ({ id: p.id, name: p.name })),
            scoreInputs,
            rules
          ),
        ])
      )
    : null;

  const droppedIds = new Set(players.filter((p) => p.dropped).map((p) => p.id));
  const droppedSet = new Set(
    allScores
      .flatMap((s) => (parsePlacements(s.placementsJson).map((p) => p.playerId)))
      .filter((id) => droppedIds.has(id))
  );

  const lockedTables = scores.length;
  const roundsPlayed = new Set(scores.map((s) => s.round));
  // Exhibition tables locked, counted per TABLE (the replay counts the same
  // way — meta must not drift between the live table and the time machine).
  const exhibitionTables = allScores.filter(
    (s) =>
      s.pairing.round.isBonus &&
      !s.pairing.round.countsTowardStandings &&
      countsForMeta(s)
  ).length;

  // R82: conditional GET — the standings tab polls this every 30 s; unchanged
  // polls are a body-less 304.
  return conditionalOk(req, {
    standings,
    // R71: pool labels in display order (open pool first as ""), with each
    // pool's independently-ranked rows. Empty/null when the event is ungrouped.
    groups: grouped ? groupKeys : [],
    groupStandings,
    meta: {
      lockedTables,
      roundsPlayed: [...roundsPlayed].sort((a, b) => a - b),
      includesDroppedResults: droppedSet.size > 0,
      exhibitionTablesLocked: Math.max(0, exhibitionTables),
    },
  });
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
