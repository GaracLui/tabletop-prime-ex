// TableTop Prime — shared tournament domain types (reference rebuild)

export type EventStatus = "DRAFT" | "CHECK_IN" | "ACTIVE" | "FINISHED";
export type ScoreState = "MISSING" | "PENDING_CONFIRM" | "LOCKED" | "DISPUTED";
export type RoundFormat = "SWISS" | "ROUND_ROBIN" | "SINGLE_ELIM";

/** One bracket seed: standings position at the moment the cut was made
 *  (1 = best). Persisted on elim pairings so "(1) vs (8)" stays honest even
 *  after later results shift the live standings. */
export interface BracketSeed {
  playerId: string;
  seed: number;
}
/**
 * Standings tiebreakers, applied left to right after primary total points.
 *  - tiebreakPoints: the in-game secondary stat organizers enter per player
 *    at score time (remaining resources, tiebreak VP, …).
 *  - vpPercentage: per locked game, the player's share of the table's total
 *    victory points as a percentage (rounded per game), summed across rounds
 *    — the classic "sum of VP%" tiebreaker. BYEs and zero-VP tables add
 *    nothing.
 *  - headToHead: points earned in tables shared with the tied opponent(s).
 *    Pairwise, so it only decides a tie of EXACTLY two players — among three
 *    or more the shared tables can cycle (A beat B, B beat C, C beat A), and
 *    the criterion is skipped in favor of the next one (standard convention;
 *    also the only way rank groups stay true equivalence classes).
 *  - tablePoints: the placement-derived points the player personally earned
 *    (base points, excluding game/bonus points) — rewards top placements
 *    over grinding game points among players level on total points.
 *  - margin: game points vs the table average, summed across locked rounds.
 *  - buchholz: sum of total tournament points of every opponent faced.
 *  - tableStrength: accumulated table points — the total game points scored
 *    at every table the player sat at (original-app TABLE_STRENGTH).
 *  - bestPlacement: best single-round placement (1st beats 2nd; none = worst).
 *  - dropWorstRound: total points minus the worst single-round total.
 * The legacy "points" value is filtered out on parse — it IS the primary sort.
 */
export type Tiebreaker =
  | "wins"
  | "gamePoints"
  | "tablePoints"
  | "tiebreakPoints"
  | "vpPercentage"
  | "headToHead"
  | "margin"
  | "buchholz"
  | "tableStrength"
  | "bestPlacement"
  | "dropWorstRound";
export const TIEBREAKER_VALUES: Tiebreaker[] = [
  "wins",
  "gamePoints",
  "tablePoints",
  "tiebreakPoints",
  "vpPercentage",
  "headToHead",
  "margin",
  "buchholz",
  "tableStrength",
  "bestPlacement",
  "dropWorstRound",
];

/** How tied placements at one table translate into placement points.
 *  - each: every tied player gets the points of the highest covered placement.
 *  - split: the points of the whole covered placement range are split evenly
 *    (chess-style halving), floored to keep integer points. */
export type TiedPlacementPolicy = "each" | "split";

/** How a BYE seat's points are determined.
 *  - fixed: a constant consolation (rules.byePoints, or the round's override).
 *  - average: the floor of the player's average total across their OTHER real
 *    (placement ≥ 1) LOCKED, standings-countable scores — the classic
 *    "average of your rounds" BYE (Malifaux/Infinity style). Derived at READ
 *    time from the whole event, so it updates live as more rounds lock in;
 *    a player with no other locked rounds currently earns 0. */
export type ByeAwardMode = "fixed" | "average";

/** Which point components count toward a player's total. Not every event
 *  scores position + game + bonus: a pure race event may count placements
 *  only, a point-race game (Malifaux-style) may count game points only, and
 *  bonus modifiers are optional everywhere. Disabled components are STILL
 *  recorded (history, exports, tiebreakers like gamePoints/tablePoints keep
 *  working) — they just don't flow into the total. At least one must be on.
 *  Like the tie policy, this is a convention re-derived at read time: a
 *  toggle re-scores every locked table coherently (see rescorePlacements). */
export interface ScoreComponents {
  /** Placement-derived points (rules.placementPoints + tie policy). */
  position: boolean;
  /** Raw in-game score entered per player. */
  game: boolean;
  /** Organizer modifier entered per player. */
  bonus: boolean;
}

export const DEFAULT_SCORE_COMPONENTS: ScoreComponents = {
  position: true,
  game: true,
  bonus: true,
};

/** Judge-call escalation thresholds for THIS event (minutes a call may sit
 *  unhelped before the queue turns amber, then rose). Pacing is per-event:
 *  a 40-player multi-day major triages differently from a 12-player club
 *  night. Pure queue cosmetics — never affects scoring or any recorded data,
 *  so unlike the point values it stays editable on frozen events. */
export interface JudgeSla {
  warnMinutes: number;
  urgentMinutes: number;
}

export const DEFAULT_JUDGE_SLA: JudgeSla = { warnMinutes: 3, urgentMinutes: 8 };

export interface ScoringRules {
  /** Index 0 = points for 1st place at the table, etc. */
  placementPoints: number[];
  /** Consolation points for a BYE round (fixed mode). */
  byePoints: number;
  /** Event-default BYE award mode; a round may override it. */
  byeAwardMode: ByeAwardMode;
  /** Standings sort order, applied left to right after primary points.
   *  Empty array = ties stay ties (shared positions). */
  tiebreakers: Tiebreaker[];
  /** Points policy for shared placements at a table. */
  tiedPlacementPolicy: TiedPlacementPolicy;
  /** Which components flow into the total (see ScoreComponents). */
  components: ScoreComponents;
  /** Judge-call queue escalation thresholds (see JudgeSla). */
  judgeSla: JudgeSla;
}

export interface Placement {
  playerId: string;
  /** 1-based seat placement at the table. Ties share the same value
   *  (shared victory): [1,1,3,4] — competition ranking. */
  placement: number;
  /** Raw in-game score (VP, coins, whatever the game tracks). */
  gamePoints: number;
  /** Organizer modifier on top of placement + game points. */
  bonus: number;
  /** In-game secondary stat for tiebreaking (remaining resources, …). */
  tiebreakPoints: number;
  /** Points derived from placement via rules.placementPoints (+ tie policy). */
  basePoints: number;
  /** Sum of the components enabled by rules.components (default all):
   *  basePoints + gamePoints + bonus. BYE consolation rows (placement 0)
   *  bypass the components — the award IS their total. */
  total: number;
}

export interface Standing {
  playerId: string;
  name: string;
  /** Competition rank — tied players share the same number (1,1,3…). */
  rank: number;
  /** True when this rank is shared with at least one other player. */
  tied: boolean;
  roundsPlayed: number;
  wins: number;
  gamePoints: number;
  /** Sum of the in-game tiebreak stat across locked, countable rounds. */
  tiebreakPoints: number;
  /** Sum over locked countable games of the player's share of the table's
   *  total victory points, in percent (each game rounded to an integer).
   *  BYE rounds and zero-VP tables contribute nothing. */
  vpPercentage: number;
  /** Sum of placement-derived base points (excludes game/bonus points). */
  tablePoints: number;
  /** game points vs table average, summed (margin tiebreaker basis). */
  margin: number;
  /** Sum of opponents' total points (Buchholz tiebreaker basis). */
  buchholz: number;
  /** Sum of total game points at every table played (table-strength basis). */
  tableStrength: number;
  /** Best single-round placement (1 = best; 0 = no placement yet). */
  bestPlacement: number;
  /** Total points minus the lowest single-round total (drop-worst basis). */
  dropWorstRound: number;
  points: number;
  /** Average points per round played — shown as a tiebreak detail. */
  avgPoints: number;
}

export interface SeatingTable {
  tableNumber: number; // 0 = BYE table
  playerIds: string[];
  isBye: boolean;
}

export interface SeatingResult {
  tables: SeatingTable[];
  /** How many repeated pairs from previous rounds this seating contains. */
  rematchCount: number;
  byes: string[];
}

export const DEFAULT_SCORING_RULES: ScoringRules = {
  placementPoints: [5, 3, 2, 1],
  byePoints: 1,
  byeAwardMode: "fixed",
  tiebreakers: ["wins", "gamePoints"],
  tiedPlacementPolicy: "each",
  components: DEFAULT_SCORE_COMPONENTS,
  judgeSla: DEFAULT_JUDGE_SLA,
};

/** Defensive parse of the stored components blob: non-boolean fields fall
 *  back to true, and an all-off blob would zero every total — coerced back
 *  to the default so a corrupt rule set can never blank the scoreboard. */
function parseScoreComponents(raw: unknown): ScoreComponents {
  const r = (raw ?? {}) as Partial<Record<keyof ScoreComponents, unknown>>;
  const out: ScoreComponents = {
    position: typeof r.position === "boolean" ? r.position : true,
    game: typeof r.game === "boolean" ? r.game : true,
    bonus: typeof r.bonus === "boolean" ? r.bonus : true,
  };
  if (!out.position && !out.game && !out.bonus) return DEFAULT_SCORE_COMPONENTS;
  return out;
}

export function parseScoringRules(json: string | null | undefined): ScoringRules {
  try {
    const raw = json ? JSON.parse(json) : {};
    const placementPoints = Array.isArray(raw.placementPoints)
      ? raw.placementPoints.map((n: unknown) => Number(n)).filter((n: number) => Number.isFinite(n))
      : DEFAULT_SCORING_RULES.placementPoints;
    // Legacy stored rules may contain the implicit "points" primary — it is
    // the sort itself, never a displayable tiebreaker. Unknown values dropped.
    const tiebreakers = Array.isArray(raw.tiebreakers)
      ? (raw.tiebreakers as unknown[]).filter(
          (tb): tb is Tiebreaker => typeof tb === "string" && (TIEBREAKER_VALUES as string[]).includes(tb)
        )
      : DEFAULT_SCORING_RULES.tiebreakers;
    return {
      placementPoints: placementPoints.length > 0 ? placementPoints : DEFAULT_SCORING_RULES.placementPoints,
      byePoints: Number.isFinite(Number(raw.byePoints)) ? Number(raw.byePoints) : DEFAULT_SCORING_RULES.byePoints,
      byeAwardMode: raw.byeAwardMode === "average" ? "average" : "fixed",
      tiebreakers,
      tiedPlacementPolicy: raw.tiedPlacementPolicy === "split" ? "split" : "each",
      components: parseScoreComponents(raw.components),
      judgeSla: parseJudgeSla(raw.judgeSla),
    };
  } catch {
    return DEFAULT_SCORING_RULES;
  }
}

/** Defensive parse of the judge-SLA blob: out-of-range or inverted thresholds
 *  (urgent ≤ warn would make the escalation ladder incoherent) fall back to
 *  the defaults instead of half-trusting a corrupt or hand-edited blob.
 *  Exported so preset sanitizers (localStorage, create-event normalize) share
 *  the exact same policy as the API's read-time parse. */
export function parseJudgeSla(raw: unknown): JudgeSla {
  const r = (raw ?? {}) as Partial<Record<keyof JudgeSla, unknown>>;
  const clampInt = (v: unknown, min: number, max: number): number | null => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  };
  const warn = clampInt(r.warnMinutes, 1, 240);
  const urgent = clampInt(r.urgentMinutes, 2, 240);
  if (warn === null || urgent === null || urgent <= warn) return DEFAULT_JUDGE_SLA;
  return { warnMinutes: warn, urgentMinutes: urgent };
}

/** The BYE award mode actually in effect for a round: the per-round override
 *  when present, else the event's scoring rules. */
export function effectiveByeMode(
  roundOverride: string | null | undefined,
  rules: Pick<ScoringRules, "byeAwardMode">
): ByeAwardMode {
  if (roundOverride === "fixed" || roundOverride === "average") return roundOverride;
  return rules.byeAwardMode;
}

/**
 * Base points for a group of players tied at `placement` covering `groupSize`
 * consecutive competition ranks (e.g. two players tied at 1st cover ranks 1–2).
 *  - "each": every tied player gets the top covered placement's points.
 *  - "split": the covered placements' points are pooled and split evenly
 *    (chess-style), floored to keep integer points.
 *
 * The policy is deliberately editable mid-event (it is a scoring convention,
 * not a point value) — readers MUST re-derive points via rescorePlacements
 * so a policy change re-scores history coherently instead of splitting the
 * event into before/after point regimes.
 */
export function tiedBasePoints(
  placement: number,
  groupSize: number,
  rules: ScoringRules
): number {
  const pp = rules.placementPoints;
  if (rules.tiedPlacementPolicy === "split") {
    let pool = 0;
    for (let i = placement; i < placement + groupSize; i++) pool += pp[i - 1] ?? 0;
    return Math.floor(pool / groupSize);
  }
  return pp[placement - 1] ?? 0;
}

/**
 * A table row's total under the event's component toggles: the enabled parts
 * of (placement base + game points + bonus). Disabled parts are still shown
 * and exported — they just don't count. BYE consolation rows (placement 0)
 * are NOT routed through here: their award is their total by definition.
 */
export function placementTotal(
  basePoints: number,
  gamePoints: number,
  bonus: number,
  components: ScoreComponents
): number {
  return (
    (components.position ? basePoints : 0) +
    (components.game ? gamePoints : 0) +
    (components.bonus ? bonus : 0)
  );
}
