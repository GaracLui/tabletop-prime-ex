"use client";

// Standings tab: podium for the top 3, the full honest table (LOCKED only),
// scoring-rules editor, and CSV export (injection-safe, server-side) with an
// active-players-only scope option.

import { Camera, Columns3, Download, EyeOff, FileDown, History, Info, LayoutGrid, Loader2, Printer, Sigma, Sparkles, TrendingUp, Trophy, Undo2, Users } from "lucide-react";
import { motion } from "framer-motion";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollRegion } from "@/components/ui/scroll-region";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorState } from "@/components/tournament/error-state";
import { PlayerAvatar } from "@/components/tournament/player-avatar";
import dynamic from "next/dynamic";
import { PlayerHistoryDialog } from "@/components/tournament/player-history-dialog";
// R76 perf: conditionally mounted print dialogs load their chunks (with the
// qrcode dependency) only when actually opened.
const PrintStandingsDialog = dynamic(
  () => import("@/components/tournament/print-standings").then((m) => m.PrintStandingsDialog),
  { ssr: false }
);
const RoundRecapDialog = dynamic(
  () => import("@/components/tournament/round-recap").then((m) => m.RoundRecapDialog),
  { ssr: false }
);
import { ScoringRulesDialog } from "@/components/tournament/scoring-rules-dialog";
import { TieDetailDialog } from "@/components/tournament/tie-detail-dialog";
import { downloadCsv, currentLang } from "@/lib/tournament/client";
import { pingUsage } from "@/lib/usage-client";
import { csvRow } from "@/lib/tournament/csv";
import { buildPlayerHistory } from "@/lib/tournament/history";
import {
  DEFAULT_STANDINGS_COLS,
  STANDINGS_COLS,
  sanitizeStandingsCols,
  type StandingsCol,
  type StandingsColsState,
} from "@/lib/tournament/standings-cols";
import { computeMovement, type MovementResult } from "@/lib/tournament/movement";
import { MovementBadge } from "@/components/tournament/movement-badge";
import { replayStandings } from "@/lib/tournament/replay";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail } from "@/lib/tournament/client";
import type { Standing } from "@/lib/tournament/types";
import { useId, useMemo, useState, useEffect } from "react";
import { toast } from "sonner";
import { useStandings } from "@/hooks/use-tournament";
import { cn } from "@/lib/utils";

const MEDALS = ["🥇", "🥈", "🥉"];

// Device-level extra-columns preference (round 55) — see standings-cols.ts.
const STANDINGS_COLS_KEY = "ttprime:standings-cols";

/** Trends view when a snapshot is active — empty on purpose: sparklines tell
 *  the LIVE story, and drawing the full series next to a past-round snapshot
 *  would contradict the banner above it. */
const NO_TRENDS = new Map<string, Array<{ round: number; points: number }>>();

/** Short tiebreaker names for the tie note under the standings header. */
const TB_SHORT: Record<
  import("@/lib/tournament/types").Tiebreaker,
  "standings.tieColWins" | "standings.tieColGamePoints" | "standings.tieColTablePoints" | "standings.tieColTiebreak" | "standings.tieColVpPct" | "standings.tieColH2H" | "standings.tieColMargin" | "standings.tieColBuchholz" | "standings.tieColTableStrength" | "standings.tieColBestPlace" | "standings.tieColDropWorst"
> = {
  wins: "standings.tieColWins",
  gamePoints: "standings.tieColGamePoints",
  tablePoints: "standings.tieColTablePoints",
  tiebreakPoints: "standings.tieColTiebreak",
  vpPercentage: "standings.tieColVpPct",
  headToHead: "standings.tieColH2H",
  margin: "standings.tieColMargin",
  buchholz: "standings.tieColBuchholz",
  tableStrength: "standings.tieColTableStrength",
  bestPlacement: "standings.tieColBestPlace",
  dropWorstRound: "standings.tieColDropWorst",
};

export function StandingsTab({ event, staffMode = false }: { event: ApiEventDetail; staffMode?: boolean }) {
  const { t } = useI18n();
  const { data, isLoading, isError, error, refetch, isRefetching } = useStandings(event.id);
  // CSV export goes through fetch+blob so the organizer passcode header rides
  // along and failures surface as honest toasts instead of a saved error page.
  const [exporting, setExporting] = useState<"all" | "active" | null>(null);
  // Printable standings sheet (same print pipeline as the table slips).
  const [printOpen, setPrintOpen] = useState(false);
  // Shareable recap card (round 34): standings as a downloadable/copyable PNG.
  const [recapOpen, setRecapOpen] = useState(false);
  // Player journey: clicking a standings row opens the round-by-round story.
  const [journeyPlayer, setJourneyPlayer] = useState<{ id: string; name: string; rank: number } | null>(null);
  // "Why is this rank shared?" — the tie-explainer for a shared rank group.
  const [tieRank, setTieRank] = useState<number | null>(null);
  // Time machine (round 36): "live" renders the server standings; a round
  // number re-derives the standings as they stood after that round, client-
  // side, with the same pure engine the API uses (see replay.ts).
  const [snapshotSel, setSnapshotSel] = useState<string>("live");
  // Round-by-round points grid (round 36).
  const [gridOpen, setGridOpen] = useState(false);
  // Extra tiebreaker columns (round 55): the engine computes every tiebreak
  // basis for every row — the organizer only opts in to which ones render.
  // Device-level pref, hydrated after mount (deferred tick, SSR-safe).
  const [extraCols, setExtraCols] = useState<StandingsColsState>(DEFAULT_STANDINGS_COLS);
  const [colsReady, setColsReady] = useState(false);
  useEffect(() => {
    const tick = setTimeout(() => {
      setExtraCols(sanitizeStandingsCols(localStorage.getItem(STANDINGS_COLS_KEY)));
      setColsReady(true);
    }, 0);
    return () => clearTimeout(tick);
  }, []);
  function updateExtraCols(next: StandingsColsState) {
    setExtraCols(next);
    try {
      localStorage.setItem(STANDINGS_COLS_KEY, JSON.stringify(next));
    } catch {
      /* private mode — the choice still applies for this session */
    }
  }
  const showCol = (col: StandingsCol) => colsReady && extraCols[col];

  const snapshotNum = snapshotSel === "live" ? null : Number(snapshotSel);
  const snapshot = useMemo(() => {
    if (!data || snapshotNum === null) return null;
    // Defensive: a selection can go stale if results are unlocked elsewhere —
    // an invalid round silently falls back to live instead of showing zeros.
    if (!data.meta.roundsPlayed.includes(snapshotNum)) return null;
    return replayStandings(event, snapshotNum);
  }, [data, event, snapshotNum]);
  // What the table/podium/print/recap render: the snapshot when active, the
  // server standings otherwise. Same shape — zero special cases downstream.
  const view = data ? (snapshot ?? data) : null;
  // R71 groups/pools: "all" renders the global board (organizer overview);
  // a label renders that pool's OWN ranked rows — Group A's 1st stays
  // Group A's 1st, never a mixed-board rank.
  const [groupSel, setGroupSel] = useState<string>("all");
  const groupTabs = view?.groups ?? [];
  const viewRows = useMemo(() => {
    if (!view) return [] as Standing[];
    if (groupTabs.length > 0 && groupSel !== "all") return view.groupStandings?.[groupSel] ?? [];
    return view.standings;
  }, [view, groupTabs.length, groupSel]);
  const tieGroup = tieRank !== null ? viewRows.filter((s) => s.rank === tieRank) : [];

  // Round-by-round running totals per player (round 31): computed from the
  // SAME serialized detail + builder the journey dialog uses, so the trend is
  // exactly the Points column's story — LOCKED results only, exhibition
  // rounds excluded, and totals re-derived under the CURRENT scoring
  // components (an event that counts position-only draws position-only
  // trends; nothing here assumes position+game+bonus). Zero API change.
  const trends = useMemo(() => {
    const map = new Map<string, Array<{ round: number; points: number }>>();
    if (!data) return map;
    for (const row of data.standings) {
      map.set(
        row.playerId,
        buildPlayerHistory(event, row.playerId).flatMap((h) =>
          h.cumulative !== null ? [{ round: h.roundNumber, points: h.cumulative }] : []
        )
      );
    }
    return map;
  }, [event, data]);
  // Shared vertical scale: 0 → the current leader's running max. Per-row
  // autoscaling would make every line look equally dramatic — dishonest.
  const trendMax = useMemo(() => {
    let max = 1;
    for (const series of trends.values())
      for (const p of series) if (p.points > max) max = p.points;
    return max;
  }, [trends]);

  // Rank movement vs the previous fully-locked round (round 35): recomputed
  // client-side with the same pure engine the standings route runs, so the
  // ▲/▼ story can never contradict the table it sits in. Aggregate ranks
  // only — honest for events with any scoring formula. null = fewer than
  // two locked rounds → no movement chrome at all. Movement compares two
  // LIVE snapshots, so it is hidden while the time machine is open.
  const movement = useMemo(
    () => (data && !snapshot ? computeMovement(event, data.standings) : null),
    [event, data, snapshot]
  );
  const trendsView = snapshot ? NO_TRENDS : trends;
  // LIVE rounds with locked results — the scrubber's options and the grid's
  // columns. Kept separate from `view` on purpose: the grid renders only when
  // live, but TS can't narrow that through the view guard.
  const liveRounds = data?.meta.roundsPlayed ?? [];

  async function handleExport(scope: "all" | "active") {
    if (exporting) return;
    setExporting(scope);
    try {
      await downloadCsv(event.id, scope === "active" ? { excludeDropped: true } : undefined);
    } catch (err) {
      const code = (err as { code?: string }).code;
      toast.error(
        code === "ORGANIZER_AUTH_INVALID"
          ? t("auth.errors.invalid")
          : code === "ORGANIZER_RATE_LIMITED"
            ? t("auth.errors.rateLimited")
            : `${t("standings.exportFailed")} — ${err instanceof Error ? err.message : t("common.unknownError")}`,
        { duration: 7000 }
      );
    } finally {
      setExporting(null);
    }
  }

  // Export of the CURRENT VIEW (round 38): exactly the table on screen —
  // live standings, or the time-machine snapshot when one is active. Pure
  // client-side (Blob download), so it's staff-safe and needs no passcode:
  // it can never show anything the screen doesn't already show. Columns ride
  // the event's own scoring composition — a position-only event exports no
  // Game-points column, a game-only event no Table-points column (never a
  // hardcoded position+game+bonus formula). R60: headers follow the app's
  // language (same csv.* dictionary the server routes use); csvRow keeps the
  // injection protection.
  const [exportingView, setExportingView] = useState(false);
  async function handleExportView() {
    if (!view || exportingView) return;
    setExportingView(true);
    try {
      const c = event.scoringRules.components;
      // R72: when pools exist, the Group column rides along — the export
      // mirrors the on-screen tab exactly, groups included ("All" tab shows
      // each row's pool; a pool tab shows only that pool's rows).
      const withGroups = groupTabs.length > 0;
      const groupById = new Map(event.players.map((p) => [p.id, p.group ?? ""]));
      const lines = [
        csvRow([t("csv.vTitle")]),
        csvRow([t("csv.event"), event.name]),
        csvRow([t("csv.game"), event.gameName]),
        csvRow([t("csv.eventCode"), event.eventCode]),
        csvRow([t("csv.scope"), snapshotNum === null ? t("csv.vScopeLive") : t("csv.vScopeSnapshot", { n: snapshotNum })]),
        ...(withGroups
          ? ([csvRow([t("csv.colGroup"), groupTabs.map((k) => k || t("groups.ungrouped")).join(" / ")])] as const)
          : []),
        csvRow([t("csv.generated"), new Date().toISOString()]),
        "",
        csvRow([
          t("csv.colRank"),
          t("csv.colPlayer"),
          ...(withGroups ? ([t("csv.colGroup")] as const) : []),
          t("csv.colRounds"),
          t("csv.colWins"),
          ...(c.game ? ([t("csv.colGamePoints")] as const) : []),
          ...(c.position ? ([t("csv.colTablePoints")] as const) : []),
          t("csv.colPoints"),
          t("csv.colTied"),
        ]),
      ];
      for (const s of viewRows) {
        lines.push(
          csvRow([
            s.rank,
            s.name,
            ...(withGroups ? ([groupById.get(s.playerId) ?? ""] as const) : []),
            s.roundsPlayed,
            s.wins,
            ...(c.game ? ([s.gamePoints] as const) : []),
            ...(c.position ? ([s.tablePoints] as const) : []),
            s.points,
            s.tied ? t("csv.yes") : t("csv.no"),
          ])
        );
      }
      // UTF-8 BOM so Excel reads accented names correctly; CRLF endings.
      const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${event.eventCode}-standings${snapshotNum !== null ? `-after-round-${snapshotNum}` : ""}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      // R87: usage ping — a real "export view" download happened.
      pingUsage("csv_view_export", { lang: currentLang() });
      toast.success(t("standings.exportViewDone", { n: viewRows.length }));
    } catch (err) {
      toast.error(
        `${t("standings.exportFailed")} — ${err instanceof Error ? err.message : t("common.unknownError")}`,
        { duration: 7000 }
      );
    } finally {
      setExportingView(false);
    }
  }

  const podium = viewRows.slice(0, 3).filter((s) => s.roundsPlayed > 0);
  const tiedCount = viewRows.filter((s) => s.tied && s.roundsPlayed > 0).length;
  // Bonus-round chips follow the view: in a snapshot, only bonus rounds the
  // snapshot actually includes are claimed as "included".
  const bonusWithResults = event.rounds.filter(
    (r) => r.isBonus && r.stats.locked > 0 && (snapshotNum === null || r.number <= snapshotNum)
  );
  const countingBonus = bonusWithResults.filter((r) => r.countsTowardStandings);
  const exhibitionRounds = bonusWithResults.filter((r) => !r.countsTowardStandings);
  const hasBonusResults = countingBonus.length > 0;
  const bonusSummary =
    countingBonus.length === 1
      ? countingBonus[0].label ?? t("standings.bonusRoundN", { n: countingBonus[0].number })
      : t("standings.bonusRoundsMany", { count: countingBonus.length });
  const exhibitionSummary =
    exhibitionRounds.length === 1
      ? exhibitionRounds[0].label ?? t("standings.exhibitionRoundN", { n: exhibitionRounds[0].number })
      : t("standings.exhibitionRoundsMany", { count: exhibitionRounds.length });

  return (
    <Card>
      <CardHeader className="p-4 sm:p-6 sm:pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Trophy className="size-4 text-primary" aria-hidden />
            {t("standings.title")}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            {/* Staff view: rules editing and CSV export are organizer-only
                (guaranteed 401 on a protected event) — filtered, not shown
                disabled. Print stays: it only renders data already visible. */}
            {!staffMode && <ScoringRulesDialog event={event} />}
            <Button
              variant="outline"
              className="min-h-11 gap-2 px-3 sm:px-4"
              disabled={!data || data.standings.length === 0}
              onClick={() => setRecapOpen(true)}
              aria-label={t("recap.title")}
            >
              <Camera className="size-4" aria-hidden />
              <span className="hidden sm:inline">{t("recap.title")}</span>
            </Button>
            <Button
              variant="outline"
              className="min-h-11 gap-2 px-3 sm:px-4"
              disabled={!data || data.standings.length === 0}
              onClick={() => setPrintOpen(true)}
              aria-label={t("printStandings.title")}
            >
              <Printer className="size-4" aria-hidden />
              <span className="hidden sm:inline">{t("standings.printBtn")}</span>
            </Button>
            {/* Extra tiebreaker columns (round 55): device pref, view-only —
                staff devices get it too (no authority needed, like print). */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className="min-h-11 gap-2 px-3 sm:px-4"
                  aria-label={t("standings.columns")}
                  title={t("standings.columns")}
                >
                  <Columns3 className="size-4" aria-hidden />
                  <span className="hidden sm:inline">{t("standings.columns")}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto scroll-slim">
                <DropdownMenuLabel>{t("standings.columnsTitle")}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {STANDINGS_COLS.map((col) => (
                  <DropdownMenuCheckboxItem
                    key={col}
                    checked={extraCols[col]}
                    onCheckedChange={(v) => updateExtraCols({ ...extraCols, [col]: v === true })}
                    onSelect={(e) => e.preventDefault()}
                    className="min-h-9"
                  >
                    {col === "avgPoints" ? t("standings.colAvg") : t(TB_SHORT[col])}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {!staffMode && (
              <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="min-h-11 gap-2" aria-label={t("standings.exportMenuAria")}>
                  <Download className="size-4" aria-hidden />
                  {t("standings.exportCsv")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuLabel>{t("standings.exportMenuAria")}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={exporting !== null}
                  className="min-h-11 gap-2"
                  aria-label={t("standings.exportAria")}
                  onSelect={(e) => {
                    e.preventDefault();
                    void handleExport("all");
                  }}
                >
                  {exporting === "all" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}
                  {exporting === "all" ? t("standings.exportPreparing") : t("standings.exportAll")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={exporting !== null}
                  className="min-h-11 gap-2"
                  aria-label={t("standings.exportAria")}
                  onSelect={(e) => {
                    e.preventDefault();
                    void handleExport("active");
                  }}
                >
                  {exporting === "active" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <EyeOff className="size-4" aria-hidden />}
                  {exporting === "active" ? t("standings.exportPreparing") : t("standings.exportActiveOnly")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            )}
          </div>
        </div>
        {/* R71 groups/pools: one podium per label. "All" is the organizer's
            overview (global ranks across pools); a label renders that pool's
            OWN ranked rows — Group A's 1st stays Group A's 1st. */}
        {view && groupTabs.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pb-2" role="tablist" aria-label={t("groups.tabsAria")}>
            <Button
              variant={groupSel === "all" ? "default" : "outline"}
              size="sm"
              className="min-h-9 rounded-full px-3.5"
              onClick={() => setGroupSel("all")}
              aria-pressed={groupSel === "all"}
            >
              {t("groups.tabAll")}
            </Button>
            {groupTabs.map((key) => (
              <Button
                key={key || "open"}
                variant={groupSel === key ? "default" : "outline"}
                size="sm"
                className="min-h-9 rounded-full px-3.5"
                onClick={() => setGroupSel(key)}
                aria-pressed={groupSel === key}
                // R72: the split's head-count rides the tab — "A (20)" answers
                // "is everyone accounted for?" without opening the roster.
                title={t("groups.tabCountAria", { label: key || t("groups.ungrouped"), count: view.groupStandings?.[key]?.length ?? 0 })}
              >
                {key || t("groups.ungrouped")}
                <span className="ml-1 text-[11px] font-normal tabular-nums opacity-70">
                  {view.groupStandings?.[key]?.length ?? 0}
                </span>
              </Button>
            ))}
          </div>
        )}
        {printOpen && view && (
          <PrintStandingsDialog
            event={event}
            data={view}
            movement={movement}
            trends={trendsView}
            trendMax={trendMax}
            onClose={() => setPrintOpen(false)}
          />
        )}
        {recapOpen && view && (
          <RoundRecapDialog
            event={event}
            data={view}
            // R73 pools: the card follows the active pool pill — "what you see
            // is what you share". The All tab (and ungrouped events) keeps the
            // classic global-board card.
            groupKey={groupTabs.length > 0 && groupSel !== "all" ? groupSel : null}
            onClose={() => setRecapOpen(false)}
          />
        )}
        {view && (
          <p className="text-xs text-muted-foreground">
            {view.meta.lockedTables === 1
              ? t("standings.basedOnTablesOne")
              : t("standings.basedOnTablesMany", { count: view.meta.lockedTables })}{" "}
            ·{" "}
            {view.meta.roundsPlayed.length === 1
              ? t("standings.roundsScoredOne")
              : t("standings.roundsScoredMany", { count: view.meta.roundsPlayed.length })}
            {view.meta.includesDroppedResults ? t("standings.includesDropped") : ""}
          </p>
        )}
        {/* Non-default formula: say what the Points column actually sums.
            Only rendered when a component is toggled off — no noise when the
            event scores the classic position + game + bonus. */}
        {(() => {
          const c = event.scoringRules.components;
          if (c.position && c.game && c.bonus) return null;
          const parts = (
            [
              [c.position, t("rules.partPosition")],
              [c.game, t("rules.partGame")],
              [c.bonus, t("rules.partBonus")],
            ] as Array<[boolean, string]>
          )
            .filter(([on]) => on)
            .map(([, label]) => label)
            .join(" + ");
          return (
            <p className="flex items-center gap-1.5 text-xs font-medium text-sky-700 dark:text-sky-400">
              <Sigma className="size-3.5 shrink-0" aria-hidden />
              {t("rules.formula", { parts })}
            </p>
          );
        })()}
        {staffMode && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <EyeOff className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
            {t("standings.staffNote")}
          </p>
        )}
        {hasBonusResults && (
          <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            <Sparkles className="size-3.5" aria-hidden />
            {t("standings.bonusIncluded", { label: bonusSummary })}
          </p>
        )}
        {tiedCount > 0 && (
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Users className="size-3.5 shrink-0" aria-hidden />
            {event.scoringRules.tiebreakers.length > 0
              ? t("standings.tiesNoteChain", {
                  count: tiedCount,
                  chain: event.scoringRules.tiebreakers.map((tb) => t(TB_SHORT[tb])).join(" › "),
                })
              : t("standings.tiesNote", { count: tiedCount })}
          </p>
        )}
        {exhibitionRounds.length > 0 && (
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <EyeOff className="size-3.5" aria-hidden />
            {t("standings.exhibitionExcluded", { label: exhibitionSummary })}
          </p>
        )}
      </CardHeader>
      <CardContent className="p-4 sm:p-6">
        {isLoading && (
          <div className="space-y-2" aria-hidden>
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        )}
        {isError && (
          <ErrorState
            title={t("standings.loadFailed")}
            message={error instanceof Error ? error.message : t("common.unknownError")}
            onRetry={() => refetch()}
            pending={isRefetching}
          />
        )}
        {data && data.standings.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center">
            <Trophy className="size-8 text-muted-foreground" aria-hidden />
            <p className="font-medium">{t("standings.noStandings")}</p>
            <p className="text-sm text-muted-foreground">{t("standings.noStandingsHint")}</p>
          </div>
        )}

        {view && viewRows.length > 0 && (
          <>
            {/* Replay + grid toolbar (round 36). The scrubber re-derives past
                standings client-side with the same pure engine the API uses;
                the grid shows per-round aggregate totals. Both are read-only
                views of data already on screen — staff-safe. */}
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Select value={snapshotSel} onValueChange={setSnapshotSel}>
                <SelectTrigger
                  className="min-h-11 w-[230px] gap-2 px-3 text-sm sm:w-[250px]"
                  aria-label={t("standings.snapshotSelectAria")}
                >
                  <History className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="live">{t("standings.snapshotLive")}</SelectItem>
                  {liveRounds.map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {t("standings.snapshotRoundN", { n })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant={gridOpen ? "secondary" : "outline"}
                className="min-h-11 gap-2 px-3 sm:px-4"
                onClick={() => setGridOpen((v) => !v)}
                aria-pressed={gridOpen}
                disabled={liveRounds.length === 0}
              >
                <LayoutGrid className="size-4" aria-hidden />
                {t("standings.gridToggle")}
              </Button>
              {/* Export the view on screen (round 38): snapshot-aware — with
                  the time machine open the file is the snapshot, honestly
                  labeled in its Scope row and filename. Read-only, staff-safe. */}
              <Button
                variant="outline"
                className="min-h-11 gap-2 px-3 sm:px-4"
                onClick={() => void handleExportView()}
                disabled={exportingView}
                aria-label={t("standings.exportViewAria")}
              >
                {exportingView ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <FileDown className="size-4" aria-hidden />
                )}
                {t("standings.exportView")}
              </Button>
            </div>

            {snapshot && snapshotNum !== null && (
              <div
                role="status"
                className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <span className="flex items-center gap-1.5">
                  <History className="size-4 shrink-0" aria-hidden />
                  {t("standings.snapshotBanner", { n: snapshotNum })}
                </span>
                <Button
                  variant="outline"
                  className="min-h-11 gap-1.5 border-amber-400 px-3 text-xs dark:border-amber-700"
                  onClick={() => setSnapshotSel("live")}
                >
                  <Undo2 className="size-3.5" aria-hidden />
                  {t("standings.snapshotBack")}
                </Button>
              </div>
            )}

            {gridOpen && !snapshot && liveRounds.length > 0 && (
              <PointsGrid event={event} rows={viewRows} rounds={liveRounds} />
            )}

            {podium.length > 0 && <Podium rows={podium} trends={trendsView} trendMax={trendMax} movement={movement} />}

            {/* R107: focusable named region — keyboard users can scroll the standings. */}
            <ScrollRegion className="max-h-96 overflow-auto scroll-slim rounded-lg border" label={t("standings.regionAria")}>
              <Table>
                <TableHeader className="sticky top-0 bg-card">
                  <TableRow>
                    <TableHead className="w-14 pl-3 sm:pl-4">#</TableHead>
                    <TableHead>{t("standings.colPlayer")}</TableHead>
                    <TableHead className="text-center">{t("standings.colRds")}</TableHead>
                    <TableHead className="text-center">{t("standings.colWins")}</TableHead>
                    <TableHead className="text-center">{t("standings.colGamePts")}</TableHead>
                    {STANDINGS_COLS.map(
                      (col) =>
                        showCol(col) && (
                          <TableHead key={col} className="whitespace-nowrap text-center">
                            {col === "avgPoints" ? t("standings.colAvg") : t(TB_SHORT[col])}
                          </TableHead>
                        )
                    )}
                    <TableHead className="hidden text-center md:table-cell">
                      <span
                        className="inline-flex cursor-help items-center gap-1"
                        title={t("standings.trendScaleNote")}
                        aria-label={t("standings.trendScaleNote")}
                      >
                        <TrendingUp className="size-3.5 text-muted-foreground" aria-hidden />
                        {t("standings.colTrend")}
                      </span>
                    </TableHead>
                    <TableHead className="text-right pr-3 sm:pr-4">{t("standings.colPoints")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {viewRows.map((row, idx) => (
                    <motion.tr
                      key={row.playerId}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2, delay: Math.min(idx * 0.03, 0.3) }}
                      className={cn(
                        "border-b transition-colors last:border-0 hover:bg-muted/40",
                        row.rank === 1 && "bg-amber-50/70 dark:bg-amber-950/30",
                        row.rank === 2 && "bg-zinc-50 dark:bg-zinc-900/50"
                      )}
                    >
                      <TableCell className="py-3 pl-3 font-medium sm:pl-4">
                        <div className="flex items-center gap-0.5">
                          <span aria-hidden>{row.rank <= 3 ? MEDALS[row.rank - 1] : row.tied ? `T-${row.rank}` : row.rank}</span>
                          <span className="sr-only">
                            {row.tied ? t("standings.tiedRankAria", { rank: row.rank }) : t("standings.rankAria", { rank: row.rank })}
                          </span>
                          {row.tied && (
                            <button
                              type="button"
                              className="ml-0.5 -m-1.5 flex size-9 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              onClick={() => setTieRank(row.rank)}
                              aria-label={t("standings.whyAria", { rank: row.rank })}
                              title={t("standings.whyAria", { rank: row.rank })}
                            >
                              <Info className="size-3.5" aria-hidden />
                            </button>
                          )}
                        </div>
                        {(() => {
                          if (!movement) return null;
                          const m = movement.map.get(row.playerId);
                          return m ? (
                            <MovementBadge
                              m={m}
                              snapshotRound={movement.snapshotRound}
                              latestRound={movement.latestRound}
                              name={row.name}
                            />
                          ) : null;
                        })()}
                      </TableCell>
                      <TableCell>
                        <button
                          type="button"
                          className="flex min-h-11 items-center gap-2 rounded-lg px-1.5 py-1 -my-1 -ml-1.5 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => setJourneyPlayer({ id: row.playerId, name: row.name, rank: row.rank })}
                          aria-label={t("history.viewAria", { name: row.name })}
                        >
                          <PlayerAvatar name={row.name} />
                          <span className="font-medium">{row.name}</span>
                        </button>
                      </TableCell>
                      <TableCell className="text-center tabular-nums text-muted-foreground">{row.roundsPlayed}</TableCell>
                      <TableCell className="text-center tabular-nums text-muted-foreground">{row.wins}</TableCell>
                      <TableCell className="text-center tabular-nums text-muted-foreground">{row.gamePoints}</TableCell>
                      {STANDINGS_COLS.map((col) =>
                        showCol(col) ? (
                          <TableCell
                            key={col}
                            className="whitespace-nowrap text-center tabular-nums text-muted-foreground"
                          >
                            {col === "bestPlacement" && row.bestPlacement === 0 ? (
                              <span aria-hidden>—</span>
                            ) : col === "avgPoints" || col === "margin" ? (
                              row[col].toFixed(1)
                            ) : (
                              row[col]
                            )}
                          </TableCell>
                        ) : null
                      )}
                      <TableCell className="hidden md:table-cell">
                        {(() => {
                          const series = trendsView.get(row.playerId) ?? [];
                          // One locked round is a dot, not a trend — the table
                          // already tells that story better than a line would.
                          // (Also dash while a snapshot is active: the sparkline
                          // tells the LIVE story and would contradict the banner.)
                          if (series.length < 2)
                            return <span className="block text-center text-muted-foreground/40" aria-hidden>—</span>;
                          return (
                            <div className="flex justify-center">
                              <TrendSpark series={series} max={trendMax} name={row.name} />
                            </div>
                          );
                        })()}
                      </TableCell>
                      <TableCell className="pr-3 text-right font-semibold tabular-nums sm:pr-4">{row.points}</TableCell>
                    </motion.tr>
                  ))}
                </TableBody>
              </Table>
            </ScrollRegion>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{t("standings.footnote")}</p>
          </>
        )}
      </CardContent>

      {tieRank !== null && tieGroup.length > 1 && (
        <TieDetailDialog
          rank={tieRank}
          group={tieGroup}
          chain={event.scoringRules.tiebreakers}
          onClose={() => setTieRank(null)}
        />
      )}

      {journeyPlayer && (
        <PlayerHistoryDialog
          event={event}
          player={journeyPlayer}
          rank={journeyPlayer.rank}
          onClose={() => setJourneyPlayer(null)}
        />
      )}
    </Card>
  );
}

function Podium({
  rows,
  trends,
  trendMax,
  movement,
}: {
  rows: Array<{ playerId: string; name: string; points: number; wins: number; gamePoints: number; rank: number; tied: boolean; roundsPlayed: number }>;
  trends: Map<string, Array<{ round: number; points: number }>>;
  trendMax: number;
  movement: MovementResult | null;
}) {
  const { t, ordinal } = useI18n();
  // Display order: rank-2 group · rank-1 group (all of it, ties included) · rank-3.
  // Place comes from the rank itself — a shared 1st shows two golds.
  const ordered = [
    ...rows.filter((r) => r.rank === 2),
    ...rows.filter((r) => r.rank === 1),
    ...rows.filter((r) => r.rank === 3),
  ];
  const heights = ["pt-2", "pt-0", "pt-4"];

  return (
    <div className="mb-5 grid grid-cols-3 items-end gap-2 sm:gap-3" aria-label={t("standings.podiumAria")}>
      {ordered.map((row, i) => {
        const place = row.rank;
        return (
          <motion.div
            key={row.playerId}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: i * 0.08 }}
            className={cn(
              "flex flex-col items-center gap-1.5 rounded-xl border bg-gradient-to-b p-3 text-center sm:p-4",
              place === 1
                ? "from-amber-100 to-card dark:from-amber-950/40 dark:to-card border-amber-300 dark:border-amber-800"
                : place === 2
                  ? "from-zinc-100 to-card dark:from-zinc-900 dark:to-card"
                  : "from-orange-50 to-card dark:from-orange-950/30 dark:to-card"
            )}
          >
            <span className="text-2xl" aria-hidden>
              {MEDALS[place - 1]}
            </span>
            <span className="sr-only">{t("standings.place", { n: place })}</span>
            <div className={cn("w-full", heights[i])}>
              <div className="flex justify-center">
                <PlayerAvatar name={row.name} />
              </div>
              <p className="mt-1.5 truncate text-sm font-semibold">{row.name}</p>
              {row.tied && (
                <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                  {t("standings.sharedPlace", { place: ordinal(place) })}
                </p>
              )}
              <p className="tabular-nums text-xs text-muted-foreground">
                {t("standings.ptsWins", { points: row.points, wins: row.wins })}
              </p>
              {(() => {
                const m = movement?.map.get(row.playerId);
                return m ? (
                  <div className="flex justify-center">
                    <MovementBadge
                      m={m}
                      snapshotRound={movement!.snapshotRound}
                      latestRound={movement!.latestRound}
                      name={row.name}
                    />
                  </div>
                ) : null;
              })()}
              {(() => {
                const series = trends.get(row.playerId) ?? [];
                if (series.length < 2) return null;
                return (
                  <div className="mt-1.5 flex justify-center" title={t("standings.trendScaleNote")}>
                    <TrendSpark series={series} max={trendMax} name={row.name} width={104} height={30} decorative />
                  </div>
                );
              })()}
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}

/** Round-by-round running-total sparkline (round 31). Pure SVG, no chart
 * dependency. `max` is the EVENT-wide running max (shared scale — heights are
 * comparable across rows), the x-axis is the player's own countable rounds.
 * decorative: podium variant — aria-hidden there since the table row right
 * below carries the accessible version of the same information. */
function TrendSpark({
  series,
  max,
  name,
  width = 76,
  height = 24,
  decorative = false,
}: {
  series: Array<{ round: number; points: number }>;
  max: number;
  name: string;
  width?: number;
  height?: number;
  decorative?: boolean;
}) {
  const { t } = useI18n();
  // useId() contains colons; sanitized — url(#…) fragment references with
  // raw colons misbehave in some browsers/CSS contexts.
  const gradientId = `spark${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const PAD = 2.5;
  const n = series.length;
  const xs = (i: number) => PAD + (i * (width - PAD * 2)) / Math.max(n - 1, 1);
  const ys = (v: number) =>
    n === 1 ? height / 2 : height - PAD - (v / max) * (height - PAD * 2);
  const coords = series.map((p, i) => ({ x: xs(i), y: ys(p.points) }));
  const line = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const area = `M ${coords[0].x.toFixed(1)},${(height - PAD).toFixed(1)} L ${coords
    .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" L ")} L ${coords[n - 1].x.toFixed(1)},${(height - PAD).toFixed(1)} Z`;
  const label = series
    .map((p) => t("standings.trendPoint", { round: p.round, points: p.points }))
    .join(" · ");

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="text-primary"
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : t("standings.trendAria", { name, series: label })}
      focusable={false}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity={0.22} />
          <stop offset="100%" stopColor="currentColor" stopOpacity={0.02} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} stroke="none" />
      <motion.polyline
        points={line}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0, opacity: 0.35 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ duration: 0.7, ease: "easeOut" }}
      />
      {coords.map((c, i) => (
        <g key={series[i].round}>
          <circle cx={c.x} cy={c.y} r={i === n - 1 ? 2.2 : 1.4} fill="currentColor" />
          {!decorative && (
            <circle cx={c.x} cy={c.y} r={7} fill="transparent">
              <title>{t("standings.trendPoint", { round: series[i].round, points: series[i].points })}</title>
            </circle>
          )}
        </g>
      ))}
      {/* Full-series summary lives in the title for assistive + hover tech. */}
      {!decorative && <title>{label}</title>}
    </svg>
  );
}

/** Round-by-round points grid (round 36): one row per player in standings
 *  order, one column per round that has locked countable results. Each cell
 *  is the AGGREGATE total the player earned that round (a BYE consolation
 *  included as its total) — exactly the per-round contribution the Points
 *  column sums, never a decomposition, so the grid stays correct for events
 *  that don't score position + game + bonus. Intensity buckets against the
 *  best single round by anyone; missed rounds read as an honest dash. */
function PointsGrid({
  event,
  rows,
  rounds,
}: {
  event: ApiEventDetail;
  rows: Standing[];
  rounds: number[];
}) {
  const { t } = useI18n();
  const cells = useMemo(() => {
    const map = new Map<string, { points: number; isBye: boolean }>();
    for (const row of rows) {
      for (const h of buildPlayerHistory(event, row.playerId)) {
        if (h.scoreState !== "LOCKED" || !h.countsTowardStandings || h.total === null) continue;
        map.set(`${row.playerId}:${h.roundNumber}`, { points: h.total, isBye: h.isBye });
      }
    }
    return map;
  }, [event, rows]);

  const max = useMemo(() => {
    let m = 0;
    for (const c of cells.values()) if (c.points > m) m = c.points;
    return m;
  }, [cells]);

  const shade = (v: number): string => {
    if (v <= 0) return "bg-muted/40 text-muted-foreground";
    const r = max > 0 ? v / max : 0;
    if (r >= 0.75) return "bg-amber-500/85 text-amber-950 dark:bg-amber-400/70 dark:text-amber-950";
    if (r >= 0.5) return "bg-amber-400/60 text-amber-950 dark:bg-amber-400/45 dark:text-amber-950";
    if (r >= 0.25) return "bg-amber-300/50 text-amber-950 dark:bg-amber-400/25 dark:text-amber-100";
    return "bg-amber-200/40 text-amber-950 dark:bg-amber-400/12 dark:text-amber-100";
  };

  return (
    <section className="mb-5 overflow-hidden rounded-lg border" aria-label={t("standings.gridTitle")}>
      <div className="border-b bg-muted/30 px-3 py-2">
        <p className="text-sm font-semibold">{t("standings.gridTitle")}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("standings.gridDesc")}</p>
      </div>
      {/* R107: the grid wrapper is named by the section header; the scroll
          surface itself becomes a focusable region (points grid scrolls in
          both axes on long events). */}
      <ScrollRegion className="max-h-96 overflow-auto scroll-slim" label={t("standings.gridScrollAria")}>
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-10 border-b bg-card px-3 py-2 text-left font-medium text-muted-foreground"
              >
                {t("standings.colPlayer")}
              </th>
              {rounds.map((n) => (
                <th
                  key={n}
                  scope="col"
                  className="border-b border-l px-2.5 py-2 text-center font-semibold text-muted-foreground"
                  title={t("standings.gridColTitle", { n })}
                >
                  R{n}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.playerId} className="hover:bg-muted/30">
                <td className="sticky left-0 z-10 border-b bg-card px-3 py-1.5 font-medium whitespace-nowrap">
                  <span className="tabular-nums font-semibold text-muted-foreground" aria-hidden>
                    {row.rank <= 3 ? MEDALS[row.rank - 1] : row.tied ? `T-${row.rank}` : row.rank}
                  </span>{" "}
                  {row.name}
                  <span className="sr-only">
                    {row.tied ? t("standings.tiedRankAria", { rank: row.rank }) : t("standings.rankAria", { rank: row.rank })}
                  </span>
                </td>
                {rounds.map((n) => {
                  const cell = cells.get(`${row.playerId}:${n}`);
                  return (
                    <td
                      key={n}
                      className={cn(
                        "border-b border-l px-2.5 py-1.5 text-center font-semibold tabular-nums",
                        shade(cell?.points ?? 0)
                      )}
                    >
                      {cell ? cell.points : "—"}
                      <span className="sr-only">
                        {cell
                          ? cell.isBye
                            ? t("standings.gridCellByeAria", { n, points: cell.points })
                            : t("standings.gridCellAria", { n, points: cell.points })
                          : t("standings.gridMissed")}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
      <div className="flex flex-wrap items-center gap-2 border-t bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        <span>{t("standings.gridLegend")}</span>
        <span className="flex items-center gap-1" aria-hidden>
          {[0.05, 0.3, 0.55, 0.85].map((r) => (
            <span key={r} className={cn("size-3 rounded-sm", shade(Math.max(1, Math.round(r * max))))} />
          ))}
        </span>
      </div>
    </section>
  );
}

