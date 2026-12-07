"use client";

// Printable table slips (round 10 roadmap item): one slip per table of a
// round, handed to players so placements can be written down on paper and
// typed into Score Entry. The dialog shows a paper-styled preview; printing
// works through a body-level portal (.print-root): @media print in
// globals.css hides EVERY direct child of <body> except the portal, so the
// paper output is exactly the slips — deterministic display-based isolation
// (the visibility-based pattern proved unreliable in headless print).
// Slips always render light (paper), never theme colors.

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bookmark,
  Check,
  Gamepad2,
  Hash,
  Printer,
} from "lucide-react";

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
import {
  QrLangPicker,
  loadQrLangPref,
  persistQrLangPref,
  useQrDataUrl,
  type QrLang,
} from "@/components/tournament/print-qr";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail, ApiRound } from "@/lib/tournament/client";
import type { ApiPairing } from "@/lib/tournament/serialize";
import { cn } from "@/lib/utils";

/** Paper layout for the slips: two per page (paper saver) or one per page
 * (bigger writing boxes). Remembered on this device — kiosk organizers stop
 * re-choosing it every round. Device-local by design, like My presets. */
type PaperLayout = "two" | "one";
const LAYOUT_KEY = "ttprime:print-layout";

/** QR language for the slips (round 46): which language a scanned slip opens
 *  the venue in — same four options as the posters' round-45 picker, its own
 *  device-local key (different paper, independent choice). */
const SLIP_QR_LANG_KEY = "ttprime:slip-qr-lang";

function loadLayout(): PaperLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    return raw === "one" ? "one" : "two";
  } catch {
    return "two";
  }
}

function persistLayout(layout: PaperLayout) {
  try {
    localStorage.setItem(LAYOUT_KEY, layout);
  } catch {
    // Private mode / storage full — the choice just won't persist.
  }
}

/** Scan target for a table slip's QR — the venue screen deep-linked to THIS
 * slip's table (?t=N), so whoever scans lands on a screen that already knows
 * which table they're sitting at. publicBaseUrl wins over window.location:
 * the manager device's address is often a LAN IP phones can't reach (the
 * dead-poster failure mode the share dialog's public-address editor fixes).
 * Shared with the event-level table posters (round 38) — same loop, same
 * deep link, different paper. tableNumber=null (round 45) builds the venue
 * link WITHOUT a table target — the BYE slip's QR (a sitting-out player has
 * no table to highlight; they land on the full live screen instead).
 * lang (round 41): the organizer's CURRENT UI language rides on the printed
 * QR, so a scanned slip/poster opens the venue speaking the club's language.
 * Transient on the venue side (never overrides a visitor's stored choice). */
export function slipScanUrl(event: ApiEventDetail, tableNumber: number | null, lang?: string): string {
  const origin =
    typeof window !== "undefined" ? event.publicBaseUrl || window.location.origin : "";
  if (!origin) return "";
  const params = new URLSearchParams();
  if (tableNumber !== null) params.set("t", String(tableNumber));
  if (lang) params.set("lang", lang);
  const qs = params.toString();
  return `${origin}/#/share/${event.eventCode}${qs ? `?${qs}` : ""}`;
}

export function PrintSlipsDialog({
  event,
  round,
  onClose,
}: {
  event: ApiEventDetail;
  round: ApiRound;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const slips = round.pairings.filter((p) => p.tableNumber !== 0);
  const byePairings = round.pairings.filter((p) => p.tableNumber === 0);
  const byeCount = byePairings.reduce((n, p) => n + p.playerIds.length, 0);
  // Effective BYE award policy for this round (per-round override wins over
  // the event default) — used for the BYE slip's provenance and as the award
  // fallback when a legacy BYE row carries no serialized placements.
  const effectiveByeMode = round.byeAwardModeOverride ?? event.scoringRules.byeAwardMode;
  const effectiveFixedBye = round.byePointsOverride ?? event.scoringRules.byePoints;
  // Paper layout choice, remembered across rounds on this device.
  const [layout, setLayout] = useState<PaperLayout>(loadLayout);
  useEffect(() => persistLayout(layout), [layout]);
  // QR language choice (round 46): remembered across rounds like the layout.
  const [qrLang, setQrLang] = useState<QrLang>(() => loadQrLangPref(SLIP_QR_LANG_KEY));
  useEffect(() => persistQrLangPref(SLIP_QR_LANG_KEY, qrLang), [qrLang]);
  // Date is computed once per dialog open (provenance, not a live clock).
  const generatedAt = useMemo(
    () =>
      new Intl.DateTimeFormat(lang === "es" ? "es-AR" : "en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date()),
    [lang]
  );

  const slipsNode = slips.map((pairing) => (
    <TableSlip
      key={pairing.id}
      event={event}
      round={round}
      pairing={pairing}
      qrLang={qrLang}
      generatedAt={generatedAt}
      byeNote={
        // Per-round BYE provenance: when this round overrides the event's
        // award (average mode, or fixed points), every slip of the round
        // carries it so the paper trail matches what the BYE seat earned.
        byeCount > 0 && round.byeAwardModeOverride === "average"
          ? t("print.slipByeAvg")
          : byeCount > 0 && round.byePointsOverride !== null
            ? t("print.slipBye", { n: round.byePointsOverride })
            : null
      }
    />
  ));

  // BYE seats print their own slip (round 29): the organizer hands paper to
  // every seat, and a BYE seat's paper is the honest record of WHO sits out
  // and WHAT award they earn — the serialized total is the derived value
  // (fixed consolation or the live per-player average).
  const byeSlipNode =
    byeCount > 0 ? (
      <ByeSlip
        key="bye"
        event={event}
        round={round}
        qrLang={qrLang}
        holders={byePairings.flatMap((p) =>
          p.playerIds.map((pid) => ({
            name: event.players.find((pl) => pl.id === pid)?.name ?? "—",
            award:
              p.score?.placements.find((pl) => pl.playerId === pid)?.total ??
              (effectiveByeMode === "fixed" ? effectiveFixedBye : null),
          }))
        )}
        averageMode={effectiveByeMode === "average"}
        generatedAt={generatedAt}
      />
    ) : null;
  const sheetNodes = [...slipsNode, byeSlipNode];

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        {/* Print action PINNED: slip count + preview scroll, Cancel/Print stay on the frame. */}
        <DialogContent
          className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-3xl print:hidden"
          pinnedFooter={
            <DialogFooter className="gap-2">
              <Button variant="outline" className="min-h-11" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button className="min-h-11 gap-2" onClick={() => window.print()}>
                <Printer className="size-4" aria-hidden />
                {t("print.printButton")}
              </Button>
            </DialogFooter>
          }
        >
          <DialogHeader>
            <DialogTitle>{t("print.title")}</DialogTitle>
            <DialogDescription>
              {t("print.desc")}{" "}
              <span className="font-medium text-foreground">
                {t("print.tablesCount", { count: slips.length + (byeCount > 0 ? 1 : 0) })}
              </span>
              {byeCount > 0 && (
                <span className="block text-amber-700 dark:text-amber-400">
                  {t("print.byeNote", { count: byeCount })}
                  {round.byeAwardModeOverride === "average" &&
                    " " + t("print.byeAvgOverrideNote")}
                  {round.byeAwardModeOverride !== "average" &&
                    round.byePointsOverride !== null &&
                    " " + t("print.byeOverrideNote", { n: round.byePointsOverride })}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          {/* Paper preview (screen only) — always two-up for compactness;
              the layout choice below affects the printed page only. */}
          <div className="grid gap-4 py-1 sm:grid-cols-2">{sheetNodes}</div>

          {/* Paper layout picker — radios, 44px targets, honest hints */}
          <div
            role="radiogroup"
            aria-label={t("print.layoutLabel")}
            className="grid grid-cols-2 gap-2"
          >
            {([
              { value: "two", label: t("print.layoutTwo"), hint: t("print.layoutTwoHint") },
              { value: "one", label: t("print.layoutOne"), hint: t("print.layoutOneHint") },
            ] as const).map((opt) => {
              const selected = layout === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setLayout(opt.value)}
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

          {/* QR language picker (round 46) — the posters' round-45 choice,
              now for the per-round slips: which language a scanned slip's QR
              opens the venue in. Shared kit with the posters dialog. */}
          <QrLangPicker ns="print" value={qrLang} onChange={setQrLang} />
        </DialogContent>
      </Dialog>

      {/* Print output — body-level portal, the only thing on the paper.
          The wrapper div carries the layout class; globals.css turns it into
          a two-column grid on paper (1-up just stacks, the default). */}
      {createPortal(
        <div className={layout === "two" ? "print-grid-2" : undefined}>{sheetNodes}</div>,
        getPrintHost()
      )}
    </>
  );
}

/** A single paper slip — always light colors (it imitates paper on screen too). */
function TableSlip({
  event,
  round,
  pairing,
  qrLang,
  generatedAt,
  byeNote,
}: {
  event: ApiEventDetail;
  round: ApiRound;
  pairing: ApiPairing;
  qrLang: QrLang;
  generatedAt: string;
  byeNote: string | null;
}) {
  const { t, lang } = useI18n();
  const isBonus = round.isBonus;
  const exhibition = isBonus && !round.countsTowardStandings;
  const roundTitle = isBonus
    ? t("print.bonusLabel", { label: round.label ?? t("rounds.bonus") })
    : t("print.roundLabel", { n: round.number });
  // R72 pool chip (paper): when every seat at this table shares a pool, the
  // slip names it — a stack of slips sorts into per-pool piles at a glance.
  // Mixed seats (manual swaps) print no chip, same honest rule as the app.
  const seatGroups = pairing.playerIds.map(
    (pid) => event.players.find((p) => p.id === pid)?.group ?? null
  );
  const pool =
    seatGroups.length > 0 && seatGroups.every((g) => g === seatGroups[0]) ? seatGroups[0] : null;

  // Per-table scan-to-view QR (round 31; language choice since round 46):
  // closes the loop from paper back to the live screen. "ui" keeps the
  // round-41 behavior (the organizer's current UI language rides along);
  // pinned "en"/"es" force one language; "both" renders TWO QRs side by
  // side (one per language — the QR image differs because the URL does).
  // Generation lives in the shared useQrDataUrl hook (print-qr.tsx); hooks
  // run unconditionally, the enabled flag keeps inactive modes from wasting
  // work. The manual code chip is the fallback while generating or on
  // failure — a smudged print must not kill the loop.
  const singleUrl =
    qrLang === "both"
      ? ""
      : slipScanUrl(event, pairing.tableNumber, qrLang === "ui" ? lang : qrLang);
  const esUrl = qrLang === "both" ? slipScanUrl(event, pairing.tableNumber, "es") : "";
  const enUrl = qrLang === "both" ? slipScanUrl(event, pairing.tableNumber, "en") : "";
  const qrSingle = useQrDataUrl(singleUrl, 128);
  const qrEs = useQrDataUrl(esUrl, 256);
  const qrEn = useQrDataUrl(enUrl, 256);
  const bothReady = qrLang === "both" && qrEs !== null && qrEn !== null;

  return (
    <div
      className="print-slip rounded-xl border-2 border-zinc-800 bg-white p-4 text-zinc-900 shadow-sm print:rounded-none print:border-zinc-400 print:shadow-none"
      aria-label={t("print.slipTable", { n: pairing.tableNumber })}
    >
      {/* Slip header: event identity + table number */}
      <div className="flex items-start justify-between gap-3 border-b-2 border-zinc-800 pb-2.5 print:border-zinc-400">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-bold uppercase tracking-widest text-zinc-500">
            {event.name}
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold">
            <Gamepad2 className="size-3.5 shrink-0 text-zinc-500" aria-hidden />
            <span className="truncate">{t("print.slipGame", { game: event.gameName })}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 rounded-md bg-zinc-900 px-2.5 py-1.5 text-white">
          <Hash className="size-3.5" aria-hidden />
          <span className="text-sm font-bold tabular-nums">
            {t("print.slipTable", { n: pairing.tableNumber })}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-2.5">
        <p className="text-sm font-bold">{roundTitle}</p>
        {pool && (
          <p className="rounded border border-zinc-800 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-zinc-800">
            {pool}
          </p>
        )}
        {exhibition && (
          <p className="rounded border border-zinc-400 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-600">
            {t("print.exhibitionNote")}
          </p>
        )}
      </div>

      {/* Player rows: pre-printed names + blank placement / points boxes */}
      <div className="mt-2 overflow-hidden rounded-lg border border-zinc-300">
        <div className="grid grid-cols-[1fr_4.5rem_3.25rem] border-b border-zinc-300 bg-zinc-100 text-[10px] font-bold uppercase tracking-wider text-zinc-600">
          <span className="px-2.5 py-1.5">{t("print.slipPlayers")}</span>
          <span className="border-l border-zinc-300 px-1 py-1.5 text-center">{t("print.slipPlacement")}</span>
          <span className="border-l border-zinc-300 px-1 py-1.5 text-center">{t("print.slipPoints")}</span>
        </div>
        {pairing.playerIds.map((pid, idx) => {
          const player = event.players.find((p) => p.id === pid);
          return (
            <div
              key={pid}
              className={`grid grid-cols-[1fr_4.5rem_3.25rem] items-stretch ${
                idx < pairing.playerIds.length - 1 ? "border-b border-zinc-200" : ""
              }`}
            >
              <span className="px-2.5 py-2 text-sm font-medium">{player?.name ?? "—"}</span>
              <span className="border-l border-zinc-200 px-1 py-2 text-center text-sm font-semibold text-zinc-400" aria-hidden>
                ＿
              </span>
              <span className="border-l border-zinc-200 px-1 py-2 text-center text-sm font-semibold text-zinc-400" aria-hidden>
                ＿
              </span>
            </div>
          );
        })}
      </div>

      {/* Slip footer: judge line + scan-to-view QR (code stays as the manual
          backup under the QR — a smudged print must not kill the loop).
          "both" mode pairs the two codes over ONE shared hint + code. */}
      <div className="mt-3 flex items-end justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
            {t("print.slipJudge")}
          </p>
          <div className="mt-4 border-b border-dashed border-zinc-500" aria-hidden />
        </div>
        {bothReady ? (
          <div className="flex shrink-0 flex-col items-center gap-0.5">
            <div className="flex gap-2">
              {([
                [qrEs, "es", "Español"],
                [qrEn, "en", "English"],
              ] as const).map(([dataUrl, , label]) => (
                <div key={label} className="flex flex-col items-center gap-0.5">
                  <img
                    src={dataUrl}
                    alt={`${t("print.slipQrAlt", { n: pairing.tableNumber })} — ${label}`}
                    width={48}
                    height={48}
                    className="size-12 border border-zinc-300 bg-white"
                  />
                  <p className="text-[7px] font-bold leading-none text-zinc-700">{label}</p>
                </div>
              ))}
            </div>
            <p className="max-w-28 text-center text-[7px] font-semibold uppercase leading-tight tracking-wide text-zinc-500">
              {t("print.slipQrHint")}
            </p>
            <p className="font-mono text-[8px] font-bold tracking-[0.2em] text-zinc-600">
              {event.eventCode}
            </p>
          </div>
        ) : qrSingle && singleUrl ? (
          <div className="flex shrink-0 flex-col items-center gap-0.5">
            <img
              src={qrSingle}
              alt={t("print.slipQrAlt", { n: pairing.tableNumber })}
              width={56}
              height={56}
              className="size-14 border border-zinc-300 bg-white"
            />
            <p className="max-w-[7rem] text-center text-[7px] font-semibold uppercase leading-tight tracking-wide text-zinc-500">
              {t("print.slipQrHint")}
            </p>
            <p className="font-mono text-[8px] font-bold tracking-[0.2em] text-zinc-600">
              {event.eventCode}
            </p>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1 rounded border border-zinc-300 px-1.5 py-0.5 text-[9px] font-semibold tracking-widest text-zinc-500">
            <Bookmark className="size-3" aria-hidden />
            {event.eventCode}
          </div>
        )}
      </div>
      <p className="mt-1.5 text-[9px] leading-tight text-zinc-400">
        <span className="min-w-0">{t("print.slipFootnote")}</span>
        {byeNote && <span className="whitespace-nowrap"> · {byeNote}</span>}
        <span className="whitespace-nowrap"> · {t("print.generatedAt", { date: generatedAt })}</span>
      </p>
    </div>
  );
}

/** The BYE seat's own paper slip (round 29): who sits out, what award they
 *  earn, nothing to fill in. Dashed border distinguishes it from table slips
 *  at a glance on a stack of paper. Always light (paper), like TableSlip. */
function ByeSlip({
  event,
  round,
  qrLang,
  holders,
  averageMode,
  generatedAt,
}: {
  event: ApiEventDetail;
  round: ApiRound;
  qrLang: QrLang;
  holders: Array<{ name: string; award: number | null }>;
  averageMode: boolean;
  generatedAt: string;
}) {
  const { t, lang } = useI18n();
  const isBonus = round.isBonus;
  const roundTitle = isBonus
    ? t("print.bonusLabel", { label: round.label ?? t("rounds.bonus") })
    : t("print.roundLabel", { n: round.number });

  // Scan-to-view QR (round 45; language choice since round 46): a
  // sitting-out player has no table to be deep-linked to, so their QR
  // targets the FULL live screen (no ?t param) — standings, results ticker
  // and judge-call all one scan away while they wait. Same hook + fallback
  // pattern as TableSlip (manual code chip while generating / on failure);
  // "both" mode pairs the two language codes over one shared hint.
  const singleUrl =
    qrLang === "both" ? "" : slipScanUrl(event, null, qrLang === "ui" ? lang : qrLang);
  const esUrl = qrLang === "both" ? slipScanUrl(event, null, "es") : "";
  const enUrl = qrLang === "both" ? slipScanUrl(event, null, "en") : "";
  const qrSingle = useQrDataUrl(singleUrl, 128);
  const qrEs = useQrDataUrl(esUrl, 256);
  const qrEn = useQrDataUrl(enUrl, 256);
  const bothReady = qrLang === "both" && qrEs !== null && qrEn !== null;

  return (
    <div
      className="print-slip rounded-xl border-2 border-dashed border-zinc-800 bg-white p-4 text-zinc-900 shadow-sm print:rounded-none print:border-zinc-400 print:shadow-none"
      aria-label={t("print.slipByeTitle")}
    >
      {/* Slip header: event identity + BYE badge */}
      <div className="flex items-start justify-between gap-3 border-b-2 border-dashed border-zinc-800 pb-2.5 print:border-zinc-400">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-bold uppercase tracking-widest text-zinc-500">
            {event.name}
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold">
            <Gamepad2 className="size-3.5 shrink-0 text-zinc-500" aria-hidden />
            <span className="truncate">{t("print.slipGame", { game: event.gameName })}</span>
          </p>
        </div>
        <div className="shrink-0 rounded-md bg-zinc-900 px-2.5 py-1.5 text-white">
          <span className="text-sm font-bold tracking-wider">BYE</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-2.5">
        <p className="text-sm font-bold">{roundTitle}</p>
        <p className="rounded border border-zinc-400 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-600">
          {t("print.slipByeTitle")}
        </p>
      </div>

      {/* Holder rows: pre-printed name + automatic award — no boxes to write */}
      <div className="mt-2 overflow-hidden rounded-lg border border-zinc-300">
        {holders.map((h, idx) => (
          <div
            key={`${h.name}-${idx}`}
            className={`flex items-center justify-between gap-2 px-2.5 py-2 ${
              idx < holders.length - 1 ? "border-b border-zinc-200" : ""
            }`}
          >
            <span className="truncate text-sm font-medium">{h.name}</span>
            <span className="shrink-0 rounded bg-zinc-100 px-2 py-0.5 text-sm font-bold tabular-nums text-zinc-700">
              {h.award !== null ? `+${h.award} ${t("print.slipPtsUnit")}` : "—"}
            </span>
          </div>
        ))}
      </div>

      {/* Footer: provenance + scan QR (round 45) — no judge line, nothing to
          sign; the QR opens the full live screen (no table target). */}
      <div className="mt-3 flex items-end justify-between gap-4">
        <p className="min-w-0 flex-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
          {averageMode ? t("print.slipByeLiveNote") : t("print.slipByeFootnote")}
        </p>
        {bothReady ? (
          <div className="flex shrink-0 flex-col items-center gap-0.5">
            <div className="flex gap-2">
              {([
                [qrEs, "Español"],
                [qrEn, "English"],
              ] as const).map(([dataUrl, label]) => (
                <div key={label} className="flex flex-col items-center gap-0.5">
                  <img
                    src={dataUrl}
                    alt={`${t("print.slipByeQrAlt")} — ${label}`}
                    width={48}
                    height={48}
                    className="size-12 border border-zinc-300 bg-white"
                  />
                  <p className="text-[7px] font-bold leading-none text-zinc-700">{label}</p>
                </div>
              ))}
            </div>
            <p className="max-w-28 text-center text-[7px] font-semibold uppercase leading-tight tracking-wide text-zinc-500">
              {t("print.slipByeQrHint")}
            </p>
            <p className="font-mono text-[8px] font-bold tracking-[0.2em] text-zinc-600">
              {event.eventCode}
            </p>
          </div>
        ) : qrSingle && singleUrl ? (
          <div className="flex shrink-0 flex-col items-center gap-0.5">
            <img
              src={qrSingle}
              alt={t("print.slipByeQrAlt")}
              width={56}
              height={56}
              className="size-14 border border-zinc-300 bg-white"
            />
            <p className="max-w-[7rem] text-center text-[7px] font-semibold uppercase leading-tight tracking-wide text-zinc-500">
              {t("print.slipByeQrHint")}
            </p>
            <p className="font-mono text-[8px] font-bold tracking-[0.2em] text-zinc-600">
              {event.eventCode}
            </p>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1 rounded border border-zinc-300 px-1.5 py-0.5 text-[9px] font-semibold tracking-widest text-zinc-500">
            <Bookmark className="size-3" aria-hidden />
            {event.eventCode}
          </div>
        )}
      </div>
      <p className="mt-1.5 text-[9px] leading-tight text-zinc-400">
        <span className="whitespace-nowrap"> · {t("print.generatedAt", { date: generatedAt })}</span>
      </p>
    </div>
  );
}
