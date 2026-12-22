// Serialization: DB rows → typed API DTOs. All JSON-string columns are parsed
// here exactly once so the client never touches raw strings.

import type { Pairing, Player, Round, TableScore } from "@prisma/client";
import { applyByeAwards, buildByeAverages, rescorePlacements, type ByeAverages } from "./scoring";
import { effectiveByeMode, parseScoringRules, type BracketSeed, type ByeAwardMode, type Placement, type ScoreState, type ScoringRules } from "./types";
import { asEventTier, type EventTier } from "@/lib/tiers";

export interface ApiPlayer {
  id: string;
  name: string;
  // R71 groups/pools ("llaves"): free-form label; null = the open pool.
  group: string | null;
  checkedIn: boolean;
  dropped: boolean;
  createdAt: string;
}

export interface ApiTableScore {
  id: string;
  pairingId: string;
  tableNumber: number;
  round: number;
  state: ScoreState;
  placements: Placement[];
  /** R92: true while a challenge is under review — `placements` stays the
   *  confirmed (still-counting) result and `disputedPlacements` holds the
   *  proposal the desk can accept by confirming. */
  disputed: boolean;
  disputedPlacements: Placement[] | null;
  note: string | null;
  /** Last-writer attribution — who entered this score (verified staff name). */
  enteredBy: string | null;
  updatedAt: string;
}

export interface ApiPairing {
  id: string;
  roundId: string;
  tableNumber: number;
  playerIds: string[];
  /** R80 bracket: persisted "{playerId, seed}" list for elim matches; null
   *  for Swiss/round-robin rounds. */
  seeds: BracketSeed[] | null;
  score: ApiTableScore | null;
}

export interface ApiRound {
  id: string;
  number: number;
  format: string;
  /** How this SWISS seating was built: "adjacent" (classic walk) |
   *  "sequential" (top-fill + swap optimizer). Null = legacy round paired
   *  before R53 (reads as adjacent — the engine default). */
  pairingMethod: string | null;
  /** Side round (playoff/consolation) numbered after the regular schedule. */
  isBonus: boolean;
  label: string | null;
  /** Exhibition rounds are scored but excluded from standings + Swiss seeding. */
  countsTowardStandings: boolean;
  /** Per-round table-size override actually used when pairing (null = event defaults). */
  minPerTableOverride: number | null;
  maxPerTableOverride: number | null;
  /** Per-round BYE consolation points (null = the event's scoring rules). */
  byePointsOverride: number | null;
  /** Per-round BYE award mode override (null = the event's scoring rules). */
  byeAwardModeOverride: string | null;
  /** SINGLE_ELIM only: the cut that seeded this bracket ("Top 8"). Null for
   *  Swiss/RR rounds and for later bracket rounds (winners advance). */
  cutSize: number | null;
  pairings: ApiPairing[];
  stats: { total: number; missing: number; pending: number; locked: number; disputed: number };
}

export interface ApiEventSummary {
  id: string;
  name: string;
  gameName: string;
  description: string | null;
  /** Optional Spanish variant (R69) — venue/share render it for es viewers. */
  descriptionEs: string | null;
  status: string;
  currentRound: number;
  totalRounds: number;
  minPlayersPerTable: number;
  maxPlayersPerTable: number;
  eventCode: string;
  published: boolean;
  /** Public origin for the venue QR/link — null = this device's address. */
  publicBaseUrl: string | null;
  /** True when an organizer passcode is set (mutations require it). */
  passcodeProtected: boolean;
  /** Device ownership (account layer): claimed = some browser owns this
   *  event; owned = the CALLING device is that browser. Unclaimed (legacy)
   *  events stay listed on every device until claimed. With PROD-002
   *  accounts, an event linked to the signed-in organizer's account is ALSO
   *  "claimed", and `accountOwned` marks that durable cross-device link
   *  (distinct from the per-browser `owned`). */
  claimed: boolean;
  owned: boolean;
  /** True when the event is linked to the VIEWER's signed-in organizer
   *  account (PROD-002) — "this account", on any device. */
  accountOwned: boolean;
  /** PROD-001 — the event's plan tier ("free" | "pro"); drives the roster
   *  ceiling shown and enforced everywhere (see src/lib/tiers.ts). */
  tier: EventTier;
  /** Scoring rules in effect — exposed on the summary so "duplicate event"
   * can prefill a new event without a detail round-trip. */
  scoringRules: ScoringRules;
  /** Running round timer (venue countdown) — null when stopped/never started.
   *  `startedAt` is the server-stamped start instant; clients compute the
   *  remaining time as startedAt + durationMin − now. */
  roundTimer: { startedAt: string; durationMin: number } | null;
  playerCount: number;
  checkedInCount: number;
  createdAt: string;
}

export interface ApiEventDetail extends ApiEventSummary {
  scoringRules: ScoringRules;
  players: ApiPlayer[];
  rounds: ApiRound[];
}

export function serializePlayer(p: Player): ApiPlayer {
  return {
    id: p.id,
    name: p.name,
    group: p.group ?? null,
    checkedIn: p.checkedIn,
    dropped: p.dropped,
    createdAt: p.createdAt.toISOString(),
  };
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

/** Event-wide average-BYE context for honest serialization: the averages plus
 *  which rounds actually award them. Fixed-mode BYE rows keep their stored
 *  consolation — only average-mode rounds re-derive. */
export interface ByeAwardContext {
  averages: ByeAverages;
  modeFor: (round: number) => ByeAwardMode;
}

/** Serialize with honest BYE data: placements are re-derived under the CURRENT
 *  rules, and average-mode BYE rows are re-derived from the event-wide
 *  averages (the stored snapshot is just a cache). */
export function serializeScore(
  s: TableScore,
  rules?: ScoringRules,
  byeCtx?: ByeAwardContext
): ApiTableScore {
  const placements = parsePlacements(s.placementsJson);
  let derived = rules ? rescorePlacements(placements, rules) : placements;
  if (rules && byeCtx && byeCtx.modeFor(s.round) === "average") {
    derived = applyByeAwards(derived, byeCtx.averages);
  }
  return {
    id: s.id,
    pairingId: s.pairingId,
    tableNumber: s.tableNumber,
    round: s.round,
    state: s.state as ScoreState,
    // With rules in hand, re-derive base/total under the CURRENT rules — a
    // mid-event tie-policy change must re-score history coherently everywhere
    // (score cards, player journey, venue screens), not just in standings.
    placements: derived,
    // R92 dispute review: the confirmed result keeps counting; the proposal
    // rides alongside so the desk can compare both before accepting.
    disputed: !!s.disputedPlacementsJson,
    disputedPlacements: s.disputedPlacementsJson
      ? rules
        ? rescorePlacements(parsePlacements(s.disputedPlacementsJson), rules)
        : parsePlacements(s.disputedPlacementsJson)
      : null,
    note: s.note,
    enteredBy: s.enteredBy ?? null,
    updatedAt: s.updatedAt.toISOString(),
  };
}

export function serializePairing(
  p: Pairing & { score: TableScore | null },
  rules?: ScoringRules,
  byeCtx?: ByeAwardContext
): ApiPairing {
  let playerIds: string[] = [];
  try {
    const parsed = JSON.parse(p.playerIdsJson);
    if (Array.isArray(parsed)) playerIds = parsed;
  } catch {
    playerIds = [];
  }
  return {
    id: p.id,
    roundId: p.roundId,
    tableNumber: p.tableNumber,
    playerIds,
    // R80 bracket: persisted seeds for elim matches (null otherwise).
    seeds: parseSeeds(p.seedsJson),
    score: p.score ? serializeScore(p.score, rules, byeCtx) : null,
  };
}

function parseSeeds(json: string | null): BracketSeed[] | null {
  if (!json) return null;
  try {
    const arr = JSON.parse(json);
    if (!Array.isArray(arr)) return null;
    return arr.filter(
      (s): s is BracketSeed =>
        s && typeof s === "object" && typeof (s as BracketSeed).playerId === "string" && typeof (s as BracketSeed).seed === "number"
    );
  } catch {
    return null;
  }
}

export function serializeRound(
  r: Round & { pairings: Array<Pairing & { score: TableScore | null }> },
  rules?: ScoringRules,
  byeCtx?: ByeAwardContext
): ApiRound {
  const pairings = r.pairings.map((p) => serializePairing(p, rules, byeCtx));
  const stats = { total: pairings.length, missing: 0, pending: 0, locked: 0, disputed: 0 };
  for (const p of pairings) {
    const state = p.score?.state ?? "MISSING";
    if (state === "MISSING") stats.missing++;
    else if (state === "PENDING_CONFIRM") stats.pending++;
    else if (state === "LOCKED") stats.locked++;
    else if (state === "DISPUTED") stats.disputed++;
  }
  return {
    id: r.id,
    number: r.number,
    format: r.format,
    pairingMethod: r.pairingMethod,
    isBonus: r.isBonus,
    label: r.label,
    countsTowardStandings: r.countsTowardStandings,
    minPerTableOverride: r.minPerTableOverride,
    maxPerTableOverride: r.maxPerTableOverride,
    byePointsOverride: r.byePointsOverride,
    byeAwardModeOverride: r.byeAwardModeOverride ?? null,
    cutSize: r.cutSize ?? null,
    pairings,
    stats,
  };
}

type EventRow = {
  id: string;
  name: string;
  gameName: string;
  description: string | null;
  descriptionEs?: string | null;
  status: string;
  currentRound: number;
  totalRounds: number;
  minPlayersPerTable: number;
  maxPlayersPerTable: number;
  eventCode: string;
  published: boolean;
  /** Public origin for the venue QR/link — null = this device's address. */
  publicBaseUrl?: string | null;
  /** scrypt hash — never serialized; only its presence is exposed. */
  passcodeHash?: string | null;
  /** Device owner hash — compared against the caller's key, never serialized. */
  ownerKeyHash?: string | null;
  /** PROD-002 — organizer account link (presence only; id compared against
   *  the viewer's session, never serialized). */
  organizerAccountId?: string | null;
  /** PROD-001 — stored tier; junk/legacy values coerce to "free". */
  tier?: string | null;
  scoringRulesJson: string;
  /** Round timer instants (venue countdown) — null-safe; both absent = off. */
  roundStartedAt?: Date | null;
  roundDurationMin?: number | null;
  createdAt: Date;
  players?: Array<{ checkedIn: boolean; dropped: boolean }>;
};

export function serializeEventSummary(
  e: EventRow,
  viewerOwnerHash?: string | null,
  viewerAccountId?: string | null
): ApiEventSummary {
  const players = e.players ?? [];
  return {
    id: e.id,
    name: e.name,
    gameName: e.gameName,
    description: e.description,
    descriptionEs: e.descriptionEs ?? null,
    status: e.status,
    currentRound: e.currentRound,
    totalRounds: e.totalRounds,
    minPlayersPerTable: e.minPlayersPerTable,
    maxPlayersPerTable: e.maxPlayersPerTable,
    eventCode: e.eventCode,
    published: e.published,
    publicBaseUrl: e.publicBaseUrl ?? null,
    // Light organizer auth: the client only learns WHETHER a passcode is set.
    passcodeProtected: !!e.passcodeHash,
    // Ownership is exposed as booleans — the hashes/ids never leave. A
    // device match OR an account match (PROD-002) makes an event "owned";
    // `accountOwned` distinguishes the durable account link so the UI can
    // say "this account" on a different browser.
    claimed: !!e.ownerKeyHash || !!e.organizerAccountId,
    owned: (!!e.ownerKeyHash && e.ownerKeyHash === viewerOwnerHash) || (!!e.organizerAccountId && !!viewerAccountId && e.organizerAccountId === viewerAccountId),
    accountOwned: !!e.organizerAccountId && !!viewerAccountId && e.organizerAccountId === viewerAccountId,
    // PROD-001: coerce the stored tier (fail-closed to "free" for junk).
    tier: asEventTier(e.tier),
    scoringRules: parseScoringRules(e.scoringRulesJson),
    roundTimer:
      e.roundStartedAt && typeof e.roundDurationMin === "number"
        ? { startedAt: e.roundStartedAt.toISOString(), durationMin: e.roundDurationMin }
        : null,
    playerCount: players.length,
    checkedInCount: players.filter((p) => p.checkedIn && !p.dropped).length,
    createdAt: e.createdAt.toISOString(),
  };
}

export function serializeEventDetail(
  e: EventRow & {
    players: Player[];
    rounds: Array<Round & { pairings: Array<Pairing & { score: TableScore | null }> }>;
  },
  viewerOwnerHash?: string | null
): ApiEventDetail {
  const rules = parseScoringRules(e.scoringRulesJson);
  // Event-wide average-BYE context from the standings-countable LOCKED scores
  // (exhibition rounds excluded), rescored under the CURRENT rules first —
  // every round card then shows the same honest BYE award the standings use.
  const feederRows = e.rounds
    .filter((r) => !(r.isBonus && !r.countsTowardStandings))
    .flatMap((r) =>
      r.pairings
        .map((p) => p.score)
        .filter((s): s is TableScore => !!s && s.state === "LOCKED")
        .map((s) => ({ state: s.state, placements: rescorePlacements(parsePlacements(s.placementsJson), rules) }))
    );
  const byeAverages = buildByeAverages(feederRows);
  const modeByRound = new Map(e.rounds.map((r) => [r.number, effectiveByeMode(r.byeAwardModeOverride, rules)]));
  const byeCtx: ByeAwardContext = { averages: byeAverages, modeFor: (round) => modeByRound.get(round) ?? rules.byeAwardMode };
  return {
    ...serializeEventSummary(e as EventRow, viewerOwnerHash),
    scoringRules: rules,
    players: e.players.map(serializePlayer).sort((a, b) => a.name.localeCompare(b.name)),
    rounds: e.rounds.map((r) => serializeRound(r, rules, byeCtx)).sort((a, b) => a.number - b.number),
  };
}
