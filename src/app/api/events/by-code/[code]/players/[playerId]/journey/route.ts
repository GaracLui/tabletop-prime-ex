// GET /api/events/by-code/[code]/players/[playerId]/journey — public player
// statistics for the venue screen (R75).
//
// The venue standings already show every player's totals; this endpoint adds
// the round-by-round breakdown behind them (the public mirror of the
// organizer's journey dialog). Ground rules, all inherited from the by-code
// payload's audit posture:
// - Fail-closed: unknown code → 404; unknown player → 404 (no existence
//   probing); unpublished event → 404 STANDINGS_HIDDEN (exactly the same
//   visibility policy as standings/recent — nothing leaks early).
// - Only LOCKED results carry numbers. Pending/confirmed-but-unconfirmed
//   tables surface as a state, never as scores (the venue already shows
//   those states on the tables grid, so this is the same information class).
// - Numbers are RESCORED under the event's current rules (and average-BYE
//   awards applied) with the exact code path the public standings use — the
//   dialog can never disagree with the podium above it.
// - Names only for tablemates: no ids/metadata beyond what the venue screen
//   already prints on every table slip.
//
// R76 performance: same two cache layers as the parent by-code endpoint — a
// 3 s in-process micro-cache (dedupes the dialog's own polling heartbeat and
// several spectators opening journeys at once) plus a short edge-cache window
// on the success response. Domain-level 404s (unknown code/player, hidden
// standings) are cached for the same 3 s window via a discriminated result,
// so probing cannot use this endpoint as a DB hammer either. `x-cache` makes
// the layer visible to QA + the E2E run.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { fail, preparedOk, etagOf, rateLimit, clientKey, fetchStandingsScores } from "@/lib/tournament/api";
import { applyByeAwards, buildByeAverages, rescorePlacements } from "@/lib/tournament/scoring";
import {
  roundCountsTowardStandings,
  summarizeJourney,
  type PlayerHistoryRound,
} from "@/lib/tournament/history";
import { effectiveByeMode, parseScoringRules, type Placement, type ScoreState } from "@/lib/tournament/types";
import { cached } from "@/lib/micro-cache";

const JOURNEY_CACHE_TTL_MS = 3_000;
const JOURNEY_CACHE_CONTROL = "public, s-maxage=3";

type RouteParams = { params: Promise<{ code: string; playerId: string }> };

export async function GET(req: NextRequest, { params }: RouteParams) {
  if (!rateLimit(clientKey(req, "share-journey"), 90, 60_000)) {
    return fail("Too many requests — slow down for a moment.", 429);
  }

  const { code, playerId } = await params;
  const normalized = code.trim().toUpperCase();
  const pid = playerId.trim();
  if (!/^[A-Z0-9]{4,10}$/.test(normalized) || !/^[a-zA-Z0-9_-]{1,40}$/.test(pid)) {
    return fail("That link doesn't look right.", 404);
  }

  // R81: prepared response + content-derived ETag, exactly like the parent
  // by-code endpoint. The fail side caches as before (probe shielding); the
  // ok side serializes once per window so unchanged dialog polls get a
  // body-less 304 instead of re-downloading the round-by-round breakdown.
  type PreparedJourney = Extract<JourneyResult, { kind: "fail" }> | { kind: "ok"; body: string; etag: string };
  const { value: prepared, hit } = await cached<PreparedJourney>(
    `journey:v2:${normalized}:${pid}`,
    JOURNEY_CACHE_TTL_MS,
    async (): Promise<PreparedJourney> => {
      const result = await buildJourney(normalized, pid);
      if (result.kind === "fail") return result;
      const body = JSON.stringify({ ok: true as const, data: result.payload });
      return { kind: "ok", body, etag: etagOf(body) };
    }
  );
  if (prepared.kind === "fail") {
    return fail(prepared.error, prepared.status, prepared.details, prepared.code);
  }

  return preparedOk(prepared.body, prepared.etag, {
    cacheControl: JOURNEY_CACHE_CONTROL,
    hit,
    ifNoneMatch: req.headers.get("if-none-match"),
  });
}

/** Domain result for one journey: either the public payload or a fail-closed
 * response descriptor. Caching the "fail" side too is deliberate — an unknown
 * player id or an unpublished event should not re-hit the DB on every probe
 * within the TTL window; 3 s later the fresh answer is computed again. */
type JourneyResult =
  | { kind: "fail"; error: string; status: number; details?: string[]; code?: string }
  | {
      kind: "ok";
      payload: {
        player: { id: string; name: string };
        rounds: PlayerHistoryRound[];
        stats: ReturnType<typeof summarizeJourney>;
      };
    };

async function buildJourney(normalized: string, pid: string): Promise<JourneyResult> {
  const event = await db.event.findUnique({
    where: { eventCode: normalized },
    select: {
      id: true,
      published: true,
      scoringRulesJson: true,
      players: { select: { id: true, name: true } },
      rounds: {
        orderBy: { number: "asc" },
        select: {
          number: true,
          isBonus: true,
          label: true,
          countsTowardStandings: true,
          byeAwardModeOverride: true,
          pairings: {
            orderBy: { tableNumber: "asc" },
            select: {
              tableNumber: true,
              playerIdsJson: true,
              score: { select: { state: true, placementsJson: true } },
            },
          },
        },
      },
    },
  });
  if (!event) {
    return { kind: "fail", error: "No event with that code. Double-check the 6 characters.", status: 404 };
  }

  // Same visibility policy as the venue standings: nothing while unpublished.
  if (!event.published) {
    return {
      kind: "fail",
      error: "Standings are not published yet — nothing to show here.",
      status: 404,
      code: "STANDINGS_HIDDEN",
    };
  }

  const player = event.players.find((p) => p.id === pid);
  if (!player) return { kind: "fail", error: "No player like that in this event.", status: 404 };

  const rules = parseScoringRules(event.scoringRulesJson);

  // Average-BYE context — identical derivation to the by-code payload so a
  // BYE row here matches the points the standings gave that round.
  const standingsScores = await fetchStandingsScores(event.id);
  const byeAverages = buildByeAverages(
    standingsScores.map((s) => ({
      state: s.state,
      placements: rescorePlacements(parsePlacements(s.placementsJson), rules),
    }))
  );
  const byeModeByRound = new Map(
    event.rounds.map((r) => [r.number, effectiveByeMode(r.byeAwardModeOverride, rules)])
  );

  const nameById = new Map(event.players.map((p) => [p.id, p.name]));
  const rounds: PlayerHistoryRound[] = [];
  let cumulative = 0;

  for (const round of event.rounds) {
    const pairing = round.pairings.find((p) => idsOf(p.playerIdsJson).includes(player.id));
    if (!pairing) continue; // player sat this round out entirely (not paired)

    const ids = idsOf(pairing.playerIdsJson);
    // The column is a plain string in the DB — the ScoreState union is the
    // app-level contract (same cast serialize.ts applies).
    const state = (pairing.score?.state ?? "MISSING") as ScoreState;
    const locked = state === "LOCKED";
    const countable = roundCountsTowardStandings(round);

    // Numbers exist only for locked tables, rescored under current rules —
    // pending tables contribute a state, never a score.
    let mine: Placement | null = null;
    if (locked && pairing.score) {
      let placements = rescorePlacements(parsePlacements(pairing.score.placementsJson), rules);
      if (byeModeByRound.get(round.number) === "average") {
        placements = applyByeAwards(placements, byeAverages);
      }
      mine = placements.find((pl) => pl.playerId === player.id) ?? null;
    }

    let cumulativeAfter: number | null = null;
    if (locked && countable && mine) {
      cumulative += mine.total;
      cumulativeAfter = cumulative;
    }

    rounds.push({
      roundNumber: round.number,
      isBonus: round.isBonus,
      label: round.label,
      countsTowardStandings: round.countsTowardStandings,
      tableNumber: pairing.tableNumber,
      isBye: pairing.tableNumber === 0,
      tablemates: ids
        // R92: names only — the route's own ground rule ("no ids/metadata
        // beyond what the venue screen already prints"). Nothing consumed
        // the id, so it no longer leaks.
        .filter((id) => id !== player.id)
        .map((id) => ({ name: nameById.get(id) ?? "Unknown player" })),
      scoreState: state,
      placement: mine?.placement ?? null,
      gamePoints: mine?.gamePoints ?? null,
      bonus: mine?.bonus ?? null,
      basePoints: mine?.basePoints ?? null,
      total: mine?.total ?? null,
      cumulative: cumulativeAfter,
    });
  }

  const stats = summarizeJourney(rounds);

  return { kind: "ok", payload: { player: { id: player.id, name: player.name }, rounds, stats } };
}

function idsOf(playerIdsJson: string): string[] {
  try {
    const arr = JSON.parse(playerIdsJson);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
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
