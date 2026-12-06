// TableTop Prime — scoring engine (reference rebuild).
// Pure functions: placement → points (tie-aware), and standings computation
// with configurable tiebreakers and shared positions.

import {
  tiedBasePoints,
  placementTotal,
  type ByeAwardMode,
  type Placement,
  type ScoringRules,
  type Standing,
  type Tiebreaker,
} from "./types";

export { tiedBasePoints, placementTotal };

/** Computes base points for one table's placements honoring the event's
 *  tied-placement policy. Rows must already carry placement + extras. */
export function scoreTable(
  rows: Array<{ playerId: string; placement: number; gamePoints: number; bonus: number; tiebreakPoints?: number }>,
  rules: ScoringRules
): Placement[] {
  // Group sizes per distinct placement (ties share the same placement value).
  const groupSize = new Map<number, number>();
  for (const r of rows) groupSize.set(r.placement, (groupSize.get(r.placement) ?? 0) + 1);
  return rows.map((r) => {
    const basePoints = tiedBasePoints(r.placement, groupSize.get(r.placement) ?? 1, rules);
    const tiebreakPoints = Number(r.tiebreakPoints ?? 0);
    return {
      playerId: r.playerId,
      placement: r.placement,
      gamePoints: r.gamePoints,
      bonus: r.bonus,
      tiebreakPoints,
      basePoints,
      total: placementTotal(basePoints, r.gamePoints, r.bonus, rules.components),
    };
  });
}

/** Kept for BYE rows (placement 0 → no placement points, no tie group).
 *  Deliberately bypasses rules.components: the BYE consolation IS the whole
 *  award — toggling a table component off must never zero a sitting-out
 *  player's consolation. */
export function scorePlacement(
  placement: number,
  gamePoints: number,
  bonus: number,
  rules: ScoringRules
): { basePoints: number; total: number } {
  const basePoints = placement >= 1 ? tiedBasePoints(placement, 1, rules) : 0;
  const total = placement >= 1 ? placementTotal(basePoints, gamePoints, bonus, rules.components) : bonus;
  return { basePoints, total };
}

/**
 * Re-derives basePoints + total from the RAW stored fields using the CURRENT
 * rules. Stored placementsJson bakes basePoints/total at submit time — but
 * the tied-placement policy is deliberately editable mid-event (it is a
 * scoring convention, not a frozen point value). Without re-derivation the
 * event would split into before/after point regimes depending on WHEN each
 * table was scored: same tie structure, different points. Recomputing at
 * read time keeps standings, displays and exports coherent — and keeps the
 * "policy is standings-side" carve-out in the rules guard honest.
 * BYE rows (placement 0) carry their consolation as bonus/total — untouched
 * by BOTH the tie policy and the component toggles (the award is the total). */
export function rescorePlacements(placements: Placement[], rules: ScoringRules): Placement[] {
  if (placements.length === 0) return placements;
  const groupSize = new Map<number, number>();
  for (const pl of placements) {
    if (pl.placement >= 1) groupSize.set(pl.placement, (groupSize.get(pl.placement) ?? 0) + 1);
  }
  return placements.map((pl) => {
    if (pl.placement < 1) return pl; // BYE consolation row — see applyByeAwards
    const basePoints = tiedBasePoints(pl.placement, groupSize.get(pl.placement) ?? 1, rules);
    const gamePoints = Number(pl.gamePoints) || 0;
    const bonus = Number(pl.bonus) || 0;
    const total = placementTotal(basePoints, gamePoints, bonus, rules.components);
    if (basePoints === pl.basePoints && total === pl.total) return pl;
    return { ...pl, basePoints, total };
  });
}

/** playerId → the player's average-BYE award: floor of the mean total across
 *  their real (placement ≥ 1) rows in the given LOCKED scores. BYE rows are
 *  never feeders (no circularity between two average-mode BYEs). Feed the
 *  standings-countable set (fetchStandingsScores semantics) so the award
 *  agrees with what standings actually count. Callers must rescore rows under
 *  the CURRENT rules first so feeder totals are coherent. */
export type ByeAverages = Map<string, number>;

export function buildByeAverages(
  scores: Array<{ state: string; placements: Placement[] }>
): ByeAverages {
  const sums = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const score of scores) {
    if (score.state !== "LOCKED") continue;
    for (const pl of score.placements) {
      if (pl.placement < 1) continue; // BYE rows never feed averages
      sums.set(pl.playerId, (sums.get(pl.playerId) ?? 0) + pl.total);
      counts.set(pl.playerId, (counts.get(pl.playerId) ?? 0) + 1);
    }
  }
  const out: ByeAverages = new Map();
  for (const [playerId, sum] of sums) {
    const count = counts.get(playerId) ?? 0;
    out.set(playerId, count > 0 ? Math.floor(sum / count) : 0);
  }
  return out;
}

/** Rewrites average-mode BYE rows (placement 0) to the derived award. The
 *  stored snapshot (baked at pairing time) is treated as a cache — like all
 *  derived point data, the honest value comes from re-derivation at read
 *  time, so a BYE earned in round 2 correctly tracks the player's later
 *  results instead of freezing a stale snapshot. */
export function applyByeAwards(placements: Placement[], averages: ByeAverages): Placement[] {
  if (placements.length === 0) return placements;
  let changed = false;
  const next = placements.map((pl) => {
    if (pl.placement >= 1) return pl;
    const award = averages.get(pl.playerId) ?? 0;
    if (pl.bonus === award && pl.total === award) return pl;
    changed = true;
    return { ...pl, bonus: award, total: award };
  });
  return changed ? next : placements;
}

export interface PlacementInputError {
  field: string;
  message: string;
}

/**
 * Validates a table's placement payload BEFORE anything is persisted.
 * This is the fix for the original S3 "fail-open" class of bug: fail closed,
 * validate content against the actual seated players.
 *
 * Tie-aware (shared victory): duplicate placements ARE allowed, but they must
 * follow competition ranking — the next distinct placement after a tie of k
 * players at position p is exactly p + k ([1,1,3,4] ✓, [1,1,2,4] ✗).
 */
export function validatePlacementInput(
  placements: Array<{
    playerId: string;
    placement: number;
    gamePoints?: number;
    bonus?: number;
    tiebreakPoints?: number;
  }>,
  seatedPlayerIds: string[]
): PlacementInputError[] {
  const errors: PlacementInputError[] = [];
  const seated = new Set(seatedPlayerIds);
  const seen = new Set<string>();

  if (placements.length !== seatedPlayerIds.length) {
    errors.push({
      field: "placements",
      message: `Expected ${seatedPlayerIds.length} placements (one per seated player), got ${placements.length}.`,
    });
  }

  for (const p of placements) {
    if (!seated.has(p.playerId)) {
      errors.push({ field: "playerId", message: `Player ${p.playerId} is not seated at this table.` });
      continue;
    }
    if (seen.has(p.playerId)) {
      errors.push({ field: "playerId", message: `Player ${p.playerId} appears more than once.` });
    }
    seen.add(p.playerId);
    if (!Number.isInteger(p.placement) || p.placement < 1 || p.placement > seatedPlayerIds.length) {
      errors.push({ field: "placement", message: `Placement ${p.placement} is out of range 1–${seatedPlayerIds.length}.` });
    }
    const gp = Number(p.gamePoints ?? 0);
    if (!Number.isFinite(gp) || gp < 0) {
      errors.push({ field: "gamePoints", message: "Game points must be a number ≥ 0." });
    }
    const bn = Number(p.bonus ?? 0);
    if (!Number.isFinite(bn)) {
      errors.push({ field: "bonus", message: "Bonus must be a finite number." });
    }
    const tb = Number(p.tiebreakPoints ?? 0);
    if (!Number.isFinite(tb) || tb < 0) {
      errors.push({ field: "tiebreakPoints", message: "Tiebreak points must be a number ≥ 0." });
    }
  }

  // Competition-ranking check: sort ascending; placements must start at 1
  // and each new (higher) placement must equal (players already placed + 1)
  // — gaps may only exist where ties consumed the skipped ranks.
  const sorted = placements.map((p) => p.placement).sort((a, b) => a - b);
  const countOf = (place: number) => sorted.filter((x) => x === place).length;
  let placed = 0;
  let prev: number | null = null;
  for (const place of sorted) {
    if (place === prev) {
      placed += 1;
      continue; // tie — consumes one rank, no jump required
    }
    const expected = placed + 1;
    if (place !== expected) {
      if (prev === null) {
        errors.push({
          field: "placement",
          message: `Placements must start at 1st place (got ${ordinal(place)}).`,
        });
      } else {
        const after = countOf(prev) > 1 ? `the tie at ${ordinal(prev)}` : ordinal(prev);
        errors.push({
          field: "placement",
          message: `Placements must follow competition ranking — after ${after}, the next placement is ${ordinal(expected)} (got ${ordinal(place)}).`,
        });
      }
      break; // one clear message is enough; avoid error spam
    }
    prev = place;
    placed += 1;
  }

  return errors;
}

function ordinal(n: number): string {
  const suffix = n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th";
  return `${n}${suffix}`;
}

export interface StandingInputPlayer {
  id: string;
  name: string;
}

export interface StandingInputScore {
  state: string; // only LOCKED counts
  placements: Placement[];
  /** The round's effective BYE award mode — average-mode BYE rows in this
   *  score are re-derived from the whole input before aggregation. */
  byeMode?: ByeAwardMode;
}

interface Acc {
  playerId: string;
  name: string;
  rank: number;
  tied: boolean;
  roundsPlayed: number;
  wins: number;
  gamePoints: number;
  tiebreakPoints: number;
  vpPercentage: number;
  tablePoints: number;
  margin: number;
  buchholz: number;
  tableStrength: number;
  bestPlacement: number;
  /** Per-locked-round totals, kept for the drop-worst-round tiebreaker. */
  roundTotals: number[];
  dropWorstRound: number;
  points: number;
  avgPoints: number;
}

/**
 * Computes standings from LOCKED scores only — the honest scoreboard.
 * Tie-aware: players equal on total points AND every configured tiebreaker
 * share the same competition rank (1,1,3…); `tied` marks those rows.
 * Tiebreakers apply in configured order; an empty list keeps ties as ties.
 */
export function computeStandings(
  players: StandingInputPlayer[],
  scores: StandingInputScore[],
  rules: ScoringRules
): Standing[] {
  // Normalize first: re-derive baked totals under the CURRENT rules so a
  // mid-event tie-policy change re-scores every locked table coherently
  // (see rescorePlacements — the honest single interpretation of history).
  const normalizedScores = scores.map((s) => ({
    state: s.state,
    byeMode: s.byeMode,
    placements: rescorePlacements(s.placements, rules),
  }));

  // Average-mode BYE rows: derive each holder's award from the (rescored)
  // real rows of the whole input, then rewrite those rows BEFORE aggregation
  // so points, round totals and drop-worst all see the honest value.
  const byeAverages = buildByeAverages(normalizedScores);
  for (const score of normalizedScores) {
    if (score.byeMode !== "average") continue;
    score.placements = applyByeAwards(score.placements, byeAverages);
  }

  const map = new Map<string, Acc>();
  for (const p of players) {
    map.set(p.id, {
      playerId: p.id,
      name: p.name,
      rank: 0,
      tied: false,
      roundsPlayed: 0,
      wins: 0,
      gamePoints: 0,
      tiebreakPoints: 0,
      vpPercentage: 0,
      tablePoints: 0,
      margin: 0,
      buchholz: 0,
      tableStrength: 0,
      bestPlacement: 0,
      roundTotals: [],
      dropWorstRound: 0,
      points: 0,
      avgPoints: 0,
    });
  }

  // Pass 1 — aggregate points, wins, game points, in-game tiebreak stat, the
  // VP%-share sum, placement-derived table points, score margin (game points
  // vs the table average, summed per round), table strength (the table's
  // total game points, summed per round) and per-round totals for drop-worst.
  for (const score of normalizedScores) {
    if (score.state !== "LOCKED") continue;
    if (score.placements.length === 0) continue;
    const tableAvg =
      score.placements.reduce((sum, pl) => sum + pl.gamePoints, 0) / score.placements.length;
    const tableGamePoints = score.placements.reduce((sum, pl) => sum + pl.gamePoints, 0);
    for (const pl of score.placements) {
      const row = map.get(pl.playerId);
      if (!row) continue;
      row.roundsPlayed += 1;
      row.points += pl.total;
      row.gamePoints += pl.gamePoints;
      row.tiebreakPoints += pl.tiebreakPoints ?? 0;
      // VP%-share: the player's cut of the table's total victory points, per
      // game, rounded per game and summed (the classic 40k "sum of VP%").
      // BYE rows (placement 0) and zero-VP tables contribute nothing — a
      // sitting-out player never out-tiebreaks someone who actually played.
      if (pl.placement >= 1 && tableGamePoints > 0) {
        row.vpPercentage += Math.round((pl.gamePoints / tableGamePoints) * 100);
      }
      row.tablePoints += pl.basePoints;
      row.margin += pl.gamePoints - tableAvg;
      row.tableStrength += tableGamePoints;
      if (pl.placement >= 1 && (row.bestPlacement === 0 || pl.placement < row.bestPlacement)) {
        row.bestPlacement = pl.placement;
      }
      if (pl.placement === 1) row.wins += 1; // shared victories both count
    }
    // Drop-worst operates on one total per player per locked round.
    const seenInScore = new Set<string>();
    for (const pl of score.placements) {
      if (seenInScore.has(pl.playerId)) continue;
      seenInScore.add(pl.playerId);
      map.get(pl.playerId)?.roundTotals.push(pl.total);
    }
  }

  const rows = [...map.values()];
  for (const row of rows) {
    row.avgPoints = row.roundsPlayed > 0 ? Math.round((row.points / row.roundsPlayed) * 10) / 10 : 0;
    // Drop worst round: total minus the lowest single-round total. With fewer
    // than 2 rounds there is nothing to drop (matches the original engine's
    // slice(1) semantics: 1 round → 0).
    row.dropWorstRound =
      row.roundTotals.length >= 2
        ? row.points - Math.min(...row.roundTotals)
        : 0;
    // Classic Buchholz: sum of every opponent's total tournament points.
    row.buchholz = 0;
  }

  // Pass 2 — Buchholz: build the opponent sets from the same normalized LOCKED
  // scores (everyone seated at a table together is a mutual opponent), then sum
  // each opponent's total points. BYEs have no opponents and contribute nothing.
  const opponents = new Map<string, Set<string>>();
  for (const score of normalizedScores) {
    if (score.state !== "LOCKED") continue;
    const ids = score.placements.map((pl) => pl.playerId).filter((id) => map.has(id));
    for (const a of ids) {
      let set = opponents.get(a);
      if (!set) opponents.set(a, (set = new Set()));
      for (const b of ids) if (b !== a) set.add(b);
    }
  }
  for (const row of rows) {
    const set = opponents.get(row.playerId);
    if (!set) continue;
    let sum = 0;
    for (const oppId of set) sum += map.get(oppId)?.points ?? 0;
    row.buchholz = sum;
  }

  const tiebreakers: Tiebreaker[] = rules.tiebreakers;
  // Head-to-head is pairwise and needed inside sort comparators + the
  // rank-equality check — memoize the pairwise sums (sandbox-safe sizes,
  // but comparisons repeat a lot).
  const h2hCache = new Map<string, number>();
  const h2h = (a: Acc, b: Acc): number => {
    const key = `${a.playerId}|${b.playerId}`;
    const cached = h2hCache.get(key);
    if (cached !== undefined) return cached;
    let sum = 0;
    for (const score of normalizedScores) {
      if (score.state !== "LOCKED") continue;
      const ids = new Set(score.placements.map((pl) => pl.playerId));
      if (!ids.has(a.playerId) || !ids.has(b.playerId)) continue;
      sum += score.placements.find((pl) => pl.playerId === a.playerId)?.total ?? 0;
    }
    h2hCache.set(key, sum);
    return sum;
  };
  const cmpTiebreaker = (a: Acc, b: Acc, tb: Tiebreaker): number => {
    switch (tb) {
      case "wins":
        return b.wins - a.wins;
      case "gamePoints":
        return b.gamePoints - a.gamePoints;
      case "tablePoints":
        // Placement-derived points the player personally earned — rewards
        // top placements over game-point grinding among equals on total.
        return b.tablePoints - a.tablePoints;
      case "tiebreakPoints":
        return b.tiebreakPoints - a.tiebreakPoints;
      case "vpPercentage":
        // Sum of per-game victory-point share — a player who scored 20 of the
        // table's 30 VPs banks 67; stronger performances vs the same field
        // break the tie even when the points ladder paid out identically.
        return b.vpPercentage - a.vpPercentage;
      case "margin":
        return b.margin - a.margin;
      case "buchholz":
        return b.buchholz - a.buchholz;
      case "tableStrength":
        // Accumulated table points: the total game points scored at every
        // table the player sat at — credit for facing stronger tables.
        return b.tableStrength - a.tableStrength;
      case "bestPlacement":
        // Lower placement wins (1st beats 2nd); 0 = no placement yet = worst.
        if (a.bestPlacement === 0 && b.bestPlacement === 0) return 0;
        if (a.bestPlacement === 0) return 1;
        if (b.bestPlacement === 0) return -1;
        return a.bestPlacement - b.bestPlacement;
      case "dropWorstRound":
        return b.dropWorstRound - a.dropWorstRound;
      case "headToHead":
        // Pairwise, higher-is-better like every other criterion: whoever
        // earned MORE in the shared tables ranks higher. The ranking
        // partition handles headToHead specially (exactly-two rule — see
        // below), so this case exists to keep the switch exhaustive and the
        // sign honest for any future caller.
        return h2h(b, a) - h2h(a, b);
      default:
        return 0;
    }
  };

  // Sort + rank via recursive partition. Primary = total points; configured
  // tiebreakers then split each tie group in order; Name breaks DISPLAY order
  // inside a full-tie group only — never the rank itself.
  //
  // Two reasons this is a partition instead of a flat comparator cascade,
  // both about headToHead being PAIRWISE while every other criterion is a
  // per-row number:
  //  1. Sign — the comparator must rank the player who earned MORE in the
  //     shared tables higher (an inverted h2h(a,b) − h2h(b,a) rewards losing
  //     the shared game; every other tiebreaker here is higher-is-better).
  //  2. Cycles — among three players, shared tables can cycle (A beat B, B
  //     beat C, C beat A), which makes a flat comparator non-transitive: the
  //     sort order became implementation-defined and the adjacent rank-
  //     marking could even call A and C tied while h2h(A,C) ≠ 0 (via
  //     h2h(A,B) = h2h(B,C) = 0). The standard convention — head-to-head
  //     decides a tie of EXACTLY two players, otherwise it is skipped in
  //     favor of the next criterion — keeps every comparison meaningful and
  //     every rank group a true equivalence class.
  rows.sort((a, b) => b.points - a.points);

  const splitBy = (group: Acc[], tb: Tiebreaker): Acc[][] => {
    const sorted = [...group].sort((a, b) => cmpTiebreaker(a, b, tb));
    const out: Acc[][] = [[sorted[0]]];
    for (let i = 1; i < sorted.length; i++) {
      if (cmpTiebreaker(sorted[i - 1], sorted[i], tb) === 0) out[out.length - 1].push(sorted[i]);
      else out.push([sorted[i]]);
    }
    return out;
  };

  const partition = (group: Acc[], tbIndex: number): Acc[][] => {
    if (group.length <= 1 || tbIndex >= tiebreakers.length) return [group];
    const tb = tiebreakers[tbIndex];
    if (tb === "headToHead") {
      if (group.length === 2) {
        const d = h2h(group[1], group[0]) - h2h(group[0], group[1]);
        // Higher-is-better: whoever earned more in the shared tables first.
        if (d !== 0) return d < 0 ? [[group[0]], [group[1]]] : [[group[1]], [group[0]]];
      }
      // ≥3 players (or a pairwise draw): the criterion cannot split the
      // group honestly — fall through to the next tiebreaker.
      return partition(group, tbIndex + 1);
    }
    return splitBy(group, tb).flatMap((g) => partition(g, tbIndex + 1));
  };

  // Primary points first, then the tiebreaker partition inside each
  // equal-points group.
  const pointGroups: Acc[][] = [];
  for (const row of rows) {
    const last = pointGroups[pointGroups.length - 1];
    if (last && last[0].points === row.points) last.push(row);
    else pointGroups.push([row]);
  }
  const rankGroups = pointGroups.flatMap((g) => partition(g, 0));

  // Competition ranking across groups: equal-on-everything players share a
  // rank; the next group jumps to (players so far) + 1. Display order inside
  // a shared rank is alphabetical.
  const ordered: Acc[] = [];
  for (const group of rankGroups) {
    if (group.length > 1) group.sort((a, b) => a.name.localeCompare(b.name));
    const rank = ordered.length + 1;
    for (const row of group) {
      row.rank = rank;
      row.tied = group.length > 1;
      ordered.push(row);
    }
  }
  return ordered;
}
