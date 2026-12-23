// GET /api/events/[eventId]/export — CSV download of standings + all results.
// Mirrors the original repo's export route including its CSV formula-injection
// protection: cells beginning with = + - @ (or tab) are prefixed with '.
// R60: the output is LOCALIZED — ?lang=es|en (passed by the client from the
// app's language preference) localizes every label, status value and header;
// the UTF-8 BOM rides the payload so Excel reads accented names correctly.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { csvRow } from "@/lib/tournament/csv";
import { clientKey, fail, fetchStandingsScores, rateBudgetExhausted, rateLimit } from "@/lib/tournament/api";
import { requireOrganizer, resolveOwnerKeyHash, verifyPasscode } from "@/lib/tournament/auth";
import { applyByeAwards, buildByeAverages, computeStandings, rescorePlacements } from "@/lib/tournament/scoring";
import { effectiveByeMode, parseScoringRules } from "@/lib/tournament/types";
import type { Placement } from "@/lib/tournament/types";
import { messages, type Lang } from "@/lib/i18n/messages";
import { bumpOrganizerActivity, bumpUsage } from "@/lib/usage";

type RouteParams = { params: Promise<{ eventId: string }> };

function parsePlacements(json: string | null): Placement[] {
  if (!json) return [];
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/** Minimal {param} interpolation for server-composed CSV sentences. */
function interp(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m));
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    return await exportCsvBody(req, eventId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[export:csv]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function exportCsvBody(req: NextRequest, eventId: string) {

  // Output language: ?lang=es|en (default en). The client's download helper
  // appends it from the app's stored language preference, so the CSV reads
  // in the organizer's language — headers, statuses and every label.
  const lang: Lang = new URL(req.url).searchParams.get("lang") === "es" ? "es" : "en";
  const m = messages[lang].csv;
  const yesNo = (v: boolean) => (v ? m.yes : m.no);
  const statusLabel = (s: string) =>
    s === "DRAFT" ? m.statusDRAFT : s === "CHECK_IN" ? m.statusCHECK_IN : s === "ACTIVE" ? m.statusACTIVE : s === "FINISHED" ? m.statusFINISHED : s;

  // Optional scope toggle: ?includeDropped=false omits dropped players from the
  // standings AND their per-round result rows (an "active players only" export).
  const includeDropped = new URL(req.url).searchParams.get("includeDropped") !== "false";
  const excludeDropped = !includeDropped;

  const event = await db.event.findUnique({
    where: { id: eventId },
    select: { id: true, passcodeHash: true },
  });
  if (!event) return fail("Event not found.", 404);

  // Protected events keep their CSV behind the passcode too. Downloads can't
  // always send headers, so a ?passcode= query param is accepted as fallback.
  // R48 security sweep: same brute-force budget as every other passcode
  // surface (peek-first early 429, failures-only increment) — and the heavy
  // full-event query now runs only AFTER the gate, not before it.
  if (event.passcodeHash) {
    const headerPass = req.headers.get("x-organizer-passcode");
    const queryPass = new URL(req.url).searchParams.get("passcode");
    const provided = headerPass ?? (queryPass ? queryPass : null);
    const failKey = clientKey(req, `export-auth-fail:${event.id}`);
    if (!provided) return fail("This event is passcode protected.", 401, undefined, "ORGANIZER_AUTH_REQUIRED");
    if (rateBudgetExhausted(failKey, 10)) {
      return fail("Too many attempts — wait a minute and try again.", 429, undefined, "ORGANIZER_RATE_LIMITED");
    }
    if (!verifyPasscode(provided, event.passcodeHash)) {
      if (!rateLimit(failKey, 10, 60_000)) {
        return fail("Too many attempts — wait a minute and try again.", 429, undefined, "ORGANIZER_RATE_LIMITED");
      }
      return fail("That passcode is not correct.", 401, undefined, "ORGANIZER_AUTH_INVALID");
    }
  }

  const full = await db.event.findUnique({
    where: { id: eventId },
    include: {
      players: { orderBy: { name: "asc" } },
      rounds: {
        orderBy: { number: "asc" },
        include: { pairings: { orderBy: { tableNumber: "asc" }, include: { score: true } } },
      },
    },
  });
  if (!full) return fail("Event not found.", 404);

  const rules = parseScoringRules(full.scoringRulesJson);
  const playersById = new Map(full.players.map((p) => [p.id, p]));

  // Results-by-round rows (per table), from LOCKED scores. Average-mode BYE
  // rows re-derive from the event-wide averages so the CSV matches standings.
  const standingsScores = await fetchStandingsScores(eventId);
  const countableRounds = new Set(standingsScores.map((s) => s.round));
  const byeModeByRound = new Map(
    full.rounds.map((r) => [r.number, effectiveByeMode(r.byeAwardModeOverride, rules)])
  );
  const byeAverages = buildByeAverages(
    standingsScores.map((s) => ({
      state: s.state,
      placements: rescorePlacements(parsePlacements(s.placementsJson), rules),
    }))
  );
  const resultRows: Array<{ round: string; table: number; playerName: string; group: string; placement: number | string; gamePoints: number; bonus: number; total: number; state: string }> = [];

  for (const round of full.rounds) {
    const byeMode = byeModeByRound.get(round.number);
    for (const pairing of round.pairings) {
      const score = pairing.score;
      if (!score || score.state !== "LOCKED") continue;
      const isBye = pairing.tableNumber === 0;
      const countsTowardStandings = countableRounds.has(round.number);
      const exhibition = round.isBonus && !countsTowardStandings;
      let placements = rescorePlacements(parsePlacements(score.placementsJson), rules);
      if (isBye && byeMode === "average") placements = applyByeAwards(placements, byeAverages);
      for (const pl of placements) {
        const player = playersById.get(pl.playerId);
        if (!player) continue;
        if (excludeDropped && player.dropped) continue;
        resultRows.push({
          round: exhibition
            ? interp(m.exhibitionPrefix, { label: round.label || round.number })
            : round.isBonus
              ? interp(m.bonusPrefix, { label: round.label || round.number })
              : String(round.number),
          table: pairing.tableNumber,
          playerName: isBye ? `${player.name} (${m.bye})` : player.name,
          group: player.group ?? "",
          placement: isBye ? m.bye : pl.placement,
          gamePoints: pl.gamePoints,
          bonus: pl.bonus,
          total: pl.total,
          state: score.state,
        });
      }
    }
  }

  // Standings from the ONE source of truth (same engine as the standings API):
  // shared ranks, all configured tiebreakers, average-mode BYEs re-derived,
  // dropped filtering applied AFTER ranking so competition ranks stay meaningful.
  const scoreInputs = standingsScores.map((s) => ({
    state: s.state,
    placements: parsePlacements(s.placementsJson),
    byeMode: byeModeByRound.get(s.round),
  }));
  const standings = computeStandings(
    full.players.map((p) => ({ id: p.id, name: p.name })),
    scoreInputs,
    rules
  ).filter((s) => {
    const p = playersById.get(s.playerId);
    return !(excludeDropped && p?.dropped);
  });

  // One header + row builder shared by the combined board and every
  // per-group table below — the columns must stay byte-identical so a
  // spreadsheet can stack the sections and sort across them.
  const standingsHeader = [
    m.colRank,
    m.colPlayer,
    m.colGroup,
    m.colRounds,
    m.colWins,
    m.colGamePoints,
    m.colTablePoints,
    m.colTiebreakPts,
    m.colVpPct,
    m.colMargin,
    m.colBuchholz,
    m.colTableStrength,
    m.colBestPlacement,
    m.colDropWorstTotal,
    m.colAvg,
    m.colPoints,
    m.colTied,
    m.colDropped,
  ];
  const standingsRow = (s: (typeof standings)[number]) =>
    csvRow([
      s.rank,
      s.name,
      playersById.get(s.playerId)?.group ?? "",
      s.roundsPlayed,
      s.wins,
      s.gamePoints,
      s.tablePoints,
      s.tiebreakPoints,
      s.vpPercentage,
      Math.round(s.margin * 10) / 10,
      s.buchholz,
      s.tableStrength,
      s.bestPlacement || "",
      s.dropWorstRound,
      s.avgPoints,
      s.points,
      yesNo(s.tied),
      yesNo(playersById.get(s.playerId)?.dropped ?? false),
    ]);

  const lines: string[] = [];
  lines.push(csvRow([m.title]));
  lines.push(csvRow([m.event, full.name]));
  lines.push(csvRow([m.game, full.gameName]));
  lines.push(csvRow([m.eventCode, full.eventCode]));
  lines.push(csvRow([m.status, statusLabel(full.status)]));
  lines.push(csvRow([m.rounds, `${full.currentRound}/${full.totalRounds}`]));
  const partLabels: Record<string, string> = {
    position: m.partPosition,
    game: m.partGame,
    bonus: m.partBonus,
  };
  const countsOn = [
    rules.components.position && "position",
    rules.components.game && "game",
    rules.components.bonus && "bonus",
  ].filter(Boolean) as string[];
  const countsLabel = countsOn.map((k) => partLabels[k]).join(" + ");
  const byeDefaultLabel = rules.byeAwardMode === "average"
    ? m.scoringByeAverage
    : interp(m.scoringByePoints, { n: rules.byePoints });
  const tiedPolicyLabel = rules.tiedPlacementPolicy === "split" ? m.policySplit : m.policyEach;
  lines.push(csvRow([m.scoring, `${interp(m.scoringPlacement, { pts: rules.placementPoints.join("/") })} · ${interp(m.scoringCounts, { parts: countsLabel })} · BYE: ${byeDefaultLabel} · ${interp(m.scoringTied, { policy: tiedPolicyLabel })} · ${interp(m.scoringTiebreakers, { chain: rules.tiebreakers.length > 0 ? rules.tiebreakers.join(" > ") : m.scoringNoTiebreakers })}`]));
  // Per-round BYE overrides — otherwise invisible in the export, a reader
  // would wonder why round 1's BYE scored 0 while the header says 1 (points)
  // or why BYEs differ per round (mode overrides).
  const byeOverrides = full.rounds
    .map((r) => {
      const mode = effectiveByeMode(r.byeAwardModeOverride, rules);
      if (mode === "average") return interp(m.byeOverrideRoundAvg, { n: r.number });
      if (r.byePointsOverride !== null && r.byePointsOverride !== undefined) {
        return interp(m.byeOverrideRoundPts, { n: r.number, points: r.byePointsOverride });
      }
      return null;
    })
    .filter((v): v is string => v !== null);
  if (byeOverrides.length > 0) {
    lines.push(csvRow([m.byeOverrides, `${byeOverrides.join(" · ")} ${interp(m.byeOverrideDefault, { default: byeDefaultLabel })}`]));
  }
  lines.push(csvRow([m.scope, excludeDropped ? m.scopeActive : m.scopeAll]));
  lines.push(csvRow([m.generated, new Date().toISOString()]));
  lines.push("");
  lines.push(csvRow([m.standingsSection]));
  // R72: the Group column rides along so a pooled night's CSV can be sliced
  // per pool without cross-referencing the roster ("" = the open pool).
  lines.push(csvRow(standingsHeader));
  standings.forEach((s) => {
    lines.push(standingsRow(s));
  });

  // R85: per-group standings tables — the same engine the standings API uses
  // for its group podiums, re-ranked WITHIN each pool (global rows would mix
  // Group A's leader with Group B's). The combined board above stays the
  // event-wide truth; these sections answer "who leads Group X?" top-down,
  // no spreadsheet filtering needed. The open pool keeps its section too
  // (labeled with the localized open-pool name), so a mixed roster reads
  // as one continuous story: every pool, same columns, same order.
  const groupKeys = [...new Set(full.players.map((p) => p.group ?? ""))].sort((a, b) => a.localeCompare(b));
  if (groupKeys.some((k) => k !== "")) {
    lines.push("");
    lines.push(csvRow([m.byGroupSection]));
    for (const key of groupKeys) {
      const poolRows = computeStandings(
        full.players
          .filter((p) => (p.group ?? "") === key)
          .map((p) => ({ id: p.id, name: p.name })),
        scoreInputs,
        rules
      ).filter((s) => {
        const p = playersById.get(s.playerId);
        return !(excludeDropped && p?.dropped);
      });
      lines.push("");
      lines.push(csvRow([interp(m.groupSection, { group: key === "" ? m.openPool : key })]));
      lines.push(csvRow(standingsHeader));
      poolRows.forEach((s) => {
        lines.push(standingsRow(s));
      });
    }
  }
  lines.push("");
  lines.push(csvRow([m.resultsSection]));
  lines.push(csvRow([m.colRound, m.colTable, m.colPlayer, m.colGroup, m.colPlacement, m.colGamePoints, m.colBonus, m.colTotal]));
  resultRows.forEach((r) => {
    lines.push(csvRow([r.round, r.table === 0 ? m.bye : r.table, r.playerName, r.group, r.placement, r.gamePoints, r.bonus, r.total]));
  });

  const csv = "\uFEFF" + lines.join("\r\n");
  const safeName = full.name.replace(/[^a-z0-9\-_ ]/gi, "").trim().replace(/\s+/g, "-").toLowerCase() || "event";

  // R87: usage counter — fail-open, counted on a successful download only.
  await bumpUsage("csv_download", { lang });
  await bumpOrganizerActivity(resolveOwnerKeyHash(req));

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${full.eventCode}-${safeName}-results.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
