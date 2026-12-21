"use client";

// Shared print shell (UI-003): the single home for the layout primitives every
// paper surface repeated — the print-dialog frame (pinned Cancel/Print, hidden
// on paper), the body-level portal into .print-root, the generated-at stamp,
// the paper sheet roots, the paper event header, the event-code chip, the
// per-pool page-break stack, the paper movement badge, the scoring provenance
// lines, and the radio-card picker.
//
// Before this shell, five print components (bracket, posters, slips,
// standings, venue) each re-implemented the same dialog frame + portal + stamp
// scaffolding, and standings/venue duplicated the movement badge and the
// tiebreaker/scoring provenance block verbatim. Consolidating them means a
// styling-token or a11y change to printed output lands in ONE file
// (Modern Web Guidance: "reduce style repetition" — encapsulate repeated
// styling logic into reusable functions/components instead of copy-pasting it
// across surfaces).
//
// The @media print machinery itself stays in globals.css (.print-root
// isolation, .print-slip / .print-grid-2 / .print-sheet paper layout) — this
// shell only carries the React side of the contract:
//   <PrintDialog title description paper onClose>  → dialog frame + portal
//   <PaperSheet kind>                              → paper root element
// Print output is always light (paper colors), never theme colors — that rule
// is enforced by the primitives here, so callers can't drift off it.

import { useMemo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Bookmark, Check, Gamepad2, Printer } from "lucide-react";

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
import type { Movement } from "@/lib/tournament/movement";
import type { ScoringRules } from "@/lib/tournament/types";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* Provenance stamp                                                    */
/* ------------------------------------------------------------------ */

/** "Printed <date>" stamp shared by every sheet: computed once per dialog
 *  open (provenance, not a live clock) in the organizer's locale. */
export function useGeneratedAt(): string {
  const { lang } = useI18n();
  return useMemo(
    () =>
      new Intl.DateTimeFormat(lang === "es" ? "es-AR" : "en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date()),
    [lang]
  );
}

/* ------------------------------------------------------------------ */
/* Dialog frame + portal                                               */
/* ------------------------------------------------------------------ */

/** The print dialog every paper surface opens: pinned Cancel/Print footer
 *  (the print action stays reachable while options + preview scroll), the
 *  screen-only preview slot (`children`), and the paper output rendered
 *  through a body-level portal into .print-root — @media print in globals.css
 *  hides every other direct child of <body>, so the portal IS the paper.
 *  `maxWidth` mirrors the two preview widths in use: 3xl for multi-item
 *  papers (slips, posters, bracket), 2xl for standings sheets. */
export function PrintDialog({
  title,
  description,
  paper,
  maxWidth = "3xl",
  printDisabled = false,
  onClose,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** The printed output — rendered twice by design: inside the dialog as the
   *  on-screen preview and portaled to .print-root for the actual paper. */
  paper: ReactNode;
  maxWidth?: "2xl" | "3xl";
  printDisabled?: boolean;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        {/* Print action PINNED: options + preview scroll, Cancel/Print stay on the frame. */}
        <DialogContent
          className={cn(
            "max-h-[90vh] overflow-y-auto scroll-slim print:hidden",
            maxWidth === "2xl" ? "sm:max-w-2xl" : "sm:max-w-3xl"
          )}
          pinnedFooter={
            <DialogFooter className="gap-2">
              <Button variant="outline" className="min-h-11" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button className="min-h-11 gap-2" disabled={printDisabled} onClick={() => window.print()}>
                <Printer className="size-4" aria-hidden />
                {t("print.printButton")}
              </Button>
            </DialogFooter>
          }
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description != null && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          {children}
        </DialogContent>
      </Dialog>

      {/* Print output — body-level portal, the only thing on the paper. */}
      {createPortal(paper, getPrintHost())}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Paper roots                                                         */
/* ------------------------------------------------------------------ */

export type PaperSheetKind =
  /** Table slip: writing-box paper, two-up capable (.print-slip break rules). */
  | "slip"
  /** Event poster: oversized all-event sheet, reuses the slip break rules. */
  | "poster"
  /** Standings sheet: full-width on paper, padding yields to @page margins. */
  | "sheet"
  /** Plain paper (bracket): keeps its padding on paper, no break rules. */
  | "plain";

/** A sheet of paper. Always light colors — it imitates paper on screen too.
 *  `dashed` marks auxiliary paper (the BYE slip) so a stack sorts visually. */
export function PaperSheet({
  kind = "slip",
  dashed = false,
  ariaLabel,
  className,
  children,
}: {
  kind?: PaperSheetKind;
  dashed?: boolean;
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border-2 bg-white text-zinc-900 shadow-sm print:rounded-none print:border-zinc-400 print:shadow-none",
        dashed ? "border-dashed border-zinc-800" : "border-zinc-800",
        kind === "slip" && "print-slip p-4",
        kind === "poster" && "print-slip flex flex-col p-5",
        kind === "sheet" && "print-sheet p-5 print:p-0",
        kind === "plain" && "p-5",
        className
      )}
      aria-label={ariaLabel}
    >
      {children}
    </div>
  );
}

/** The paper's event header: event name (small caps) + game line, with an
 *  optional right-hand slot (table chip, BYE badge, …). `dashed` matches a
 *  dashed PaperSheet border (BYE slip). */
export function PaperEventHeader({
  event,
  gameLabel,
  right,
  dashed = false,
}: {
  event: { name: string };
  gameLabel: ReactNode;
  right?: ReactNode;
  dashed?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-3 border-b-2 pb-2.5 print:border-zinc-400",
        dashed ? "border-dashed border-zinc-800" : "border-zinc-800"
      )}
    >
      <div className="min-w-0">
        <p className="truncate text-[11px] font-bold uppercase tracking-widest text-zinc-500">
          {event.name}
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold">
          <Gamepad2 className="size-3.5 shrink-0 text-zinc-500" aria-hidden />
          <span className="truncate">{gameLabel}</span>
        </p>
      </div>
      {right ?? null}
    </div>
  );
}

/** The manual-fallback event-code chip (Bookmark + monospaced-ish code):
 *  printed beside QRs so a smudged print never kills the scan loop, and on
 *  standings headers as provenance. */
export function EventCodeChip({ code, className }: { code: string; className?: string }) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1 rounded border border-zinc-300 px-1.5 py-0.5 text-[9px] font-semibold tracking-widest text-zinc-500",
        className
      )}
    >
      <Bookmark className="size-3" aria-hidden />
      {code}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Paper helpers                                                       */
/* ------------------------------------------------------------------ */

/** Wrapper class for stacked per-pool sheets: page break between pools on
 *  paper (each list stays intact for its corner of the room), plain spacing
 *  on the screen preview. */
export function stackedSheetClass(i: number): string | undefined {
  return i > 0 ? "print:break-before-page mt-4 print:mt-0" : undefined;
}

/** The paper's Δ cell (round 39/R78): same glyphs as the on-screen badges,
 *  but print-safe — shape carries the meaning even on a grey-scale printer.
 *  Screen-preview-only titles/sr-only reuse the standings movement strings so
 *  the preview is as accessible as the live table. Shared by the organizer's
 *  standings sheet and the venue sheet. */
export function PaperMovementBadge({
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

/** Scoring provenance lines shared by both standings papers: the configured
 *  tiebreakers in order (any of the six), the BYE award label, the point
 *  formula (only when a component doesn't count), and the tied-placement
 *  policy — the paper is the provenance record. */
export function useScoringProvenance(rules: ScoringRules): {
  scoringLine: string;
  formulaLine: string | null;
  policyLine: string;
} {
  const { t } = useI18n();
  const tiebreakers = rules.tiebreakers.filter((tb, idx, arr) => arr.indexOf(tb) === idx);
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
  return { scoringLine, formulaLine, policyLine };
}

/* ------------------------------------------------------------------ */
/* Radio-card picker                                                   */
/* ------------------------------------------------------------------ */

/** The two-column radio-card group used by every print option picker (paper
 *  layout, standings scope, QR language): 44px targets, honest hints, ring
 *  + check on the selected card. Generic over the option value so each picker
 *  keeps its own literal union. */
export function RadioCardGroup<T extends string>({
  ariaLabel,
  value,
  onChange,
  options,
  className,
}: {
  ariaLabel: string;
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string; hint: string }>;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cn("grid grid-cols-2 gap-2", className)}>
      {options.map((opt) => {
        const selected = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(opt.value)}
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
  );
}
