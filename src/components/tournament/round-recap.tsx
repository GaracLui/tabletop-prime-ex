"use client";

// Shareable round-recap card (round 34): renders the current standings as a
// 2× PNG the organizer can download or copy straight into the group chat.
// Canvas-drawn (no html2canvas dependency), scored-aggregate only — the card
// shows rank/name/points, never a points decomposition, so it stays correct
// for events whose totals aren't position+game+bonus.

import { useEffect, useRef, useState } from "react";
import { Camera, Copy, Download, Loader2 } from "lucide-react";
import QRCode from "qrcode";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail, StandingsResponse } from "@/lib/tournament/client";

// Logical card size; the canvas renders at 2× for crisp downloads.
const CARD_W = 1080;
const CARD_H = 760;
const SCALE = 2;

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const MEDALS = ["\u{1F947}", "\u{1F948}", "\u{1F949}"];

interface RecapRow {
  rank: number;
  tied: boolean;
  name: string;
  points: number;
  wins: number;
}

/** Shrink-to-fit truncation: drops trailing characters for an ellipsis until
 *  the line fits maxWidth (canvas has no CSS text-overflow). */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let end = text.length - 1;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}\u2026`).width > maxWidth) end--;
  return `${text.slice(0, end)}\u2026`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Draw the whole card at 2× into ctx (ctx is already scaled). `qrImg` must
 *  be fully decoded by the caller — the draw itself stays synchronous. */
function drawRecapCard(
  ctx: CanvasRenderingContext2D,
  opts: {
    eventName: string;
    gameName: string;
    afterRound: string | null;
    /** R73 pools: "GROUP A · 5 players" pill in the header — a per-pool card
     *  must say whose podium it is (mirrors the print sheet's amber strip). */
    poolChip: string | null;
    podium: RecapRow[];
    rows: RecapRow[];
    liveHint: string;
    dateLabel: string;
    qrImg: HTMLImageElement | null;
  }
) {
  ctx.save();
  ctx.scale(SCALE, SCALE);

  // Paper background + subtle top accent band.
  ctx.fillStyle = "#fafaf9";
  roundRect(ctx, 0, 0, CARD_W, CARD_H, 24);
  ctx.fill();
  ctx.fillStyle = "#f59e0b";
  ctx.fillRect(0, 0, CARD_W, 8);

  // Header: event + game identity, "After round N" pill on the right.
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#0c0a09";
  ctx.font = `800 42px ${FONT}`;
  ctx.fillText(fitText(ctx, opts.eventName, 620), 56, 92);
  ctx.fillStyle = "#78716c";
  ctx.font = `500 22px ${FONT}`;
  ctx.fillText(fitText(ctx, opts.gameName, 620), 56, 126);

  if (opts.afterRound) {
    ctx.font = `700 22px ${FONT}`;
    const label = opts.afterRound;
    const w = ctx.measureText(label).width + 40;
    ctx.fillStyle = "#fef3c7";
    roundRect(ctx, CARD_W - 56 - w, 52, w, 44, 22);
    ctx.fill();
    ctx.fillStyle = "#92400e";
    ctx.textAlign = "center";
    ctx.fillText(label, CARD_W - 56 - w / 2, 82);
    ctx.textAlign = "left";
  }

  // R73 pools: the group pill sits under the round pill (or in its place when
  // no round has been played yet) — amber, echoing the print sheet's strip.
  if (opts.poolChip) {
    const y = opts.afterRound ? 104 : 52;
    ctx.font = `700 20px ${FONT}`;
    const label = fitText(ctx, opts.poolChip, 264);
    const w = ctx.measureText(label).width + 36;
    ctx.fillStyle = "#fef3c7";
    roundRect(ctx, CARD_W - 56 - w, y, w, 40, 20);
    ctx.fill();
    ctx.fillStyle = "#b45309";
    ctx.textAlign = "center";
    ctx.fillText(label, CARD_W - 56 - w / 2, y + 27);
    ctx.textAlign = "left";
  }

  // Divider.
  ctx.strokeStyle = "#e7e5e4";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(56, 158);
  ctx.lineTo(CARD_W - 56, 158);
  ctx.stroke();

  // Podium: up to three boxes, rank 1 centered + emphasized.
  const podiumSlots = [
    { i: 0, cx: CARD_W / 2 - 250, accent: false },
    { i: 1, cx: CARD_W / 2, accent: true },
    { i: 2, cx: CARD_W / 2 + 250, accent: false },
  ];
  const BOX_W = 220;
  const BOX_H = 170;
  const BOX_Y = 196;
  for (const slot of podiumSlots) {
    const row = opts.podium[slot.i];
    if (!row) continue;
    ctx.fillStyle = row.rank === 1 ? "#fef3c7" : row.rank === 2 ? "#f4f4f5" : "#fff7ed";
    ctx.strokeStyle = row.rank === 1 ? "#f59e0b" : row.rank === 2 ? "#a1a1aa" : "#fdba74";
    ctx.lineWidth = row.rank === 1 ? 3 : 2;
    roundRect(ctx, slot.cx - BOX_W / 2, BOX_Y, BOX_W, BOX_H, 18);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.font = `500 40px ${FONT}`;
    ctx.fillText(MEDALS[row.rank - 1] ?? `${row.rank}`, slot.cx, BOX_Y + 48);
    ctx.fillStyle = "#0c0a09";
    ctx.font = `700 25px ${FONT}`;
    ctx.fillText(fitText(ctx, row.name, BOX_W - 28), slot.cx, BOX_Y + 88);
    ctx.fillStyle = row.rank === 1 ? "#b45309" : "#52525b";
    ctx.font = `800 32px ${FONT}`;
    ctx.fillText(`${row.points} pts`, slot.cx, BOX_Y + 132);
    ctx.font = `500 16px ${FONT}`;
    ctx.fillStyle = "#78716c";
    ctx.fillText(`${row.wins} W`, slot.cx, BOX_Y + 156);
    ctx.textAlign = "left";
  }

  // Rows 4–8: rank · name · dotted leader · points.
  const ROWS_Y = 424;
  const rowH = 42;
  ctx.textBaseline = "middle";
  opts.rows.forEach((row, idx) => {
    const y = ROWS_Y + idx * rowH;
    ctx.fillStyle = "#a8a29e";
    ctx.font = `700 18px ${FONT}`;
    ctx.fillText(`${row.tied ? `T-${row.rank}` : row.rank}`, 72, y);
    ctx.fillStyle = "#27272a";
    ctx.font = `600 21px ${FONT}`;
    ctx.fillText(fitText(ctx, row.name, 560), 116, y);
    ctx.strokeStyle = "#d6d3d1";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([2, 6]);
    const nameEnd = 116 + Math.min(ctx.measureText(fitText(ctx, row.name, 560)).width, 560);
    ctx.beginPath();
    ctx.moveTo(nameEnd + 14, y);
    ctx.lineTo(920, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#0c0a09";
    ctx.font = `700 21px ${FONT}`;
    ctx.textAlign = "right";
    ctx.fillText(`${row.points}`, 1014, y);
    ctx.textAlign = "left";
  });
  ctx.textBaseline = "alphabetic";

  // Footer: live-standings hint + QR, date, brand.
  ctx.strokeStyle = "#e7e5e4";
  ctx.beginPath();
  ctx.moveTo(56, CARD_H - 96);
  ctx.lineTo(CARD_W - 56, CARD_H - 96);
  ctx.stroke();

  if (opts.qrImg) {
    ctx.drawImage(opts.qrImg, CARD_W - 56 - 64, CARD_H - 84, 64, 64);
    ctx.font = `600 17px ${FONT}`;
    ctx.fillStyle = "#57534e";
    ctx.fillText(fitText(ctx, opts.liveHint, CARD_W - 240), 56, CARD_H - 56);
  } else {
    ctx.font = `600 17px ${FONT}`;
    ctx.fillStyle = "#57534e";
    ctx.fillText(fitText(ctx, opts.liveHint, CARD_W - 130), 56, CARD_H - 56);
  }
  ctx.font = `500 15px ${FONT}`;
  ctx.fillStyle = "#a8a29e";
  ctx.fillText(`${opts.dateLabel}  ·  TableTop Prime`, 56, CARD_H - 30);

  ctx.restore();
}

export function RoundRecapDialog({
  event,
  data,
  groupKey = null,
  onClose,
}: {
  event: ApiEventDetail;
  data: StandingsResponse;
  /** R73 pools: the standings tab's active pool pill. A label renders THAT
   *  pool's own podium + rows ("what you see is what you share"); null (the
   *  All tab / ungrouped events) keeps the classic global board. */
  groupKey?: string | null;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Card rows: aggregate standings only — no component breakdown anywhere.
  // Per-pool scope sources the pool's OWN ranked rows (Group A's 1st stays
  // Group A's 1st); the fallback guards a label that went stale mid-render.
  const scopeRows =
    groupKey !== null ? data.groupStandings?.[groupKey] ?? data.standings : data.standings;
  const ranked = scopeRows.filter((s) => s.roundsPlayed > 0);
  const podium = ranked.slice(0, 3);
  const rows = ranked.slice(3, 8);
  const lastRound = data.meta.roundsPlayed.length > 0 ? Math.max(...data.meta.roundsPlayed) : null;
  const poolChip =
    groupKey !== null
      ? t("recap.poolChip", { label: groupKey || t("groups.ungrouped"), count: scopeRows.length })
      : null;

  // Scan target mirrors the share dialog + venue poster: publicBaseUrl wins
  // over this device's origin (the LAN-IP fix organizers set per event).
  const shareUrl =
    typeof window !== "undefined"
      ? `${event.publicBaseUrl || window.location.origin}/#/share/${event.eventCode}`
      : "";

  useEffect(() => {
    if (!shareUrl) return;
    let cancelled = false;
    QRCode.toDataURL(shareUrl, {
      width: 128,
      margin: 1,
      color: { dark: "#18181b", light: "#ffffff" },
      errorCorrectionLevel: "M",
    })
      .then((d) => !cancelled && setQrDataUrl(d))
      .catch(() => !cancelled && setQrDataUrl(null));
    return () => {
      cancelled = true;
    };
  }, [shareUrl]);

  // Redraw whenever any input changes — including language (the round pill
  // and footer line are localized) and the async QR landing. The QR is
  // decoded BEFORE the draw so the whole card renders in one synchronous
  // pass inside the 2× transform (an onload-after-restore would draw it
  // unscaled). Effect body stays sync; the async work happens in the IIFE.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let qrImg: HTMLImageElement | null = null;
      if (qrDataUrl) {
        qrImg = new Image();
        qrImg.src = qrDataUrl;
        try {
          await qrImg.decode();
        } catch {
          qrImg = null;
        }
      }
      if (cancelled) return;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return;
      drawRecapCard(ctx, {
        eventName: event.name,
        gameName: event.gameName,
        afterRound: lastRound !== null ? t("recap.afterRound", { n: lastRound }) : null,
        poolChip,
        podium,
        rows,
        liveHint: t("recap.liveHint", { code: event.eventCode }),
        dateLabel: new Date().toLocaleDateString(lang === "es" ? "es-AR" : "en-US", {
          year: "numeric",
          month: "short",
          day: "numeric",
        }),
        qrImg,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [event, podium, rows, lastRound, poolChip, qrDataUrl, lang, t]);

  function toBlob(): Promise<Blob | null> {
    return new Promise((resolve) => {
      canvasRef.current?.toBlob((blob) => resolve(blob), "image/png");
    });
  }

  async function handleDownload() {
    if (exporting) return;
    setExporting(true);
    try {
      const blob = await toBlob();
      if (!blob) throw new Error("no blob");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${event.eventCode}-recap${groupKey !== null ? `-group-${groupKey || "open"}` : ""}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast.success(t("recap.downloadOk"));
    } catch {
      toast.error(t("recap.copyFailed"), { duration: 7000 });
    } finally {
      setExporting(false);
    }
  }

  async function handleCopy() {
    if (copying) return;
    setCopying(true);
    try {
      // navigator.clipboard (and ClipboardItem) can be entirely absent —
      // guard before touching it so the failure stays an honest toast.
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
        throw new Error("clipboard unavailable");
      }
      const blob = await toBlob();
      if (!blob) throw new Error("no blob");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      toast.success(t("recap.copyOk"));
    } catch {
      toast.error(t("recap.copyFailed"), { duration: 7000 });
    } finally {
      setCopying(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Camera className="size-4 text-primary" aria-hidden />
            {t("recap.title")}
          </DialogTitle>
          <DialogDescription>{t("recap.desc")}</DialogDescription>
        </DialogHeader>

        <canvas
          ref={canvasRef}
          width={CARD_W * SCALE}
          height={CARD_H * SCALE}
          aria-label={t("recap.cardAria")}
          className="w-full rounded-xl border bg-white"
        />

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" className="min-h-11 gap-2" onClick={() => void handleCopy()} disabled={copying}>
            {copying ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Copy className="size-4" aria-hidden />}
            {t("recap.copy")}
          </Button>
          <Button className="min-h-11 gap-2" onClick={() => void handleDownload()} disabled={exporting}>
            {exporting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}
            {t("recap.download")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
