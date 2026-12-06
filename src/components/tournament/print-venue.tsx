"use client";

// Venue standings print (round 12): the public screen gets the same print
// pipeline as the organizer's sheet. Prints through the shared body-level
// portal (.print-root in print-host.ts): @media print in globals.css hides
// every direct child of <body> except the portal. The sheet always renders
// light (paper look) in both themes.
//
// R73 pools: the venue screen promises each pool its own podium — the poster
// must keep that promise on paper. A pooled night prints ONE SHEET PER POOL
// (amber strip, page-break between pools) so Group A's list lands at Group
// A's corner; ungrouped events keep the classic single board, byte-for-byte.

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import { Bookmark, MonitorSpeaker, Printer, Trophy, Users } from "lucide-react";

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
import type { ShareViewResponse } from "@/lib/tournament/client";
import type { Movement, MovementPayload } from "@/lib/tournament/movement";
import { cn } from "@/lib/utils";

export function VenuePrintDialog({
  data,
  onClose,
}: {
  data: ShareViewResponse;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const rows = data.standings ?? [];

  // R73 pools: one sheet per pool, mirroring the venue's per-pool podiums.
  // No scope toggles here (the public print stays decision-free); the pool
  // split IS the decision the event already made.
  const pools =
    (data.groups?.length ?? 0) > 0 && data.groupStandings
      ? data.groups
          .map((key) => ({ key, rows: data.groupStandings?.[key] ?? [] }))
          .filter((p) => p.rows.length > 0)
      : null;
  const sheets = pools ?? [{ key: "", rows }];
  const rowsCount = sheets.reduce((n, s) => n + s.rows.length, 0);

  // R78 print parity: the paper mirrors the screen's ▲/▼ chips. Per-pool
  // sheets carry their pool's movement; the ungrouped sheet the global one.
  const movementFor = (key: string): MovementPayload | null =>
    pools ? (data.groupMovement?.[key] ?? null) : data.movement;

  // The sheet doubles as a wall poster: the QR closes the loop from paper
  // back to the live screen. Uses the organizer's configured public origin
  // when set — the screen device itself often sits on an address phones
  // can't reach, which is exactly the dead-poster failure mode.
  const scanOrigin =
    typeof window !== "undefined" ? data.event.publicBaseUrl || window.location.origin : "";
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!scanOrigin) return;
    // ?lang= rides on the printed QR (round 41): a scanned sheet opens the
    // venue in the language the organizer printed it in — transiently.
    const url = `${scanOrigin}/#/share/${data.event.eventCode}?lang=${lang}`;
    let cancelled = false;
    QRCode.toDataURL(url, {
      width: 240,
      margin: 1,
      color: { dark: "#18181b", light: "#ffffff" },
      errorCorrectionLevel: "M",
    })
      .then((d) => !cancelled && setQrDataUrl(d))
      .catch(() => !cancelled && setQrDataUrl(null));
    return () => {
      cancelled = true;
    };
  }, [scanOrigin, data.event.eventCode, lang]);

  // Date computed once per dialog open (provenance, not a live clock).
  const generatedAt = useMemo(
    () =>
      new Intl.DateTimeFormat(lang === "es" ? "es-AR" : "en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date()),
    [lang]
  );

  const sheetNode = (
    <>
      {sheets.map(({ key, rows: sheetRows }, i) => (
        <div key={key || "global"} className={cn(i > 0 && "print:break-before-page", i > 0 && "mt-4 print:mt-0")}>
          <VenueStandingsSheet
            data={data}
            rows={sheetRows}
            poolLabel={pools ? key || t("groups.ungrouped") : undefined}
            movement={movementFor(key)}
            generatedAt={generatedAt}
            qrDataUrl={qrDataUrl}
            scanUrl={scanOrigin ? `${scanOrigin}/#/share/${data.event.eventCode}?lang=${lang}` : ""}
          />
        </div>
      ))}
    </>
  );

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        {/* Print action PINNED: the sheet preview scrolls, Cancel/Print stay on the frame. */}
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
              {t("printVenue.desc")}{" "}
              <span className="font-medium text-foreground">
                {pools
                  ? t("printStandings.poolsCount", { count: pools.length, rows: rowsCount })
                  : t("printStandings.rowsCount", { count: rowsCount })}
              </span>
            </DialogDescription>
          </DialogHeader>

          {/* Paper preview (screen only) — the sheet, exactly as it prints */}
          <div className="py-1">{sheetNode}</div>
        </DialogContent>
      </Dialog>

      {/* Print output — body-level portal, the only thing on the paper. */}
      {createPortal(sheetNode, getPrintHost())}
    </>
  );
}

/** A single paper sheet — always light colors (it imitates paper on screen).
 *  poolLabel (R73): on a pooled night the sheet carries its pool's name in an
 *  amber strip — same language as the organizer's per-pool sheets. */
function VenueStandingsSheet({
  data,
  rows,
  poolLabel,
  movement,
  generatedAt,
  qrDataUrl,
  scanUrl,
}: {
  data: ShareViewResponse;
  rows: NonNullable<ShareViewResponse["standings"]>;
  poolLabel?: string;
  /** R78 print parity — rank movement matching THIS sheet's board. */
  movement: MovementPayload | null;
  generatedAt: string;
  qrDataUrl: string | null;
  scanUrl: string;
}) {
  const { t } = useI18n();
  const subtitle =
    data.lastRoundNumber > 0
      ? t("printStandings.afterRound", { n: data.lastRoundNumber, total: data.event.totalRounds })
      : t("printStandings.noRoundsYet");

  const rules = data.scoringRules;
  // All configured tiebreakers in order (any of the six) + the tied-placement
  // policy — the paper is the provenance record, same as the organizer sheet.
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
          <p className="truncate text-base font-bold leading-tight">{data.event.name}</p>
          <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-zinc-600">
            <Trophy className="size-3.5 shrink-0" aria-hidden />
            {t("printStandings.sheetTitle")}
            <span aria-hidden>·</span>
            <span className="truncate">{data.event.gameName}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            {subtitle} · {t("print.generatedAt", { date: generatedAt })}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1 rounded border border-zinc-300 px-1.5 py-0.5 text-[9px] font-semibold tracking-widest text-zinc-500">
          <Bookmark className="size-3" aria-hidden />
          {data.event.eventCode}
        </div>
      </div>

      {/* R73: pool strip — only on per-pool sheets. Amber reads as "this is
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
          R78: the Δ column appears only when a live movement comparison
          exists for THIS board — single-round events never show an empty
          column (same rule as the organizer sheet, round 39). */}
      <table className="mt-3 w-full border-collapse text-sm">
        <thead>
          <tr className="border-b-2 border-zinc-800 print:border-zinc-400 bg-zinc-100 text-[10px] font-bold uppercase tracking-wider text-zinc-600">
            <th className="w-10 px-2 py-1.5 text-left">#</th>
            {movement && (
              <th
                className="w-10 px-1 py-1.5 text-center"
                aria-label={t("printStandings.movementColAria")}
                title={t("printStandings.movementColAria")}
              >
                Δ
              </th>
            )}
            <th className="px-2 py-1.5 text-left">{t("standings.colPlayer")}</th>
            <th className="w-12 px-1 py-1.5 text-center">{t("standings.colRds")}</th>
            <th className="w-12 px-1 py-1.5 text-center">{t("standings.colWins")}</th>
            <th className="w-12 px-1 py-1.5 text-center">{t("standings.colGamePts")}</th>
            <th className="w-14 px-2 py-1.5 text-right">{t("standings.colPoints")}</th>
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
              <td className="px-2 py-1.5 font-bold tabular-nums">{row.tied ? `T-${row.rank}` : row.rank}</td>
              {movement && (
                <td className="px-1 py-1.5 text-center text-[11px]">
                  {(() => {
                    const m: Movement | undefined = movement.map[row.playerId];
                    return m ? <VenueSheetMovementBadge m={m} snapshotRound={movement.snapshotRound} latestRound={movement.latestRound} /> : null;
                  })()}
                </td>
              )}
              <td className="px-2 py-1.5 font-medium">{row.name}</td>
              <td className="px-1 py-1.5 text-center tabular-nums text-zinc-600">{row.roundsPlayed}</td>
              <td className="px-1 py-1.5 text-center tabular-nums text-zinc-600">{row.wins}</td>
              <td className="px-1 py-1.5 text-center tabular-nums text-zinc-600">{row.gamePoints}</td>
              <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{row.points}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Sheet footer: scan-to-view QR + scoring provenance + honest scope note */}
      <div className="mt-3 space-y-1 border-t border-dashed border-zinc-400 pt-2 text-[10px] leading-relaxed text-zinc-500">
        {qrDataUrl && scanUrl ? (
          <div className="mb-1.5 flex items-center gap-2.5 border-b border-dashed border-zinc-200 pb-2">
            <img
              src={qrDataUrl}
              alt={t("printVenue.qrAlt")}
              width={80}
              height={80}
              className="size-20 shrink-0 border border-zinc-300 bg-white"
            />
            <div className="min-w-0">
              <p className="text-xs font-bold text-zinc-700">{t("printVenue.scanTitle")}</p>
              <p className="mt-0.5 break-all font-mono text-[9px] text-zinc-500">{scanUrl}</p>
              <p className="mt-0.5 font-mono text-[10px] font-bold tracking-[0.2em] text-zinc-600">
                {t("printVenue.scanCode", { code: data.event.eventCode })}
              </p>
            </div>
          </div>
        ) : null}
        <p className="font-semibold text-zinc-600">{scoringLine}</p>
        {movement && (
          <p className="font-semibold text-zinc-600">
            {t("printStandings.movementLegend", { round: movement.snapshotRound })}
          </p>
        )}
        <p>{policyLine}</p>
        <p>{t("printStandings.confirmedOnly")}</p>
        <p className="flex items-center gap-1">
          <MonitorSpeaker className="size-3 shrink-0" aria-hidden />
          {t("printVenue.mirrorNote")}
        </p>
      </div>
    </div>
  );
}

/** Paper Δ cell (R78): same monochrome-safe language as the organizer sheet —
 *  bold ▲/▼ for movers, amber NEW for debuts, a faint dot for held rank.
 *  Screen-preview-only titles/sr-only reuse the standings movement strings,
 *  so the preview is as accessible as the live table. */
function VenueSheetMovementBadge({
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
      <span aria-hidden>
        {up ? "▲" : "▼"}
        {Math.abs(m.delta)}
      </span>
      <span className="sr-only">
        {up
          ? t("standings.movementUpAria", { name: "", n: m.delta, rank: m.prevRank ?? 0, round: snapshotRound })
          : t("standings.movementDownAria", { name: "", n: Math.abs(m.delta), rank: m.prevRank ?? 0, round: snapshotRound })}
      </span>
    </span>
  );
}
