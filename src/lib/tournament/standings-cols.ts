// Optional standings columns (round 55) — the tiebreaker bases the engine
// already computes for every row (see Standing in types.ts) as OPT-IN table
// columns, on top of the fixed core (# / player / rounds / wins / game pts /
// points; the venue adds its component-gated placement-pts column).
//
// One canonical list + sanitizer shared by BOTH surfaces:
// - organizer standings tab (ttprime:standings-cols)
// - public venue screen (extends round 34's ttprime:venue-cols)
// Values are always server-computed; this only decides visibility, so a
// device preference can never change the numbers themselves.

export type StandingsCol =
  | "tablePoints"
  | "tiebreakPoints"
  | "vpPercentage"
  | "margin"
  | "buchholz"
  | "tableStrength"
  | "bestPlacement"
  | "dropWorstRound"
  | "avgPoints";

/** Stable render/persist order. */
export const STANDINGS_COLS: StandingsCol[] = [
  "tablePoints",
  "tiebreakPoints",
  "vpPercentage",
  "margin",
  "buchholz",
  "tableStrength",
  "bestPlacement",
  "dropWorstRound",
  "avgPoints",
];

export type StandingsColsState = Record<StandingsCol, boolean>;

export const DEFAULT_STANDINGS_COLS: StandingsColsState = {
  tablePoints: false,
  tiebreakPoints: false,
  vpPercentage: false,
  margin: false,
  buchholz: false,
  tableStrength: false,
  bestPlacement: false,
  dropWorstRound: false,
  avgPoints: false,
};

/** Parse a stored preference blob; unknown names and non-booleans fall back
 *  to the default (off) so a stale or corrupted entry can never force a
 *  column on. */
export function sanitizeStandingsCols(raw: string | null): StandingsColsState {
  let parsed: unknown = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    return { ...DEFAULT_STANDINGS_COLS };
  }
  const obj = (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_STANDINGS_COLS };
  for (const col of STANDINGS_COLS) {
    if (typeof obj[col] === "boolean") out[col] = obj[col] as boolean;
  }
  return out;
}
