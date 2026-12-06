"use client";

// Printable table posters (round 38): one big, all-event sheet per physical
// table — huge table number + a large scan-to-view QR (venue screen deep-
// linked to that table) — meant to be taped to the table and survive the
// whole event. Unlike the per-round slips (names + boxes to fill), a poster
// carries no round data: print once, reuse every round.
// Same print pipeline as the slips: body-level portal (.print-root) +
// display-based @media print isolation in globals.css, 2-up paper grid,
// always-light paper styling. publicBaseUrl wins over window.location (the
// dead-poster rule) via the shared slipScanUrl helper.

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Bookmark, Gamepad2, Hash, Printer } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getPrintHost } from "@/components/tournament/print-host";
import { slipScanUrl } from "@/components/tournament/print-sheets";
import {
  PrintQr,
  QrLangPicker,
  loadQrLangPref,
  persistQrLangPref,
  type QrLang,
} from "@/components/tournament/print-qr";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail } from "@/lib/tournament/client";

const MAX_TABLES = 60;

const QR_LANG_KEY = "ttprime:poster-qr-lang";

export function PrintPostersDialog({
  event,
  defaultTables,
  onClose,
}: {
  event: ApiEventDetail;
  /** Highest table number ever paired — the honest default poster count. */
  defaultTables: number;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const [countStr, setCountStr] = useState(String(Math.max(1, defaultTables)));
  // QR language choice (round 45, shared kit since round 46), remembered
  // across opens on this device.
  const [qrLang, setQrLang] = useState<QrLang>(() => loadQrLangPref(QR_LANG_KEY));
  useEffect(() => persistQrLangPref(QR_LANG_KEY, qrLang), [qrLang]);

  const count = Number(countStr);
  const countValid = Number.isInteger(count) && count >= 1 && count <= MAX_TABLES;

  // Date is computed once per dialog open (provenance, not a live clock).
  const generatedAt = useMemo(
    () =>
      new Intl.DateTimeFormat(lang === "es" ? "es-AR" : "en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date()),
    [lang]
  );

  const posters =
    countValid && count >= 1
      ? Array.from({ length: count }, (_, i) => (
          <TablePoster key={i + 1} event={event} tableNumber={i + 1} qrLang={qrLang} generatedAt={generatedAt} />
        ))
      : null;
  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        {/* Print action PINNED: poster options + preview scroll, Cancel/Print stay on the frame. */}
        <DialogContent
          className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-3xl print:hidden"
          pinnedFooter={
            <DialogFooter className="gap-2">
              <Button variant="outline" className="min-h-11" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button className="min-h-11 gap-2" disabled={!countValid} onClick={() => window.print()}>
                <Printer className="size-4" aria-hidden />
                {t("print.printButton")}
              </Button>
            </DialogFooter>
          }
        >
          <DialogHeader>
            <DialogTitle>{t("posters.title")}</DialogTitle>
            <DialogDescription>
              {t("posters.desc")}{" "}
              <span className="font-medium text-foreground">
                {t("posters.countHint", { max: MAX_TABLES })}
              </span>
            </DialogDescription>
          </DialogHeader>

          {/* Count picker — the poster set is event-level, so the organizer
              chooses how many physical tables to cover. Default = the highest
              table ever paired (pre-filled, still editable). */}
          <div className="space-y-1.5">
            <Label htmlFor="posters-count" className="text-sm font-medium">
              {t("posters.countLabel")}
            </Label>
            <Input
              id="posters-count"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_TABLES}
              value={countStr}
              onChange={(e) => setCountStr(e.target.value)}
              className="max-w-32"
              aria-label={t("posters.countLabel")}
            />
            {!countValid && (
              <p role="alert" className="text-xs font-medium text-amber-700 dark:text-amber-400">
                {t("posters.badCount", { max: MAX_TABLES })}
              </p>
            )}
          </div>

          {/* QR language picker (round 45; shared kit since round 46) —
              radio cards, 44px targets, honest hints. "My language"
              preserves the round-41 default so existing setups see no
              change. */}
          <QrLangPicker ns="posters" value={qrLang} onChange={setQrLang} />

          {/* Paper preview (screen only) — always two-up for compactness;
              paper prints through the 2-up grid below. */}
          <div className="grid gap-4 py-1 sm:grid-cols-2">{posters}</div>
        </DialogContent>
      </Dialog>

      {/* Print output — body-level portal, the only thing on the paper. */}
      {createPortal(<div className="print-grid-2">{posters}</div>, getPrintHost())}
    </>
  );
}

/** One paper poster — always light colors (it imitates paper on screen too).
 *  Everything is oversized on purpose: readable from across the room, and the
 *  QR big enough that a phone camera catches it from a seated position. */
function TablePoster({
  event,
  tableNumber,
  qrLang,
  generatedAt,
}: {
  event: ApiEventDetail;
  tableNumber: number;
  qrLang: QrLang;
  generatedAt: string;
}) {
  const { t, lang } = useI18n();

  // Scan target per mode (round 45): "ui" keeps the round-41 behavior (the
  // organizer's current UI language rides along); pinned "en"/"es" force one
  // language; "both" renders TWO QRs side by side instead — one poster per
  // table covers every visitor of a bilingual club.
  const scanUrl =
    qrLang === "es"
      ? slipScanUrl(event, tableNumber, "es")
      : qrLang === "en"
        ? slipScanUrl(event, tableNumber, "en")
        : slipScanUrl(event, tableNumber, lang);

  // Scan-to-view QR (same target as the slips' small QR — the venue screen
  // with that table highlighted + one-tap judge call). Generation lives in
  // the shared PrintQr leaf (print-qr.tsx, round 46): fixed-size placeholder
  // until the data URL lands, so the paper layout never jumps; the URL
  // carries the organizer's chosen language (round 45 picker / round 41
  // base) and the venue opens it transiently (no write on the visitor side).

  return (
    <div
      className="print-slip flex flex-col rounded-xl border-2 border-zinc-800 bg-white p-5 text-zinc-900 shadow-sm print:rounded-none print:border-zinc-400 print:shadow-none"
      aria-label={t("posters.posterAria", { n: tableNumber })}
    >
      {/* Header: event identity */}
      <div className="border-b-2 border-zinc-800 pb-2.5 print:border-zinc-400">
        <p className="truncate text-[11px] font-bold uppercase tracking-widest text-zinc-500">
          {event.name}
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold">
          <Gamepad2 className="size-3.5 shrink-0 text-zinc-500" aria-hidden />
          <span className="truncate">{event.gameName}</span>
        </p>
      </div>

      {/* Giant table number — the thing people actually read from afar.
          The number itself is language-neutral; the small caps label says
          what it is in the organizer's language. */}
      <div className="flex flex-col items-center justify-center gap-1 py-5">
        <p className="text-xs font-bold uppercase tracking-widest text-zinc-500">
          {t("posters.tableLabel")}
        </p>
        <div className="flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-lg bg-zinc-900 text-white">
            <Hash className="size-6" aria-hidden />
          </span>
          <span className="text-6xl font-bold leading-none tabular-nums tracking-tight">
            {tableNumber}
          </span>
        </div>
      </div>

      {/* Big QR + instruction. "both" shows one QR per language, each
          labeled in its own language (proper nouns — never translated). */}
      <div className="flex flex-1 flex-col items-center justify-center gap-2 pb-4">
        {qrLang === "both" ? (
          <div className="grid w-full max-w-80 grid-cols-2 gap-3">
            {([
              ["es", "Español"],
              ["en", "English"],
            ] as const).map(([code, label]) => (
              <div key={code} className="flex flex-col items-center gap-1.5">
                <PrintQr
                  url={slipScanUrl(event, tableNumber, code)}
                  width={256}
                  alt={`${t("posters.qrAlt", { n: tableNumber })} — ${label}`}
                  className="size-32 print:size-28"
                />
                <p className="text-sm font-bold leading-none">{label}</p>
              </div>
            ))}
          </div>
        ) : (
          <PrintQr
            url={scanUrl}
            width={320}
            alt={t("posters.qrAlt", { n: tableNumber })}
            className="size-44 print:size-40"
          />
        )}
        <p className="max-w-56 text-center text-sm font-bold leading-snug">{t("posters.scanHint")}</p>
      </div>

      {/* Footer: manual backup code + provenance */}
      <div className="flex items-end justify-between gap-3 border-t border-dashed border-zinc-400 pt-2.5 print:border-zinc-400">
        <div className="flex items-center gap-1.5 rounded border border-zinc-300 px-2 py-1">
          <Bookmark className="size-3.5 text-zinc-500" aria-hidden />
          <span className="font-mono text-sm font-bold tracking-[0.2em] text-zinc-700">
            {event.eventCode}
          </span>
        </div>
        <p className="text-right text-[9px] leading-tight text-zinc-400">
          {t("print.generatedAt", { date: generatedAt })}
        </p>
      </div>
    </div>
  );
}
