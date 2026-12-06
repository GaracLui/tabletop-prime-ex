// TableTop Prime — standings replay (round 36).
// Client-side "time machine": re-derives standings as they stood after any
// past round, using the SAME pure engine (computeStandings) and the SAME
// honest input set the standings route uses (LOCKED scores of countable
// rounds, per-round effective BYE mode attached). The snapshot can therefore
// never contradict the live table — it is the same math over a shorter
// window. Aggregate ranks/points only; nothing here references how points
// are composed, so it stays correct for events that don't score
// position + game + bonus.

import { computeStandings } from "./scoring";
import type { StandingsResponse } from "./client";
import type { ApiEventDetail } from "./serialize";
import { effectiveByeMode, type ByeAwardMode, type Placement, type Standing } from "./types";
import { roundCountsTowardStandings } from "./history";

export interface LockedInput {
  state: string;
  placements: Placement[];
  round: number;
  byeMode: ByeAwardMode | undefined;
}

/**
 * Mirrors fetchStandingsScores (the standings route's input set): every LOCKED
 * score from a round that counts toward standings — plus disputed tables'
 * still-counting confirmed results (R92: the score row carries
 * `disputed: true` and its `placements` ARE the confirmed result) — with the
 * round's effective BYE award mode attached so average-mode BYEs re-derive
 * exactly the way they do server-side. Single shared definition — movement
 * and the replay scrubber both build their snapshots from this, so their
 * stories always agree.
 */
export function collectLockedInputs(event: ApiEventDetail): LockedInput[] {
  const input: LockedInput[] = [];
  for (const round of event.rounds) {
    if (!roundCountsTowardStandings(round)) continue;
    for (const pairing of round.pairings) {
      const score = pairing.score;
      if (!score) continue;
      const counts = score.state === "LOCKED" || (score.state === "DISPUTED" && score.disputed);
      if (!counts) continue;
      input.push({
        state: "LOCKED", // disputed tables contribute their confirmed result, exactly like the server feed
        placements: score.placements,
        round: round.number,
        byeMode: effectiveByeMode(round.byeAwardModeOverride, event.scoringRules),
      });
    }
  }
  return input;
}

/** Sorted distinct round numbers that have locked, countable results. */
export function lockedCountableRounds(event: ApiEventDetail): number[] {
  return [...new Set(collectLockedInputs(event).map((s) => s.round))].sort((a, b) => a - b);
}

/**
 * Standings as they stood after `throughRound` — plus a synthesized meta
 * block shaped exactly like the server's StandingsResponse, so the same
 * table/podium/print/recap components can render the snapshot with zero
 * special cases.
 */
export function replayStandings(event: ApiEventDetail, throughRound: number): StandingsResponse {
  const all = collectLockedInputs(event);
  const inputs = all.filter((s) => s.round <= throughRound);

  const standings = computeStandings(
    event.players.map((p) => ({ id: p.id, name: p.name })),
    inputs,
    event.scoringRules
  );

  // R71: the replay honors the same per-pool podiums — each label re-ranked
  // within the snapshot window by the same engine (the journey dialog's
  // standings tabs stay honest in grouped events).
  const groupKeys = [...new Set(event.players.map((p) => p.group ?? ""))].sort((a, b) => a.localeCompare(b));
  const grouped = groupKeys.some((k) => k !== "");
  const groupStandings: Record<string, Standing[]> | null = grouped
    ? Object.fromEntries(
        groupKeys.map((key) => [
          key,
          computeStandings(
            event.players
              .filter((p) => (p.group ?? "") === key)
              .map((p) => ({ id: p.id, name: p.name })),
            inputs,
            event.scoringRules
          ),
        ])
      )
    : null;

  // Synthesized provenance — same fields the standings route returns, derived
  // from the same window the snapshot was computed over.
  const droppedIds = new Set(event.players.filter((p) => p.dropped).map((p) => p.id));
  const includesDroppedResults = inputs.some((s) =>
    s.placements.some((pl) => droppedIds.has(pl.playerId))
  );
  const exhibitionTablesLocked = event.rounds
    .filter((r) => r.isBonus && !r.countsTowardStandings && r.number <= throughRound)
    .reduce(
      (acc, r) =>
        acc +
        r.pairings.filter(
          (p) =>
            p.score &&
            (p.score.state === "LOCKED" || (p.score.state === "DISPUTED" && p.score.disputed))
        ).length,
      0
    );

  return {
    standings,
    groups: grouped ? groupKeys : [],
    groupStandings,
    meta: {
      lockedTables: inputs.length,
      roundsPlayed: [...new Set(inputs.map((s) => s.round))].sort((a, b) => a - b),
      includesDroppedResults,
      exhibitionTablesLocked,
    },
  };
}
