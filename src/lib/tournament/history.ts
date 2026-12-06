// TableTop Prime — player journey builder (round 12).
// Pure function: event detail + player id → the player's round-by-round
// story (table, tablemates, placement, points, running total). Everything
// comes from the serialized detail the workspace already holds, so the
// journey dialog needs no extra fetch.

import type { ApiEventDetail } from "./serialize";
import type { ScoreState } from "./types";

export interface PlayerHistoryRound {
  roundNumber: number;
  isBonus: boolean;
  label: string | null;
  /** Exhibition rounds are recorded but never count toward standings. */
  countsTowardStandings: boolean;
  /** 0 = BYE seat. */
  tableNumber: number;
  isBye: boolean;
  /** Display names only — no ids beyond what table slips already print. */
  tablemates: Array<{ name: string }>;
  scoreState: ScoreState;
  placement: number | null;
  gamePoints: number | null;
  bonus: number | null;
  basePoints: number | null;
  /** basePoints + gamePoints + bonus for this round (null when unscored). */
  total: number | null;
  /**
   * Running total after this round, counting only LOCKED results from rounds
   * that count toward standings (excluded: exhibition rounds, non-LOCKED
   * states). Null when this round itself is not locked-and-countable.
   */
  cumulative: number | null;
}

export interface PlayerJourneyStats {
  roundsSeated: number;
  roundsLocked: number;
  wins: number;
  bestPlacement: number | null;
  points: number;
  avgPoints: number;
}

/** A round contributes to standings iff it's not an exhibition bonus round
 * (mirrors fetchStandingsScores server-side filter — single shared rule). */
export function roundCountsTowardStandings(round: { isBonus: boolean; countsTowardStandings: boolean }): boolean {
  return !(round.isBonus && !round.countsTowardStandings);
}

export function buildPlayerHistory(event: ApiEventDetail, playerId: string): PlayerHistoryRound[] {
  const nameById = new Map(event.players.map((p) => [p.id, p.name]));
  const history: PlayerHistoryRound[] = [];
  let cumulative = 0;

  for (const round of event.rounds) {
    const pairing = round.pairings.find((p) => p.playerIds.includes(playerId));
    if (!pairing) continue; // player sat this round out entirely (not paired)

    const score = pairing.score;
    const state: ScoreState = score?.state ?? "MISSING";
    const mine = score?.placements.find((pl) => pl.playerId === playerId) ?? null;
    const countable = roundCountsTowardStandings(round);
    const locked = state === "LOCKED";

    let cumulativeAfter: number | null = null;
    if (locked && countable && mine) {
      cumulative += mine.total;
      cumulativeAfter = cumulative;
    }

    history.push({
      roundNumber: round.number,
      isBonus: round.isBonus,
      label: round.label,
      countsTowardStandings: round.countsTowardStandings,
      tableNumber: pairing.tableNumber,
      isBye: pairing.tableNumber === 0,
      tablemates: pairing.playerIds
        .filter((id) => id !== playerId)
        .map((id) => ({ name: nameById.get(id) ?? "—" })),
      scoreState: state,
      placement: mine?.placement ?? null,
      gamePoints: mine ? mine.gamePoints : null,
      bonus: mine ? mine.bonus : null,
      basePoints: mine ? mine.basePoints : null,
      total: mine ? mine.total : null,
      cumulative: cumulativeAfter,
    });
  }

  return history;
}

export function summarizeJourney(history: PlayerHistoryRound[]): PlayerJourneyStats {
  let roundsSeated = 0;
  let roundsLocked = 0;
  let wins = 0;
  let bestPlacement: number | null = null;
  let points = 0;

  for (const r of history) {
    roundsSeated += 1;
    if (r.scoreState === "LOCKED") {
      roundsLocked += 1;
      // Wins/best placement mirror the standings engine: exhibition rounds
      // are recorded but never count (R92 — a 1st place in an exhibition
      // bonus round used to inflate these above the standings row).
      const countable = roundCountsTowardStandings(r);
      if (countable && r.placement === 1) wins += 1;
      if (
        countable &&
        r.placement !== null &&
        (bestPlacement === null || r.placement < bestPlacement)
      ) {
        bestPlacement = r.placement;
      }
    }
    if (r.total !== null && r.scoreState !== "MISSING") {
      // Points shown reflect locked results + pending previews, clearly separated in the UI.
      if (r.scoreState === "LOCKED" && roundCountsTowardStandings(r)) points += r.total;
    }
  }

  const countable = history.filter((r) => r.scoreState === "LOCKED" && roundCountsTowardStandings(r));
  const avgPoints =
    countable.length > 0 ? Math.round((points / countable.length) * 10) / 10 : 0;

  return { roundsSeated, roundsLocked, wins, bestPlacement, points, avgPoints };
}
