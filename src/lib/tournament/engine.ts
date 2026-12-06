// TableTop Prime — seating/pairing engine (reference rebuild).
//
// Multiplayer board-game tournaments seat 3–4 players per table each round.
// This engine groups players into tables of size [minPerTable, maxPerTable],
// avoids rematches where possible (social-golfer constraint), supports Swiss
// (two pairing methods: classic adjacent walk / top-fill + swap search) and
// Round-Robin rotation starts, and handles BYEs.

import type { BracketSeed, RoundFormat, SeatingResult, SeatingTable } from "./types";

/** Deterministic PRNG (mulberry32) — same approach as tabletop-prime-ex. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Canonical key for "these two players shared a table". */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** Build the set of pair keys for every table of past rounds. */
export function buildHistory(pastTables: { playerIds: string[] }[]): Set<string> {
  const keys = new Set<string>();
  for (const table of pastTables) {
    const ids = table.playerIds;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) keys.add(pairKey(ids[i], ids[j]));
    }
  }
  return keys;
}

/** Number of repeated pairs inside one table, given prior history. */
function tablePenalty(playerIds: string[], history: Set<string>): number {
  let penalty = 0;
  for (let i = 0; i < playerIds.length; i++) {
    for (let j = i + 1; j < playerIds.length; j++) {
      if (history.has(pairKey(playerIds[i], playerIds[j]))) penalty++;
    }
  }
  return penalty;
}

function totalPenalty(tables: SeatingTable[], history: Set<string>): number {
  let sum = 0;
  for (const t of tables) sum += tablePenalty(t.playerIds, history);
  return sum;
}

/**
 * Split N players into G groups as evenly as possible.
 * Returns null when group sizes cannot satisfy the [min, max] constraint.
 */
/** Split n players into table sizes honoring min/max. Returns null when no
 *  split fits the bounds exactly. Callers fall back to max-sized chunks —
 *  which can seat a final chunk of 2..min−1 BELOW the stated minimum (a
 *  documented "fewest byes beats strict minimum" trade-off, identical in the
 *  adjacent, sequential and grouped paths; only a final chunk of exactly 1
 *  becomes a BYE). Example: 6 players with min=max=4 → [4, 2]. */
export function splitGroupSizes(n: number, minPerTable: number, maxPerTable: number): number[] | null {
  if (n < 2) return null;
  // Small events: a single table is fine even below minPerTable.
  if (n <= maxPerTable) return [n];
  const gMin = Math.ceil(n / maxPerTable); // fewest tables
  const gMax = Math.floor(n / minPerTable); // most tables
  if (gMax < gMin) return null; // impossible without a BYE
  const g = gMin; // fewest, densest tables → fewest byes
  const base = Math.floor(n / g);
  const extra = n % g;
  const sizes: number[] = [];
  for (let i = 0; i < g; i++) sizes.push(i < extra ? base + 1 : base);
  return sizes.every((s) => s >= minPerTable && s <= maxPerTable) ? sizes : null;
}

/** Deterministic shuffle for the initial rotation order. */
function seededShuffle<T>(arr: T[], rand: () => number): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Stochastic rematch avoidance: random single-player swaps between tables,
 * accepting equal-score moves (plateau walking) to escape local optima,
 * always keeping the best arrangement found. Time-budgeted and deterministic
 * (seeded PRNG) so the same input always yields the same seating.
 *
 * `strict` mode (the adjacent walk's polish pass) works the other way around:
 * any two players may trade seats, but only swaps that STRICTLY reduce the
 * total rematch count are accepted. Classic Swiss principle — score groups
 * bend only when the bend removes a rematch, and the walk's arrangement is
 * never silently shuffled among equal alternatives.
 */
function reduceRematches(
  tables: SeatingTable[],
  history: Set<string>,
  seed: string,
  canSwap: (a: string, b: string) => boolean,
  budgetMs = 60,
  strict = false
): void {
  if (tables.length < 2) return;
  const start = Date.now();
  const rand = mulberry32(hashString(`optimizer:${seed}`));

  const penalties = tables.map((t) => tablePenalty(t.playerIds, history));
  const total = () => penalties.reduce((s, p) => s + p, 0);
  let bestTotal = total();
  if (bestTotal === 0) return;
  const best: string[][] = tables.map((t) => [...t.playerIds]);

  // R60 — two-phase acceptance. Strict hill-climbing alone (accept only
  // strictly-improving swaps) stalls hard on big-table events: 9 tables × 11
  // seats ≈ 500 pair constraints, and a single swap usually reduces one
  // table's rematch count while adding one to the other — no strict
  // improvement, total freeze (measured: 19 rematches at 60ms AND at 6s).
  // Phase 2 therefore allows PLATEAU moves (equal-cost swaps drift the
  // arrangement across flat regions and unblock the descent). Quality is
  // never at risk: the best arrangement seen is tracked and restored at the
  // end, so the returned seating can only be better-or-equal to the walk's.
  const plateauAfter = strict ? budgetMs * 0.5 : 0;

  while (Date.now() - start < budgetMs && bestTotal > 0) {
    const a = Math.floor(rand() * tables.length);
    let b = Math.floor(rand() * tables.length);
    if (b === a) b = (b + 1) % tables.length;
    const ta = tables[a].playerIds;
    const tb = tables[b].playerIds;
    const i = Math.floor(rand() * ta.length);
    const j = Math.floor(rand() * tb.length);

    // Swiss fairness: never move a player past a different score group
    // (sequential mode); unrestricted in strict/adjacent mode.
    if (!canSwap(ta[i], tb[j])) continue;

    const before = penalties[a] + penalties[b];
    [ta[i], tb[j]] = [tb[j], ta[i]];
    const after = tablePenalty(ta, history) + tablePenalty(tb, history);

    const plateauOn = Date.now() - start >= plateauAfter;
    if (plateauOn ? after <= before : after < before) {
      penalties[a] = tablePenalty(ta, history);
      penalties[b] = tablePenalty(tb, history);
      const now = total();
      if (now < bestTotal) {
        bestTotal = now;
        tables.forEach((t, k) => (best[k] = [...t.playerIds]));
      }
    } else {
      // revert
      [ta[i], tb[j]] = [tb[j], ta[i]];
    }
  }

  tables.forEach((t, k) => (t.playerIds = best[k]));
}

/** Count how many of `list`'s members are former tablemates of `who`
 *  (excluding `who` itself and, when given, `skip`). */
function mateCount(who: string, list: string[], history: Set<string>, skip?: string): number {
  let n = 0;
  for (const m of list) {
    if (m === who || m === skip) continue;
    if (history.has(pairKey(who, m))) n++;
  }
  return n;
}

/**
 * R60 — guided repair: deterministic descent-and-kick search.
 *
 * Big-table events broke the old pipeline: the adjacent walk leaves ~2
 * rematch pairs per table (the leftovers table gets most), and the
 * stochastic polisher can't fix it because a single RANDOM swap almost
 * never strictly reduces the total (measured: 3 improving swaps in 194,000
 * tries on a 9-table × 11-seat event). So search deliberately:
 *
 *   1. DESCENT — sweep every seat-swap for every rematch-involved player
 *      and apply the single best strictly-improving one; repeat until no
 *      single swap improves (fast: a full sweep is ~100k pair lookups).
 *   2. KICK — at a single-swap local optimum, apply the least-damaging
 *      swap involving a rematch-involved player (gain 0 preferred), then
 *      descend again. A visited-set of arrangements prevents cycling.
 *
 * Deterministic (fixed scan order, first-best wins ties), respects
 * `canSwap` (score-group integrity in sequential mode), and always
 * restores the best arrangement it saw — the result is never worse than
 * the walk's own output.
 */
function guidedRepair(
  tables: SeatingTable[],
  history: Set<string>,
  canSwap: (a: string, b: string) => boolean,
  maxKicks = 12
): void {
  const totalPenalty = () => tables.reduce((sum, t) => sum + tablePenalty(t.playerIds, history), 0);
  const arrangementHash = () => tables.map((t) => t.playerIds.join(",")).join("|");
  const seen = new Set<string>([arrangementHash()]);

  let bestTotal = totalPenalty();
  if (bestTotal === 0) return;
  const best: string[][] = tables.map((t) => [...t.playerIds]);

  /** Best swap over all (rematch-involved x ↔ any y): strict improvements
   *  when strictOnly, otherwise the least-damaging kick (gain ≤ 0). */
  const findSwap = (strictOnly: boolean): { a: number; i: number; b: number; j: number; gain: number } | null => {
    let bestGain = strictOnly ? 0 : -Infinity;
    let found: { a: number; i: number; b: number; j: number; gain: number } | null = null;
    for (let a = 0; a < tables.length; a++) {
      const ta = tables[a].playerIds;
      for (let i = 0; i < ta.length; i++) {
        const x = ta[i];
        const hx = mateCount(x, ta, history);
        if (hx === 0) continue; // only rematch-involved players can profit
        for (let b = 0; b < tables.length; b++) {
          if (b === a) continue;
          const tb = tables[b].playerIds;
          for (let j = 0; j < tb.length; j++) {
            const y = tb[j];
            if (!canSwap(x, y)) continue;
            // x enters B (y leaves), y enters A (x leaves)
            const gx = mateCount(x, tb, history, y);
            const gy = mateCount(y, ta, history, x);
            const gain = hx + mateCount(y, tb, history) - gx - gy;
            if (gain > bestGain) {
              bestGain = gain;
              found = { a, i, b, j, gain };
              if (strictOnly && gain > 0) return found; // first strict gain in scan order
            }
          }
        }
      }
    }
    return found;
  };

  for (let kicks = 0; ; kicks++) {
    // 1. descent: apply strict improvements until none remains
    for (;;) {
      const s = findSwap(true);
      if (!s) break;
      const ta = tables[s.a].playerIds;
      const tb = tables[s.b].playerIds;
      [ta[s.i], tb[s.j]] = [tb[s.j], ta[s.i]];
    }
    const total = totalPenalty();
    if (total < bestTotal) {
      bestTotal = total;
      tables.forEach((t, k) => (best[k] = [...t.playerIds]));
    }
    if (total === 0 || kicks >= maxKicks) break;

    // 2. kick: least-damaging rematch-involved swap that lands somewhere new
    const kick = findSwap(false);
    let kicked = false;
    if (kick) {
      const ta = tables[kick.a].playerIds;
      const tb = tables[kick.b].playerIds;
      [ta[kick.i], tb[kick.j]] = [tb[kick.j], ta[kick.i]];
      const h = arrangementHash();
      if (!seen.has(h)) {
        seen.add(h);
        kicked = true;
      } else {
        // revisit — undo and stop (further kicks would just chase the cycle)
        [ta[kick.i], tb[kick.j]] = [tb[kick.j], ta[kick.i]];
      }
    }
    if (!kicked) break;
  }

  tables.forEach((t, k) => (t.playerIds = best[k]));
}

/** Lexicographic comparison for the adjacent walk's candidate cost tuple. */
function costLess(a: [number, number, number], b: [number, number, number]): boolean {
  if (a[0] !== b[0]) return a[0] < b[0];
  if (a[1] !== b[1]) return a[1] < b[1];
  return a[2] < b[2];
}

/**
 * Classic Swiss adjacent seating ("1st sits with 2nd, 3rd with 4th").
 *
 * Walks the standings order table by table: each table takes the best
 * remaining player as its seed, then fills the remaining seats one at a
 * time with the candidate minimizing the cost tuple
 *   (rematches with the forming table, score distance to the seed, rank
 *   distance to the seed)
 * — so rematch avoidance, score-group integrity and adjacency are all
 * decided DURING the walk, deterministically. A rematch-blocked seat
 * naturally reaches down the standings for the next fresh opponent (a
 * classic pair-down). The BYE, when one exists, goes to the lowest-ranked
 * player who hasn't had one yet (worst-ranked overall when everyone has).
 *
 * A strict-improvement polish pass (reduceRematches in strict mode) runs
 * afterwards to catch cross-table rematch savings the per-table greedy
 * walk can't see — it may mix score groups only when that removes a
 * rematch, and never wanders among equal arrangements.
 */
function buildAdjacentTables(
  ordered: string[],
  seatedCount: number,
  minPerTable: number,
  maxPerTable: number,
  history: Set<string>,
  points: Record<string, number> | undefined,
  byeHistory: string[]
): { tables: SeatingTable[]; byes: string[] } {
  const byes: string[] = [];
  let pool = ordered;
  let groupSizes: number[];

  const sizes = splitGroupSizes(seatedCount, minPerTable, maxPerTable);
  if (sizes) {
    groupSizes = sizes;
  } else {
    // Same fallback chunks the sequential path builds: max-sized groups
    // until the roster is exhausted. A final chunk of exactly 1 cannot form
    // a table — that seat is the round's BYE.
    const chunks: number[] = [];
    let remaining = seatedCount;
    while (remaining > 0) {
      const s = Math.min(maxPerTable, remaining);
      chunks.push(s);
      remaining -= s;
    }
    if (chunks.length > 0 && chunks[chunks.length - 1] === 1 && ordered.length >= 2) {
      const byeSet = new Set(byeHistory);
      let byeIdx = ordered.length - 1;
      // Lowest-ranked player without a previous BYE (worst overall when
      // every bottom player already had one) — the classic bye ladder.
      for (let i = ordered.length - 1; i >= 0; i--) {
        if (!byeSet.has(ordered[i])) {
          byeIdx = i;
          break;
        }
      }
      byes.push(ordered[byeIdx]);
      pool = ordered.filter((_, i) => i !== byeIdx);
      groupSizes = chunks.slice(0, -1);
    } else {
      groupSizes = chunks;
    }
  }

  const rankOf = new Map(pool.map((id, i) => [id, i]));
  const used = new Set<string>();
  const tables: SeatingTable[] = [];
  let tableNumber = 1;

  for (const size of groupSizes) {
    // Seed = best-ranked player not yet seated.
    const group: string[] = [];
    for (const id of pool) {
      if (!used.has(id)) {
        group.push(id);
        used.add(id);
        break;
      }
    }
    const seedId = group[0];
    const seedPts = points?.[seedId];
    const seedRank = rankOf.get(seedId) ?? 0;

    while (group.length < size) {
      let bestC: string | null = null;
      let bestCost: [number, number, number] | null = null;
      for (const c of pool) {
        if (used.has(c)) continue;
        let rematches = 0;
        for (const m of group) if (history.has(pairKey(c, m))) rematches++;
        const pc = points?.[c];
        const diff = pc !== undefined && seedPts !== undefined ? Math.abs(pc - seedPts) : 0;
        const dist = (rankOf.get(c) ?? 0) - seedRank;
        const cost: [number, number, number] = [rematches, diff, dist];
        // Strict tuple compare; scanning pool in rank order keeps the
        // earliest (most adjacent) candidate on full ties.
        if (bestCost === null || costLess(cost, bestCost)) {
          bestCost = cost;
          bestC = c;
        }
      }
      if (bestC === null) break;
      group.push(bestC);
      used.add(bestC);
    }

    if (group.length >= 2) {
      tables.push({ tableNumber, playerIds: group, isBye: false });
      tableNumber++;
    }
  }

  return { tables, byes };
}

export interface SeatingInput {
  playerIds: string[];
  roundNumber: number;
  format: RoundFormat;
  minPerTable: number;
  maxPerTable: number;
  /** playerIds sorted best-first, used by SWISS grouping. */
  standingsOrder?: string[];
  /** playerId → total points; the adjacent walk uses it as its score-group
   *  signal (sequential swaps no longer key on points alone — see below). */
  standingsPoints?: Record<string, number>;
  /** playerId → competition rank (tied players SHARE the rank). Sequential-
   *  mode swaps are only allowed within a shared rank: equal points alone is
   *  not enough, because tiebreakers can order two same-points players (3rd
   *  vs 4th, no T- badge) and a swap between them would visibly break the
   *  "fill tables straight down the standings" promise. */
  standingsRank?: Record<string, number>;
  /** SWISS pairing method (adjacent when omitted):
   *  - "adjacent": classic walk — 1st sits with 2nd, 3rd with 4th, skipping
   *    past opponents down the standings; the BYE prefers a player who
   *    hasn't had one. Deterministic.
   *  - "sequential": top-fill the standings order into tables, then reduce
   *    rematches with the same-score-group swap optimizer (pre-R53 shape). */
  pairingMethod?: "adjacent" | "sequential";
  /** playerIds who already received a BYE in an earlier round — the adjacent
   *  method's BYE ladder prefers someone who hasn't had one yet. */
  byeHistory?: string[];
  /** Pair keys from all previous rounds. */
  history?: Set<string>;
  seed?: string;
  /** Rematch-optimizer time budget. The default 60ms suits 3-4 seat tables
   *  (the classic board-game event); big-table events (9+ tables × 11 seats
   *  ≈ 500 pair constraints) need a bigger budget — the route scales it with
   *  roster size. Round generation is a one-off organizer action with a
   *  spinner, so even 2.5s reads as "working", not as a hang. */
  optimizerBudgetMs?: number;
}

/* ---------------- Single-elimination bracket (round 80) ---------------- */

export interface BracketTable {
  /** 1-based, assigned in bracket order (seed 1's match is table 1). */
  tableNumber: number;
  /** [higherSeed, lowerSeed] — display order AND the honest story of the match. */
  playerIds: string[];
  /** The persisted seeds for this match ("(1) vs (8)" survives later
   *  standings movement because it is written down at pairing time). */
  seeds: BracketSeed[];
  isBye: boolean;
}

/**
 * Pure single-elimination pairing from an ordered seed list (best first,
 * seeds numbered 1..n). Standard bracket math over the next power of two:
 * seed i meets seed (B+1−i); missing opponents become BYEs that fall to the
 * TOP seeds (the classic rule — the best seed sits out, never the middle).
 * Deterministic: no randomness, no rematch avoidance — the bracket IS the
 * standings' decision, which is exactly its honesty story.
 *
 * Subsequent elim rounds feed the advancing players back in as seeds
 * (winner carries their original seed number), so re-seeding follows the
 * original cut order all the way to the final.
 */
export function assignBracket(seeds: BracketSeed[]): {
  tables: BracketTable[];
  byes: BracketSeed[];
} {
  const ordered = [...seeds].sort((a, b) => a.seed - b.seed);
  const n = ordered.length;
  if (n < 2) throw new Error("A bracket round needs at least 2 seeded players.");
  let B = 1;
  while (B < n) B *= 2;
  const tables: BracketTable[] = [];
  const byes: BracketSeed[] = [];
  for (let i = 1; i <= B / 2; i++) {
    const high = ordered[i - 1];
    const lowSeed = B + 1 - i;
    const low = lowSeed <= n ? ordered[lowSeed - 1] : null;
    if (!low) {
      byes.push(high);
    } else {
      tables.push({
        tableNumber: 0, // renumbered below, in bracket order
        playerIds: [high.playerId, low.playerId],
        seeds: [high, low],
        isBye: false,
      });
    }
  }
  tables.forEach((t, idx) => {
    t.tableNumber = idx + 1;
  });
  return { tables, byes };
}

export function assignTables(input: SeatingInput): SeatingResult {
  const { playerIds, roundNumber, format, minPerTable, maxPerTable } = input;
  const history = input.history ?? new Set<string>();
  const seed = input.seed ?? "tabletop-prime";
  const rand = mulberry32(hashString(`${seed}:${roundNumber}:${format}`));

  const eligible = playerIds.filter(Boolean);
  if (eligible.length < 2) {
    throw new Error("Need at least 2 available players to seat tables.");
  }
  const seated = [...eligible];

  // Players not seated this round get a BYE.
  const byes: string[] = [];

  const sizes = splitGroupSizes(seated.length, minPerTable, maxPerTable);

  // Ordering strategy.
  let ordered: string[];
  if (format === "SWISS" && input.standingsOrder && input.standingsOrder.length > 0) {
    const known = new Set(input.standingsOrder);
    // Standings order first (best→worst), then anyone unranked, deterministic.
    ordered = [
      ...input.standingsOrder.filter((id) => seated.includes(id)),
      ...seededShuffle(seated.filter((id) => !known.has(id)), rand),
    ];
  } else {
    // Round-robin: rotate the deterministic shuffle by round so tables churn.
    const shuffled = seededShuffle(seated, rand);
    const shift = ((roundNumber - 1) * Math.max(1, Math.ceil(shuffled.length / Math.max(1, Math.ceil(shuffled.length / maxPerTable))))) % Math.max(1, shuffled.length);
    ordered = [...shuffled.slice(shift), ...shuffled.slice(0, shift)];
  }

  // Chunk into tables — two SWISS shapes + the round-robin rotation.
  const tables: SeatingTable[] = [];
  const useAdjacent = format === "SWISS" && (input.pairingMethod ?? "adjacent") === "adjacent";
  if (useAdjacent && input.standingsOrder && input.standingsOrder.length > 0) {
    const adjacent = buildAdjacentTables(
      ordered,
      seated.length,
      minPerTable,
      maxPerTable,
      history,
      input.standingsPoints,
      input.byeHistory ?? []
    );
    tables.push(...adjacent.tables);
    byes.push(...adjacent.byes);
  } else {
    let pool = ordered;
    const groupSizes: number[] = [];
    if (sizes) {
      for (const s of sizes) groupSizes.push(s);
    } else {
      // Same fallback the adjacent walk builds: max-sized chunks until the
      // roster is exhausted. A final chunk of exactly 1 cannot form a table
      // — that seat is the round's BYE, and the classic bye ladder applies:
      // lowest-ranked player WITHOUT a previous BYE (worst-ranked overall
      // when everyone has had one). Parity with the adjacent walk — the
      // sequential path used to hand the BYE straight to the last seat, so
      // the same player could sit out twice while another never had one.
      const chunks: number[] = [];
      let remaining = seated.length;
      while (remaining > 0) {
        const s = Math.min(maxPerTable, remaining);
        chunks.push(s);
        remaining -= s;
      }
      if (chunks.length > 0 && chunks[chunks.length - 1] === 1 && ordered.length >= 2) {
        const byeSet = new Set(input.byeHistory ?? []);
        let byeIdx = ordered.length - 1;
        for (let i = ordered.length - 1; i >= 0; i--) {
          if (!byeSet.has(ordered[i])) {
            byeIdx = i;
            break;
          }
        }
        byes.push(ordered[byeIdx]);
        pool = ordered.filter((_, i) => i !== byeIdx);
        chunks.pop();
      }
      for (const s of chunks) groupSizes.push(s);
    }

    let cursor = 0;
    let tableNumber = 1;
    for (const size of groupSizes) {
      const ids = pool.slice(cursor, cursor + size).filter(Boolean);
      if (ids.length >= 2) {
        tables.push({ tableNumber, playerIds: ids, isBye: false });
        tableNumber++;
      }
      cursor += size;
    }
  }

  // Any ordered players not seated (rounding) become byes too — unless the
  // adjacent walk already assigned them through the bye ladder.
  const seatedSet = new Set(tables.flatMap((t) => t.playerIds));
  for (const id of ordered) if (!seatedSet.has(id) && !byes.includes(id)) byes.push(id);

  // Swiss fairness (sequential mode): a swap may never move a player past a
  // DIFFERENT standing. Rank equality — not points equality — is the rule:
  // tiebreakers order same-points players (3rd vs 4th, no T- badge), and
  // swapping them across tables would contradict the standings the organizer
  // just read "straight down". Only players the board renders as
  // interchangeable (a shared, tied rank) may trade seats. Adjacent mode and
  // round-robin stay unrestricted (classic pair-down behavior is documented).
  const canSwapSeats =
    useAdjacent || format !== "SWISS"
      ? () => true
      : (x: string, y: string) => {
          const rx = input.standingsRank?.[x];
          const ry = input.standingsRank?.[y];
          if (rx === undefined && ry === undefined) return true; // both unranked
          if (rx === undefined || ry === undefined) return false;
          // Rank equality already implies equal points; the points check is a
          // belt-and-braces guard for callers that pass points without ranks.
          return rx === ry && input.standingsPoints?.[x] === input.standingsPoints?.[y];
        };

  // Phase 1 — guided repair: deterministic best-improvement descent (R60).
  // The adjacent walk leaves a few rematch pairs per table on big events;
  // this sweep finds the improving swaps the stochastic phase provably
  // cannot (a random swap strictly improved only 3 of 194,000 tries).
  guidedRepair(tables, history, canSwapSeats);

  // Phase 2 — stochastic polisher: time-budgeted random swaps for whatever
  // the descent couldn't reach (plateau moves escape local optima when the
  // budget allows; the best arrangement seen is always the one returned).
  reduceRematches(
    tables,
    history,
    `${seed}:${roundNumber}:${format}`,
    canSwapSeats,
    input.optimizerBudgetMs ?? 60,
    useAdjacent
  );

  // Renumber tables 1..n after swaps (order preserved, numbering normalized).
  tables.forEach((t, i) => (t.tableNumber = i + 1));

  return {
    tables,
    rematchCount: totalPenalty(tables, history),
    byes,
  };
}

/**
 * R71 groups/pools ("llaves"): seat each group INDEPENDENTLY, then merge.
 *
 * Players sharing a `groupBy` label only ever seat against each other —
 * Group A's 20 players and Group B's 19 each run their own mini-tournament
 * inside the shared event (same rounds, same rules, own podium). The open
 * pool ("" = no label) is just another partition, so a mixed roster works:
 * labeled players in their pools, everyone else together.
 *
 * Mechanics:
 * - Swiss seeding, score-group swaps and the BYE ladder all receive the
 *   GROUP's slice of the standings/history, so ranking stays meaningful
 *   within the pool (cross-group points would poison the adjacent walk).
 * - Table numbers run continuously across pools in label order (A's tables,
 *   then B's…) — the floor reads one unified round sheet.
 * - BYEs merge into the shared BYE seat at the end of the round.
 * - One label with a single member seats nobody → BYE (a pool of one can't
 *   fill a table).
 * - Ungrouped events (one empty-label partition) shortcut to a single
 *   assignTables call with the original seed — byte-identical to pre-R71.
 */
export function assignGroupTables(input: SeatingInput & {
  /** playerId → group label ("" for the open pool). */
  groupBy: Record<string, string>;
}): SeatingResult {
  const keys = [...new Set(input.playerIds.map((id) => input.groupBy[id] ?? ""))].sort((a, b) =>
    a.localeCompare(b)
  );
  if (keys.length <= 1) {
    // No labels (or everything under one label): the classic path, untouched.
    return assignTables(input);
  }

  const tables: SeatingTable[] = [];
  const byes: string[] = [];
  let rematchCount = 0;

  for (const key of keys) {
    const members = input.playerIds.filter((id) => (input.groupBy[id] ?? "") === key);
    if (members.length < 2) {
      // A pool of one (late joiner, last-minute label) can't fill a table.
      byes.push(...members);
      continue;
    }
    const memberSet = new Set(members);
    const groupSeating = assignTables({
      ...input,
      playerIds: members,
      standingsOrder: input.standingsOrder?.filter((id) => memberSet.has(id)),
      standingsPoints: input.standingsPoints
        ? Object.fromEntries(Object.entries(input.standingsPoints).filter(([id]) => memberSet.has(id)))
        : undefined,
      standingsRank: input.standingsRank
        ? Object.fromEntries(Object.entries(input.standingsRank).filter(([id]) => memberSet.has(id)))
        : undefined,
      byeHistory: input.byeHistory?.filter((id) => memberSet.has(id)),
      // Distinct seed per pool so parallel round-robin rotations don't repeat
      // the same shuffle pattern across labels.
      seed: `${input.seed ?? "tabletop-prime"}:${key || "open"}`,
      optimizerBudgetMs: Math.min(
        300,
        (input.optimizerBudgetMs ?? 60) * (members.length / Math.max(1, input.playerIds.length)) + 30
      ),
    });
    // Offset captured BEFORE the push loop — tables.length grows as tables
    // land, and a live offset would renumber the 2nd+ tables of a pool
    // (the 1,3,3 bug the groups QA caught on its first run).
    const offset = tables.length;
    for (const table of groupSeating.tables) {
      table.tableNumber += offset;
      tables.push(table);
    }
    byes.push(...groupSeating.byes);
    rematchCount += groupSeating.rematchCount;
  }

  return { tables, rematchCount, byes };
}
