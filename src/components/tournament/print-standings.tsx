"use client";

// Printable standings sheet (round 11 roadmap item): a paper summary of the
// current ranking to post at the venue or hand to judges. Same provenance
// rules as the on-screen standings — confirmed tables only, exhibition
// rounds labeled, zeroed rows honest (never blank). Prints through the
// shared body-level portal (.print-root in print-host.ts): @media print in
// globals.css hides every direct child of <body> except the portal. The
// sheet always renders light (paper look) in both themes.

import { useCallback, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Bookmark, Check, Printer, Trophy, Users } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getPrintHost } from "@/components/tournament/print-host";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail } from "@/lib/tournament/client";
import type { StandingsResponse } from "@/lib/tournament/client";
import type { Movement, MovementResult } from "@/lib/tournament/movement";
import { cn } from "@/lib/utils";

export function PrintStandingsDialog({
  event,
  data,
  movement = null,
  trends,
  trendMax = 1,
  onClose,
}: {
  event: ApiEventDetail;
  data: StandingsResponse;
  /** Rank movement vs the previous fully-locked round (round 39): when the
   *  caller has a live comparison, the paper gains a Δ column. The time
   *  machine's snapshots pass null — a historical sheet must not claim
   *  movement against a moving baseline. */
  movement?: MovementResult | null;
  /** Per-player running totals (round 41): when the caller has trend series,
   *  the paper gains a sparkline column. The time machine's snapshots pass
   *  an empty map → no column, same honest rule as the Δ column. The series
   *  are AGGREGATE cumulative points — whatever the event's own formula
   *  sums — never a hardcoded position+game+bonus decomposition. */
  trends?: Map<string, Array<{ round: number; points: number }>>;
  trendMax?: number;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  // Dropped players are hidden by default — a posted sheet should list who
  // can still win. Including them is one honest toggle away.
  const [includeDropped, setIncludeDropped] = useState(false);
  const droppedIds = useMemo(
    () => new Set(event.players.filter((p) => p.dropped).map((p) => p.id)),
    [event.players]
  );
  // R72 groups/pools: a pooled night posts ONE SHEET PER POOL (Group A's list
  // at tables 1–6, Group B's at 7–9…). Default matches that reality — the
  // global board stays one tap away (and is the only scope when ungrouped).
  const hasPools = (data.groups?.length ?? 0) > 0 && !!data.groupStandings;
  const [scope, setScope] = useState<"global" | "pools">(hasPools ? "pools" : "global");
  const activeScope = hasPools ? scope : "global";

  const filterDropped = useCallback(
    (rows: StandingsResponse["standings"]) =>
      includeDropped ? rows : rows.filter((s) => !droppedIds.has(s.playerId)),
    [includeDropped, droppedIds]
  );

  // Global rows (classic single-board sheet).
  const rows = useMemo(() => filterDropped(data.standings), [data.standings, filterDropped]);
  // Per-pool rows: each pool keeps its OWN ranks (Group A's 1st stays Group
  // A's 1st); pools whose entire roster dropped print nothing — an empty
  // table on paper helps nobody.
  const poolSheets = useMemo(
    () =>
      (data.groups ?? [])
        .map((key) => ({ key, rows: filterDropped(data.groupStandings?.[key] ?? []) }))
        .filter((p) => p.rows.length > 0),
    [data.groups, data.groupStandings, filterDropped]
  );
  const rowsCount = activeScope === "pools" ? poolSheets.reduce((n, p) => n + p.rows.length, 0) : rows.length;
  const hiddenCount = data.standings.length - rows.length;
  // Sparkline column gate (round 41): shown only when at least one player has
  // a series (≥1 locked round live). Snapshot mode passes an empty map — the
  // historical sheet then carries no trend claims, mirroring the Δ column.
  const hasTrends = !!trends && [...trends.values()].some((s) => s.length > 0);

  // Date is computed once per dialog open (provenance, not a live clock).
  const generatedAt = useMemo(
    () =>
      new Intl.DateTimeFormat(lang === "es" ? "es-AR" : "en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date()),
    [lang]
  );

  const sheetNode =
    activeScope === "pools" ? (
      // One full sheet per pool, stacked: page breaks between pools keep
      // each list intact for its corner of the room.
      <>
        {poolSheets.map(({ key, rows: poolRows }, i) => (
          <div key={key || "open"} className={cn(i > 0 && "print:break-before-page", i > 0 && "mt-4 print:mt-0")}>
            <StandingsSheet
              event={event}
              rows={poolRows}
              poolLabel={key || t("groups.ungrouped")}
              movement={movement}
              trends={hasTrends ? trends : undefined}
              trendMax={trendMax}
              hiddenCount={hiddenCount}
              includeDropped={includeDropped}
              includesDroppedResults={data.meta.includesDroppedResults}
              roundsPlayed={data.meta.roundsPlayed}
              generatedAt={generatedAt}
            />
          </div>
        ))}
      </>
    ) : (
      <StandingsSheet
        event={event}
        rows={rows}
        movement={movement}
        trends={hasTrends ? trends : undefined}
        trendMax={trendMax}
        hiddenCount={hiddenCount}
        includeDropped={includeDropped}
        includesDroppedResults={data.meta.includesDroppedResults}
        roundsPlayed={data.meta.roundsPlayed}
        generatedAt={generatedAt}
      />
    );

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        {/* Print action PINNED: the sheet preview + column toggles scroll,
            Cancel/Print stay on the frame. */}
        <DialogContent
          className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-2xl print:hidden"
          pinnedFooter={
            <DialogFooter className="gap-2">
              <Button variant="outline" className="min-h-11" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button className="min-h-11 gap-2" onClick={() => window.print()} disabled={rowsCount === 0}>
                <Printer className="size-4" aria-hidden />
                {t("print.printButton")}
              </Button>
            </DialogFooter>
          }
        >
          <DialogHeader>
            <DialogTitle>{t("printStandings.title")}</DialogTitle>
            <DialogDescription>
              {t("printStandings.desc")}{" "}
              <span className="font-medium text-foreground">
                {activeScope === "pools"
                  ? t("printStandings.poolsCount", { count: poolSheets.length, rows: rowsCount })
                  : t("printStandings.rowsCount", { count: rowsCount })}
              </span>
              {rowsCount === 0 && (
                <span className="block text-amber-700 dark:text-amber-400">
                  {t("printStandings.emptyNote")}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          {/* Paper preview (screen only) — the sheet(s), exactly as printed */}
          <div className="py-1">{sheetNode}</div>

          {/* R72 scope picker — only when the event actually has pools.
              Same 44px radio pattern as the paper-layout picker on slips. */}
          {hasPools && (
            <div
              role="radiogroup"
              aria-label={t("printStandings.scopeAria")}
              className="grid grid-cols-2 gap-2"
            >
              {([
                { value: "pools", label: t("printStandings.scopePools"), hint: t("printStandings.scopePoolsHint") },
                { value: "global", label: t("printStandings.scopeGlobal"), hint: t("printStandings.scopeGlobalHint") },
              ] as const).map((opt) => {
                const selected = activeScope === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setScope(opt.value)}
                    className={cn(
                      "min-h-11 rounded-xl border p-2.5 text-start transition-[border-color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                      selected
                        ? "border-primary/60 bg-accent/60 shadow-sm ring-1 ring-primary"
                        : "bg-card hover:border-primary/40 hover:bg-accent/30"
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-sm font-semibold">
                      {selected && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
                      {opt.label}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                      {opt.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Scope toggle: dropped players in or out — 44px target, honest hint */}
          <button
            type="button"
            role="checkbox"
            aria-checked={includeDropped}
            onClick={() => setIncludeDropped((v) => !v)}
            className={cn(
              "flex min-h-11 w-full items-start gap-3 rounded-xl border p-3 text-start transition-[border-color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              includeDropped
                ? "border-primary/60 bg-accent/60 ring-1 ring-primary"
                : "bg-card hover:border-primary/40 hover:bg-accent/30"
            )}
          >
            <span
              className={cn(
                "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded border-2",
                includeDropped ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40"
              )}
              aria-hidden
            >
              {includeDropped && (
                <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="3">
                  <path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{t("printStandings.includeDropped")}</span>
              {hiddenCount > 0 ? (
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {t("printStandings.includeDroppedHint", { count: hiddenCount })}
                </span>
              ) : (
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {t("printStandings.noDropped")}
                </span>
              )}
            </span>
          </button>
        </DialogContent>
      </Dialog>

      {/* Print output — body-level portal, the only thing on the paper. */}
      {createPortal(sheetNode, getPrintHost())}
    </>
  );
}

/** The paper's Δ cell (round 39): same glyphs as the on-screen badges, but
 *  print-safe — shape carries the meaning even on a grey-scale printer.
 *  Screen preview only: titles/sr-only reuse the standings movement strings
 *  so the preview is as accessible as the live table. */
function SheetMovementBadge({
  m,
  snapshotRound,
  latestRound,
}: {
  m: Movement;
  snapshotRound: number;
  latestRound: number;
}) {
  const { t } = useI18n();
  if (m.kind === "new") {
    return (
      <span title={t("standings.movementDebutTitle", { round: latestRound })}>
        <span aria-hidden className="font-bold text-amber-700">{t("standings.movementNew")}</span>
        <span className="sr-only">{t("standings.movementDebutAria", { name: "", round: latestRound })}</span>
      </span>
    );
  }
  if (m.kind === "same") {
    return (
      <span
        title={t("standings.movementSameTitle", { rank: m.prevRank ?? 0, round: snapshotRound })}
        className="text-zinc-400"
        aria-hidden
      >
        ·
      </span>
    );
  }
  const up = m.kind === "up";
  return (
    <span
      title={t("standings.movementTitle", { rank: m.prevRank ?? 0, round: snapshotRound })}
      className={cn("tabular-nums font-bold", up ? "text-emerald-700" : "text-red-700")}
    >
      <span aria-hidden>{up ? "▲" : "▼"}{Math.abs(m.delta)}</span>
      <span className="sr-only">
        {up
          ? t("standings.movementUpAria", { name: "", n: m.delta, rank: m.prevRank ?? 0, round: snapshotRound })
          : t("standings.movementDownAria", { name: "", n: Math.abs(m.delta), rank: m.prevRank ?? 0, round: snapshotRound })}
      </span>
    </span>
  );
}

/** The paper's sparkline cell (round 41): the on-screen trend story in
 *  monochrome — one polyline + an end dot on the current total, no gradient
 *  fill (grey-scale printers turn fills into mud). Same shared vertical
 *  scale as the screen (0 → leader) so heights compare honestly. */
function SheetSpark({
  series,
  max,
}: {
  series: Array<{ round: number; points: number }>;
  max: number;
}) {
  const width = 64;
  const height = 20;
  const PAD = 2.5;
  const n = series.length;
  if (n === 0) return <span className="text-zinc-300" aria-hidden>–</span>;
  const xs = (i: number) => PAD + (i * (width - PAD * 2)) / Math.max(n - 1, 1);
  const ys = (v: number) => (n === 1 ? height / 2 : height - PAD - (v / max) * (height - PAD * 2));
  const line = series.map((p, i) => `${xs(i).toFixed(1)},${ys(p.points).toFixed(1)}`).join(" ");
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="text-zinc-700" aria-hidden>
      <polyline
        points={line}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* End dot on the latest total — the point a reader walks the line to. */}
      <circle cx={xs(n - 1)} cy={ys(series[n - 1].points)} r="1.7" fill="currentColor" />
    </svg>
  );
}

/** A single paper sheet — always light colors (it imitates paper on screen).
 *  poolLabel (R72): when printing per-pool, the sheet carries its pool's name
 *  in an amber strip — Group A's paper is unmistakable at the far table. */
function StandingsSheet({
  event,
  rows,
  poolLabel,
  movement,
  trends,
  trendMax,
  hiddenCount,
  includeDropped,
  includesDroppedResults,
  roundsPlayed,
  generatedAt,
}: {
  event: ApiEventDetail;
  rows: StandingsResponse["standings"];
  poolLabel?: string;
  movement: MovementResult | null;
  trends?: Map<string, Array<{ round: number; points: number }>>;
  trendMax?: number;
  hiddenCount: number;
  includeDropped: boolean;
  includesDroppedResults: boolean;
  roundsPlayed: number[];
  generatedAt: string;
}) {
  const { t } = useI18n();
  const lastRound = event.rounds
    .filter((r) => !r.isBonus)
    .reduce((max, r) => Math.max(max, r.number), 0);
  const subtitle = lastRound > 0
    ? t("printStandings.afterRound", { n: lastRound, total: event.totalRounds })
    : t("printStandings.noRoundsYet");

  const rules = event.scoringRules;
  // All configured tiebreakers in order (any of the six), with the tied-
  // placement policy called out — the paper is the provenance record.
  const tiebreakers = rules.tiebreakers.filter(
    (tb, idx, arr) => arr.indexOf(tb) === idx
  );
  const TB_LABEL: Record<string, string> = {
    wins: t("printStandings.tiebreakWins"),
    gamePoints: t("printStandings.tiebreakGamePoints"),
    tablePoints: t("printStandings.tiebreakTablePoints"),
    tiebreakPoints: t("printStandings.tiebreakTiebreakPoints"),
    headToHead: t("printStandings.tiebreakHeadToHead"),
    margin: t("printStandings.tiebreakMargin"),
    buchholz: t("printStandings.tiebreakBuchholz"),
    tableStrength: t("printStandings.tiebreakTableStrength"),
    bestPlacement: t("printStandings.tiebreakBestPlacement"),
    dropWorstRound: t("printStandings.tiebreakDropWorst"),
  };
  const byeLabel =
    rules.byeAwardMode === "average"
      ? t("printStandings.byeAvgLabel")
      : t("printStandings.byePtsLabel", { n: rules.byePoints });
  const scoringLine = t("printStandings.scoringLine", {
    points: rules.placementPoints.join("/"),
    bye: byeLabel,
    tbs:
      tiebreakers.length > 0
        ? tiebreakers.map((tb) => TB_LABEL[tb] ?? tb).join(", ")
        : t("rules.tbNone"),
  });
  // Formula provenance: printed totals must be explainable on paper. When a
  // component doesn't count, the sheet says what the Points column sums.
  const comps = rules.components;
  const formulaLine =
    !comps || (comps.position && comps.game && comps.bonus)
      ? null
      : t("rules.formula", {
          parts: (
            [
              [comps.position, t("rules.partPosition")],
              [comps.game, t("rules.partGame")],
              [comps.bonus, t("rules.partBonus")],
            ] as Array<[boolean, string]>
          )
            .filter(([on]) => on)
            .map(([, label]) => label)
            .join(" + "),
        });
  const policyLine =
    rules.tiedPlacementPolicy === "split"
      ? t("printStandings.policySplit")
      : t("printStandings.policyEach");

  return (
    <div
      className="print-sheet rounded-xl border-2 border-zinc-800 bg-white p-5 text-zinc-900 shadow-sm print:rounded-none print:border-zinc-400 print:p-0 print:shadow-none"
      aria-label={t("printStandings.sheetAria")}
    >
      {/* Sheet header: event identity + provenance */}
      <div className="flex items-start justify-between gap-3 border-b-2 border-zinc-800 pb-3 print:border-zinc-400">
        <div className="min-w-0">
          <p className="truncate text-base font-bold leading-tight">{event.name}</p>
          <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-zinc-600">
            <Trophy className="size-3.5 shrink-0" aria-hidden />
            {t("printStandings.sheetTitle")}
            <span aria-hidden>·</span>
            <span className="truncate">{event.gameName}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            {subtitle} · {t("print.generatedAt", { date: generatedAt })}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1 rounded border border-zinc-300 px-1.5 py-0.5 text-[9px] font-semibold tracking-widest text-zinc-500">
          <Bookmark className="size-3" aria-hidden />
          {event.eventCode}
        </div>
      </div>

      {/* R72: pool strip — only on per-pool sheets. Amber reads as "this is
          the group banner", mirroring the venue's pool podium language. */}
      {poolLabel && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-md bg-amber-100 px-3 py-2 print:bg-amber-50">
          <span className="flex items-center gap-1.5 text-sm font-bold uppercase tracking-wide text-amber-900">
            <Users className="size-4 shrink-0" aria-hidden />
            {t("printStandings.poolStrip", { label: poolLabel })}
          </span>
          <span className="text-xs font-semibold tabular-nums text-amber-800">
            {t("printStandings.poolStripCount", { count: rows.length })}
          </span>
        </div>
      )}

      {/* Rankings table — thead repeats on every printed page automatically.
          The Δ column appears only when a live movement comparison exists
          (round 39); a snapshot sheet or a single-round event never shows an
          empty column. */}
      <table className="mt-3 w-full border-collapse text-sm">
        <thead>
          <tr className="border-b-2 border-zinc-800 print:border-zinc-400 bg-zinc-100 text-[10px] font-bold uppercase tracking-wider text-zinc-600">
            <th className="w-10 px-2 py-1.5 text-start">#</th>
            {movement && (
              <th
                className="w-10 px-1 py-1.5 text-center"
                aria-label={t("printStandings.movementColAria")}
                title={t("printStandings.movementColAria")}
              >
                Δ
              </th>
            )}
            <th className="px-2 py-1.5 text-start">{t("standings.colPlayer")}</th>
            {trends && (
              <th
                className="w-16 px-1 py-1.5 text-center"
                aria-label={t("standings.colTrend")}
                title={t("standings.colTrend")}
              >
                {t("standings.colTrend")}
              </th>
            )}
            <th className="w-12 px-1 py-1.5 text-center">{t("standings.colRds")}</th>
            <th className="w-12 px-1 py-1.5 text-center">{t("standings.colWins")}</th>
            <th className="w-14 px-1 py-1.5 text-center">{t("standings.colGamePts")}</th>
            <th className="w-14 px-2 py-1.5 text-end">{t("standings.colPoints")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.playerId}
              className={cn(
                "border-b border-zinc-200",
                row.rank === 1 && "bg-amber-50 font-semibold",
                row.rank === 2 && "bg-zinc-100",
                row.rank === 3 && "bg-zinc-50"
              )}
            >
              <td className="px-2 py-1.5 font-bold tabular-nums">
                {row.tied ? `T-${row.rank}` : row.rank}
              </td>
              {movement && (
                <td className="px-1 py-1.5 text-center text-xs">
                  {(() => {
                    const m = movement.map.get(row.playerId);
                    if (!m) return <span className="text-zinc-300" aria-hidden>–</span>;
                    return (
                      <SheetMovementBadge
                        m={m}
                        snapshotRound={movement.snapshotRound}
                        latestRound={movement.latestRound}
                      />
                    );
                  })()}
                </td>
              )}
              <td className="px-2 py-1.5 font-medium">{row.name}</td>
              {trends && (
                <td className="px-1 py-1.5">
                  <div className="flex justify-center">
                    <SheetSpark series={trends.get(row.playerId) ?? []} max={trendMax ?? 1} />
                  </div>
                </td>
              )}
              <td className="px-1 py-1.5 text-center tabular-nums text-zinc-600">{row.roundsPlayed}</td>
              <td className="px-1 py-1.5 text-center tabular-nums text-zinc-600">{row.wins}</td>
              <td className="px-1 py-1.5 text-center tabular-nums text-zinc-600">{row.gamePoints}</td>
              <td className="px-2 py-1.5 text-end font-semibold tabular-nums">{row.points}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Sheet footer: scoring provenance + honest scope notes */}
      <div className="mt-3 space-y-1 border-t border-dashed border-zinc-400 pt-2 text-[10px] leading-relaxed text-zinc-500">
        <p className="font-semibold text-zinc-600">{scoringLine}</p>
        {formulaLine && <p className="font-semibold text-zinc-600">{formulaLine}</p>}
        {movement && (
          <p className="font-semibold text-zinc-600">
            {t("printStandings.movementLegend", { round: movement.snapshotRound })}
          </p>
        )}
        {trends && <p className="font-semibold text-zinc-600">{t("printStandings.trendLegend")}</p>}
        <p>{policyLine}</p>
        <p>{t("printStandings.confirmedOnly")}</p>
        {hiddenCount > 0 && <p>{t("printStandings.droppedHidden", { count: hiddenCount })}</p>}
        {includeDropped && includesDroppedResults && <p>{t("standings.includesDropped")}</p>}
      </div>
    </div>
  );
}
