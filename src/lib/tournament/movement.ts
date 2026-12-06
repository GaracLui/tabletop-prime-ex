// TableTop Prime — standings movement (round 35, shared core round 78).
// Pure function: serialized event detail + the server's current standings →
// per-player rank movement vs the PREVIOUS fully-locked round. Everything is
// recomputed with the SAME pure engine the standings route uses
// (computeStandings) over the same honest input set (LOCKED scores of
// countable rounds only), so the "was rank N" claim can never disagree with
// the current table. Aggregate ranks and points only — no per-component
// decomposition, so it stays correct for events that don't score
// position + game + bonus.
//
// Round 78: the venue screen now shows the same ▲/▼ chips as the organizer.
// To guarantee the two surfaces can never disagree, the whole computation
// lives in computeMovementFromInputs over LockedInput[] — the exact input
// shape collectLockedInputs produces client-side AND the one the public
// by-code route assembles server-side. computeMovement stays the organizer's
// thin wrapper; the by-code route calls the core directly and ships the
// result as a JSON-serializable MovementPayload.

import { computeStandings } from "./scoring";
import type { ApiEventDetail } from "./serialize";
import type { ScoringRules, Standing } from "./types";
import { collectLockedInputs, type LockedInput } from "./replay";

export type MovementKind = "up" | "down" | "same" | "new";

export interface Movement {
  kind: MovementKind;
  /** prevRank − currentRank: positive = climbed. 0 for "new". */
  delta: number;
  /** Rank after the previous locked round (null when the player debuts). */
  prevRank: number | null;
  /** Points gained between the two snapshots (current − previous). */
  pointsGained: number | null;
}

export interface MovementResult {
  /** playerId → movement. Absent = nothing honest to show (e.g. 0 rounds). */
  map: Map<string, Movement>;
  /** Highest round number INCLUDED in the "before" snapshot (the round the
   *  previous rank was true after). */
  snapshotRound: number;
  /** Newest round with locked countable results (the snapshot's complement). */
  latestRound: number;
}

/** JSON-safe twin of MovementResult for API payloads (Map → plain record). */
export interface MovementPayload {
  map: Record<string, Movement>;
  snapshotRound: number;
  latestRound: number;
}

/** Organizer/replay path: derive the honest input set from event detail. */
export function computeMovement(event: ApiEventDetail, current: Standing[]): MovementResult | null {
  return computeMovementFromInputs(
    event.players.map((p) => ({ id: p.id, name: p.name })),
    collectLockedInputs(event),
    current,
    event.scoringRules
  );
}

/** Shared core (round 78): movement from an explicit locked-input set. The
 *  inputs MUST be the standings-countable set (LOCKED, countable rounds,
 *  per-round effective BYE mode) — the same shape both computeStandings calls
 *  consume, so the chip can never contradict the table above it. */
export function computeMovementFromInputs(
  players: Array<{ id: string; name: string }>,
  inputs: LockedInput[],
  current: Standing[],
  rules: ScoringRules
): MovementResult | null {
  const roundsWithResults = [...new Set(inputs.map((s) => s.round))].sort((a, b) => a - b);
  if (roundsWithResults.length < 2) return null;
  const latestRound = roundsWithResults[roundsWithResults.length - 1];
  const prevScores = inputs.filter((s) => s.round < latestRound);
  const snapshotRound = Math.max(...prevScores.map((s) => s.round));

  const prev = computeStandings(players, prevScores, rules);
  const prevByPlayer = new Map(prev.map((row) => [row.playerId, row]));

  const map = new Map<string, Movement>();
  for (const row of current) {
    if (row.roundsPlayed <= 0) continue; // never ranked — no movement story
    const before = prevByPlayer.get(row.playerId);
    if (!before || before.roundsPlayed <= 0) {
      // Debuted in the newest locked round: there is no earlier rank to
      // compare against, so the honest badge is "new", not a fake delta.
      map.set(row.playerId, { kind: "new", delta: 0, prevRank: null, pointsGained: null });
      continue;
    }
    const delta = before.rank - row.rank;
    map.set(row.playerId, {
      kind: delta > 0 ? "up" : delta < 0 ? "down" : "same",
      delta,
      prevRank: before.rank,
      pointsGained: row.points - before.points,
    });
  }
  return { map, snapshotRound, latestRound };
}

/** Payload serializer for the public route. Null passes through. */
export function serializeMovement(result: MovementResult | null): MovementPayload | null {
  if (!result) return null;
  return {
    map: Object.fromEntries(result.map),
    snapshotRound: result.snapshotRound,
    latestRound: result.latestRound,
  };
}
