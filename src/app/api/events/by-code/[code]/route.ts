// GET /api/events/by-code/[code] — public venue-screen payload.
//
// Fail-closed by design (the audit's S-series pattern):
// - Unknown code → 404, never a fallback event.
// - Standings are withheld entirely unless event.published is true.
// - No player ids or metadata leak beyond the names the venue screen needs.
//
// R76 performance: this is the venue screen's polling heartbeat (every open
// screen refetches every 10–15 s) and each hit recomputes standings, average
// -BYE awards, group podiums and the recent-results ticker. Two layers now
// absorb that:
// 1. A 3 s in-process micro-cache (src/lib/micro-cache.ts) deduplicates the
//    thundering-herd of venue polls into at most one computation per window,
//    with in-flight dedup so N simultaneous screens share one compute.
// 2. A short edge-cache window (s-maxage=3) lets the Vercel CDN serve most
//    heartbeats without entering the function at all. No stale-while-
//    revalidate: the staleness bound stays exactly 3 s everywhere, so the
//    publish toggle's "immediate" visibility contract holds in practice.
// Staleness bound is 3 s (+ one poll interval) — imperceptible on a venue TV,
// and score confirmations still land on the very next heartbeat. The honest
// `x-cache: HIT|MISS` header makes the layer visible to QA and the E2E run.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { fail, preparedOk, etagOf, rateLimit, clientKey, fetchStandingsScores } from "@/lib/tournament/api";
import { applyByeAwards, buildByeAverages, computeStandings, rescorePlacements } from "@/lib/tournament/scoring";
import { computeMovementFromInputs, serializeMovement, type MovementPayload } from "@/lib/tournament/movement";
import type { LockedInput } from "@/lib/tournament/replay";
import { serializePairing } from "@/lib/tournament/serialize";
import { effectiveByeMode, parseScoringRules, type Placement } from "@/lib/tournament/types";
import { cached } from "@/lib/micro-cache";

type RouteParams = { params: Promise<{ code: string }> };

/** Micro-cache TTL. Short by design: venue data is live data. */
const SHARE_CACHE_TTL_MS = 3_000;
const SHARE_CACHE_CONTROL = "public, s-maxage=3";

export async function GET(req: NextRequest, { params }: RouteParams) {
  if (!rateLimit(clientKey(req, "share-read"), 90, 60_000)) {
    return fail("Too many requests — slow down for a moment.", 429);
  }

  const { code } = await params;
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,10}$/.test(normalized)) {
    return fail("That event code doesn't look right.", 404);
  }

  // R81: the cache stores a PREPARED response — the envelope serialized once
  // per window and hashed into a strong ETag. Unchanged venue polls become
  // body-less 304s (see preparedOk); a content change (score confirmed,
  // publish flip — both invalidate) naturally produces a different etag.
  // Deploy hardening: the compute (and its DB reads) run inside the micro-cache
  // callback — an unclassified failure here escaped as Vercel's empty-body 500
  // on the venue TV. A rejected compute is never cached, so the next heartbeat
  // retries; the classified JSON tells the screen (and the operator) what broke.
  try {
    const { value: prepared, hit } = await cached<{ body: string; etag: string } | null>(
      `share:v3:${normalized}`,
      SHARE_CACHE_TTL_MS,
      async () => {
        const payload = await buildSharePayload(normalized);
        if (!payload) return null;
        const body = JSON.stringify({ ok: true as const, data: payload });
        return { body, etag: etagOf(body) };
      }
    );
    if (!prepared) return fail("No event with that code. Double-check the 6 characters.", 404);

    return preparedOk(prepared.body, prepared.etag, {
      cacheControl: SHARE_CACHE_CONTROL,
      hit,
      ifNoneMatch: req.headers.get("if-none-match"),
    });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[share:read]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

/** All of the venue payload for one event, or null for an unknown code.
 * Pure read — same queries and rescore code path as before the cache, so a
 * cache hit can never disagree with what a miss would have returned. */
async function buildSharePayload(normalized: string) {
  const event = await db.event.findUnique({
    where: { eventCode: normalized },
    include: {
      rounds: {
        orderBy: { number: "asc" },
        include: { pairings: { orderBy: { tableNumber: "asc" }, include: { score: true } } },
      },
      players: { select: { id: true, name: true, checkedIn: true, dropped: true, group: true } },
      // R92: no `scores` include here — locked results arrive via
      // fetchStandingsScores and live table state via pairings.include.score;
      // the full score table was loaded twice on every venue heartbeat.
    },
  });
  if (!event) return null;

  // Current round tables (BYE tables excluded from the grid — they get their
  // own "sitting out" line below).
  const rules = parseScoringRules(event.scoringRulesJson);
  const byeModeByRound = new Map(
    event.rounds.map((r) => [r.number, effectiveByeMode(r.byeAwardModeOverride, rules)])
  );
  const currentRound = event.rounds.find((r) => r.number === event.currentRound) ?? null;
  const nameById = new Map(event.players.map((p) => [p.id, p.name]));
  const tables = (currentRound?.pairings ?? [])
    .map((p) => serializePairing(p, rules))
    .filter((p) => p.tableNumber > 0)
    .map((p) => ({
      tableNumber: p.tableNumber,
      players: p.playerIds.map((id) => nameById.get(id) ?? "Unknown player"),
      scoreState: p.score?.state ?? "MISSING",
      // R80 bracket: seeds aligned with `players` (same order as the stored
      // playerIds) so the big screen can say "(1) vs (8)". Null for non-bracket.
      seeds: p.seeds ? p.seeds.map((s) => s.seed) : null,
    }));

  // Average-BYE context: derive each player's award from the rescored,
  // standings-countable LOCKED scores so venue BYE points always match the
  // standings (the stored pairing-time snapshot is just a cache).
  const standingsScores = await fetchStandingsScores(event.id);
  const byeAverages = buildByeAverages(
    standingsScores.map((s) => ({
      state: s.state,
      placements: rescorePlacements(parsePlacements(s.placementsJson), rules),
    }))
  );

  // Regular-round BYE seats of the CURRENT round — the big screen shows who
  // is sitting out there too (previously only bonus rounds listed byes).
  const currentByes = (currentRound?.pairings ?? [])
    .filter((p) => p.tableNumber === 0)
    .flatMap((p) => {
      const score = p.score;
      if (!score) return [];
      let placements = rescorePlacements(parsePlacements(score.placementsJson), rules);
      if (byeModeByRound.get(currentRound!.number) === "average") {
        placements = applyByeAwards(placements, byeAverages);
      }
      return p.playerIdsJson
        ? (JSON.parse(p.playerIdsJson) as string[]).map((id) => ({
            player: nameById.get(id) ?? "Unknown player",
            points: placements.find((pl) => pl.playerId === id)?.total ?? 0,
          }))
        : [];
    });

  // Bonus (side) rounds: labeled playoff/consolation tables, newest first.
  // Exhibition rounds carry a flag so the venue screen can say so honestly.
  // BYE seats of a bonus round are listed with their derived points — players
  // on the big screen can see who is sitting out and with how many points.
  const bonusRounds = event.rounds
    .filter((r) => r.isBonus)
    .sort((a, b) => b.number - a.number)
    .map((r) => ({
      round: r.number,
      label: r.label ?? `Bonus round ${r.number}`,
      exhibition: !r.countsTowardStandings,
      byes: r.pairings
        .filter((p) => p.tableNumber === 0)
        .flatMap((p) => {
          const score = p.score;
          if (!score) return [];
          let placements = rescorePlacements(parsePlacements(score.placementsJson), rules);
          if (byeModeByRound.get(r.number) === "average") {
            placements = applyByeAwards(placements, byeAverages);
          }
          let ids: string[] = [];
          try {
            const arr = JSON.parse(p.playerIdsJson);
            if (Array.isArray(arr)) ids = arr;
          } catch {
            ids = [];
          }
          return ids.map((id) => ({
            player: nameById.get(id) ?? "Unknown player",
            points: placements.find((pl) => pl.playerId === id)?.total ?? 0,
          }));
        }),
      tables: r.pairings
        .map((p) => serializePairing(p, rules))
        .filter((p) => p.tableNumber > 0)
        .map((p) => ({
          tableNumber: p.tableNumber,
          players: p.playerIds.map((id) => nameById.get(id) ?? "Unknown player"),
          scoreState: p.score?.state ?? "MISSING",
        })),
    }))
    .filter((r) => r.tables.length > 0);

  // Standings only when the organizer publishes them (LOCKED-only, honest,
  // exhibition rounds excluded — same filter as the organizer standings).
  let standings: ReturnType<typeof computeStandings> | null = null;
  // R71 groups/pools: the venue renders one podium PER pool (the open pool
  // included) — each computed within the label by the same engine, so Group
  // A's 1st is Group A's 1st, never a mixed-board rank.
  let groups: string[] = [];
  let groupStandings: Record<string, ReturnType<typeof computeStandings>> | null = null;
  // R78 venue↔organizer parity: the same ▲/▼ rank-movement chips the
  // workspace shows, computed HERE over the identical honest input set (same
  // engine, same LOCKED countable scores) and shipped as aggregate rank
  // deltas only — nothing the published standings don't already say. Pool
  // boards get their own per-pool movement so a pool's chip matches the
  // pool's table, never the mixed board.
  let movement: MovementPayload | null = null;
  let groupMovement: Record<string, MovementPayload | null> | null = null;
  if (event.published) {
    const lockedInputs: LockedInput[] = standingsScores.map((s) => ({
      state: s.state,
      placements: parsePlacements(s.placementsJson),
      round: s.round,
      byeMode: byeModeByRound.get(s.round),
    }));
    const allPlayers = event.players.map((p) => ({ id: p.id, name: p.name }));
    standings = computeStandings(allPlayers, lockedInputs, rules);
    movement = serializeMovement(computeMovementFromInputs(allPlayers, lockedInputs, standings, rules));
    const keys = [...new Set(event.players.map((p) => p.group ?? ""))].sort((a, b) => a.localeCompare(b));
    if (keys.some((k) => k !== "")) {
      groups = keys;
      const groupEntries = keys.map((key) => {
        const poolPlayers = event.players
          .filter((p) => (p.group ?? "") === key)
          .map((p) => ({ id: p.id, name: p.name }));
        const poolRows = computeStandings(poolPlayers, lockedInputs, rules);
        return [key, { rows: poolRows, movement: serializeMovement(computeMovementFromInputs(poolPlayers, lockedInputs, poolRows, rules)) }] as const;
      });
      groupStandings = Object.fromEntries(groupEntries.map(([key, v]) => [key, v.rows]));
      groupMovement = Object.fromEntries(groupEntries.map(([key, v]) => [key, v.movement]));
    }
  }

  const openJudgeCalls = await db.judgeCall.count({ where: { eventId: event.id, status: "OPEN" } });

  // Recent results ticker (round 15): the last few confirmed tables, newest
  // first. Same visibility policy as standings (published only) and the same
  // honesty filter — exhibition rounds never claim a standings result.
  let recent: Array<{ round: number; table: number; winners: string[]; shared: boolean; points: number; at: string }> = [];
  if (event.published) {
    const locked = await db.tableScore.findMany({
      where: { eventId: event.id, state: "LOCKED", tableNumber: { gt: 0 } },
      orderBy: { updatedAt: "desc" },
      take: 5,
      select: {
        round: true,
        tableNumber: true,
        placementsJson: true,
        // Confirmation stamp for the venue ticker's per-row age display.
        updatedAt: true,
        pairing: { select: { round: { select: { isBonus: true, countsTowardStandings: true } } } },
      },
    });
    recent = locked
      .filter((s) => !(s.pairing.round.isBonus && !s.pairing.round.countsTowardStandings))
      .map((s) => {
        // Re-derive totals under the CURRENT rules (tie-policy coherence).
        const placements = rescorePlacements(parsePlacements(s.placementsJson), rules);
        const top = placements.reduce((m, p) => (p.placement < m ? p.placement : m), Number.POSITIVE_INFINITY);
        const winners = top === Number.POSITIVE_INFINITY ? [] : placements.filter((p) => p.placement === top);
        return {
          round: s.round,
          table: s.tableNumber,
          winners: winners.map((p) => nameById.get(p.playerId) ?? "Unknown player"),
          shared: winners.length > 1,
          points: winners.reduce((m, p) => Math.max(m, p.total), 0),
          // Last-confirmed timestamp (ISO) — a re-locked table re-stamps here,
          // which is exactly what the ticker's "newest first" order uses.
          at: s.updatedAt.toISOString(),
        };
      })
      .filter((r) => r.winners.length > 0);
  }

  // Kiosk self check-in (round 12): the roster is only shared while the event
  // is actually in the check-in phase — afterwards the venue screen needs no
  // player list beyond the names already visible on paired tables.
  const checkIn =
    event.status === "CHECK_IN"
      ? {
          players: event.players
            .map((p) => ({ id: p.id, name: p.name, checkedIn: p.checkedIn, dropped: p.dropped }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        }
      : null;

  return {
    event: {
      name: event.name,
      gameName: event.gameName,
      description: event.description,
      descriptionEs: event.descriptionEs,
      status: event.status,
      currentRound: event.currentRound,
      totalRounds: event.totalRounds,
      eventCode: event.eventCode,
      // The venue print sheet stamps its QR with the organizer-configured
      // public origin (null = the screen's own origin).
      publicBaseUrl: event.publicBaseUrl,
      // Round countdown clock (null = no timer running) — venue screens
      // compute the remaining time locally from startedAt + durationMin.
      roundTimer:
        event.roundStartedAt && typeof event.roundDurationMin === "number"
          ? { startedAt: event.roundStartedAt.toISOString(), durationMin: event.roundDurationMin }
          : null,
    },
    hasCurrentRound: !!currentRound,
    tables,
    // R80 bracket: present only while the CURRENT round is a top-cut round —
    // the venue banner says "Top 8 playoff" for exactly as long as it's true.
    bracket:
      currentRound?.format === "SINGLE_ELIM"
        ? { cutSize: currentRound.cutSize ?? null }
        : null,
    currentByes,
    bonusRounds,
    published: event.published,
    standings,
    movement,
    groupMovement,
    // R71: pool labels ("" = open pool) + each pool's own ranked rows — the
    // venue tabs switch podiums. Empty/null when the event is ungrouped.
    groups,
    groupStandings,
    recent,
    // Provenance for the venue print sheet (round 12): the scoring rules and
    // the highest regular round already played — both public information.
    scoringRules: rules,
    lastRoundNumber: event.rounds
      .filter((r) => !r.isBonus)
      .reduce((max, r) => Math.max(max, r.number), 0),
    checkIn,
    openJudgeCalls,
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
