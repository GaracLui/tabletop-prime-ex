"use client";

// Venue standings print (round 12): the public screen gets the same print
// pipeline as the organizer's sheet. Prints through the shared body-level
// portal (.print-root in print-host.ts, framed by print-shell's PrintDialog
// since UI-003): @media print in globals.css hides every direct child of
// <body> except the portal. The sheet always renders light (paper look) in
// both themes.
//
// R73 pools: the venue screen promises each pool its own podium — the poster
// must keep that promise on paper. A pooled night prints ONE SHEET PER POOL
// (amber strip, page-break between pools) so Group A's list lands at Group
// A's corner; ungrouped events keep the classic single board, byte-for-byte.

import { MonitorSpeaker, Trophy, Users } from "lucide-react";

import {
  EventCodeChip,
  PaperMovementBadge,
  PaperSheet,
  PrintDialog,
  stackedSheetClass,
  useGeneratedAt,
  useScoringProvenance,
} from "@/components/tournament/print-shell";
import { useQrDataUrl } from "@/components/tournament/print-qr";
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
  // ?lang= rides on the printed QR (round 41): a scanned sheet opens the
  // venue in the language the organizer printed it in — transiently.
  // Generation runs through the shared useQrDataUrl hook (print-qr, UI-003)
  // — same cancellable algorithm this file used to inline.
  const scanOrigin =
    typeof window !== "undefined" ? data.event.publicBaseUrl || window.location.origin : "";
  const scanUrl = scanOrigin
    ? `${scanOrigin}/#/share/${data.event.eventCode}?lang=${lang}`
    : "";
  const qrDataUrl = useQrDataUrl(scanUrl, 240);

  // Date computed once per dialog open (provenance, not a live clock).
  const generatedAt = useGeneratedAt();

  const sheetNode = (
    <>
      {sheets.map(({ key, rows: sheetRows }, i) => (
        <div key={key || "global"} className={stackedSheetClass(i)}>
          <VenueStandingsSheet
            data={data}
            rows={sheetRows}
            poolLabel={pools ? key || t("groups.ungrouped") : undefined}
            movement={movementFor(key)}
            generatedAt={generatedAt}
            qrDataUrl={qrDataUrl}
            scanUrl={scanUrl}
          />
        </div>
      ))}
    </>
  );

  return (
    <PrintDialog
      title={t("printStandings.title")}
      description={
        <>
          {t("printVenue.desc")}{" "}
          <span className="font-medium text-foreground">
            {pools
              ? t("printStandings.poolsCount", { count: pools.length, rows: rowsCount })
              : t("printStandings.rowsCount", { count: rowsCount })}
          </span>
        </>
      }
      paper={sheetNode}
      maxWidth="2xl"
      printDisabled={rowsCount === 0}
      onClose={onClose}
    >
      {/* Paper preview (screen only) — the sheet, exactly as it prints */}
      <div className="py-1">{sheetNode}</div>
    </PrintDialog>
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
  // Scoring provenance lines — shared with the organizer's sheet
  // (print-shell, UI-003): tiebreakers in order, BYE award, tied-placement
  // policy. The paper is the provenance record, same as the organizer sheet.
  const { scoringLine, policyLine } = useScoringProvenance(rules);

  return (
    <PaperSheet kind="sheet" ariaLabel={t("printStandings.sheetAria")}>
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
        <EventCodeChip code={data.event.eventCode} />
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
            <th className="w-12 px-1 py-1.5 text-center">{t("standings.colRds")}</th>
            <th className="w-12 px-1 py-1.5 text-center">{t("standings.colWins")}</th>
            <th className="w-12 px-1 py-1.5 text-center">{t("standings.colGamePts")}</th>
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
              <td className="px-2 py-1.5 font-bold tabular-nums">{row.tied ? `T-${row.rank}` : row.rank}</td>
              {movement && (
                <td className="px-1 py-1.5 text-center text-[11px]">
                  {(() => {
                    const m: Movement | undefined = movement.map[row.playerId];
                    return m ? <PaperMovementBadge m={m} snapshotRound={movement.snapshotRound} latestRound={movement.latestRound} /> : null;
                  })()}
                </td>
              )}
              <td className="px-2 py-1.5 font-medium">{row.name}</td>
              <td className="px-1 py-1.5 text-center tabular-nums text-zinc-600">{row.roundsPlayed}</td>
              <td className="px-1 py-1.5 text-center tabular-nums text-zinc-600">{row.wins}</td>
              <td className="px-1 py-1.5 text-center tabular-nums text-zinc-600">{row.gamePoints}</td>
              <td className="px-2 py-1.5 text-end font-semibold tabular-nums">{row.points}</td>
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
    </PaperSheet>
  );
}

/** Paper Δ cell (R78): moved into the shared print shell
 *  (PaperMovementBadge, UI-003) — one copy for both standings papers. */

