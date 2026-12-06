"use client";

// Printable bracket sheet (R82 roadmap item, pairs with the R80 top-cut
// format): the single-elimination playoff on one page — post it by the
// bracket area so everyone can see who plays whom, at which table, and who
// advanced. One column per elim round; match cards carry the persisted seed
// chips ("(1) vs (8)" survives later standings movement), LOCKED results are
// bolded winners with their table points, BYE seats print their own dashed
// card ("advances without playing").
//
// Honest-by-construction wiring: the sheet never draws cross-column arrows —
// with per-pool cuts (R80) an event can hold several independent brackets,
// and a wrong connector is worse than none. The legend states the actual
// rule instead: winners and BYE holders advance in bracket order, original
// seed numbers carry over. Pool-tagged rosters get one section per pool
// (same per-pool print philosophy as the R72/R73 sheets); mixed seats fall
// to the open-pool section, exactly like the app's own grouping rule.
//
// Paper follows the house print pattern: body-level portal into .print-root
// (@media print in globals.css hides everything but the portal), always
// light colors — the preview imitates the paper it will become.

import { useMemo } from "react";
import { createPortal } from "react-dom";
import { Check, Printer } from "lucide-react";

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
import type { ApiEventDetail, ApiRound } from "@/lib/tournament/client";
import type { ApiPairing } from "@/lib/tournament/serialize";
import { cn } from "@/lib/utils";

type BracketMatch = { pairing: ApiPairing; isBye: boolean };
type BracketRoundColumn = { round: ApiRound; matches: BracketMatch[] };
type BracketSection = { key: string; rounds: BracketRoundColumn[] };

/** Build the sheet's data: elim rounds in order, matches per pool section.
 *  A match belongs to the pool every seat shares; any mixed seat (manual
 *  edits) falls to the open-pool section — the same honest rule the app's
 *  pool views apply. */
function buildSections(event: ApiEventDetail): BracketSection[] {
  const elimRounds = event.rounds
    .filter((r) => r.format === "SINGLE_ELIM")
    .sort((a, b) => a.number - b.number);
  const groupOf = new Map(event.players.map((p) => [p.id, p.group ?? ""]));
  const hasPools = event.players.some((p) => (p.group ?? "") !== "");
  const poolKeys = hasPools
    ? [...new Set(event.players.map((p) => p.group ?? ""))].sort((a, b) => {
        if (a === "") return -1; // open pool first, like every pool surface
        if (b === "") return 1;
        return a.localeCompare(b);
      })
    : [""];
  return poolKeys.map((key) => ({
    key,
    rounds: elimRounds.map((round) => ({
      round,
      matches: [...round.pairings]
        .sort((a, b) => a.tableNumber - b.tableNumber)
        .filter((p) => {
          const pool = p.tableNumber === 0 ? groupOf.get(p.playerIds[0] ?? "") : null;
          if (pool !== null) return pool === key; // BYE seat groups by its holder
          const groups = p.playerIds.map((pid) => groupOf.get(pid) ?? "");
          return (groups.length > 0 && groups.every((g) => g === groups[0]) ? groups[0] : "") === key;
        })
        .map((pairing) => ({ pairing, isBye: pairing.tableNumber === 0 })),
    })),
  }));
}

export function PrintBracketDialog({ event, onClose }: { event: ApiEventDetail; onClose: () => void }) {
  const { t, lang } = useI18n();
  const sections = useMemo(() => buildSections(event), [event]);
  const elimCount = sections[0]?.rounds.length ?? 0;
  // The headline cut comes from the FIRST elim round (the one that seeded the
  // bracket); later rounds have cutSize null by design.
  const cutSize = sections[0]?.rounds.find((c) => c.round.cutSize !== null)?.round.cutSize ?? null;
  const matchCount = sections.reduce(
    (n, s) => n + s.rounds.reduce((m, c) => m + c.matches.filter((x) => !x.isBye).length, 0),
    0
  );
  const generatedAt = useMemo(
    () =>
      new Intl.DateTimeFormat(lang === "es" ? "es-AR" : "en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date()),
    [lang]
  );

  const sheetNode = <BracketSheet event={event} sections={sections} cutSize={cutSize} generatedAt={generatedAt} />;

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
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
            <DialogTitle>{t("printBracket.title")}</DialogTitle>
            <DialogDescription>
              {t("printBracket.desc")}{" "}
              <span className="font-medium text-foreground">
                {t("printBracket.matchesCount", { count: matchCount, rounds: elimCount })}
              </span>
            </DialogDescription>
          </DialogHeader>
          {/* Paper preview (screen only) — the sheet is wide (one column per
              elim round), so the preview scrolls horizontally instead of
              squeezing the cards into confetti. */}
          <div className="overflow-x-auto scroll-slim rounded-xl border bg-muted/30 p-3">
            <div className="min-w-[34rem]">{sheetNode}</div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Print output — body-level portal, the only thing on the paper. */}
      {createPortal(sheetNode, getPrintHost())}
    </>
  );
}

/** The paper itself — always light colors (it imitates paper on screen too). */
function BracketSheet({
  event,
  sections,
  cutSize,
  generatedAt,
}: {
  event: ApiEventDetail;
  sections: BracketSection[];
  cutSize: number | null;
  generatedAt: string;
}) {
  const { t } = useI18n();
  const nameOf = (pid: string) => event.players.find((p) => p.id === pid)?.name ?? "—";
  const hasPools = sections.length > 1 || sections[0]?.key !== "";

  return (
    <div
      className="rounded-xl border-2 border-zinc-800 bg-white p-5 text-zinc-900 shadow-sm print:rounded-none print:border-zinc-400 print:shadow-none"
      aria-label={t("printBracket.sheetAria")}
    >
      {/* Sheet header: event identity + what this bracket is */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-zinc-800 pb-2.5 print:border-zinc-400">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">{event.gameName}</p>
          <h2 className="text-xl font-bold leading-tight">{event.name}</h2>
          <p className="mt-0.5 text-sm font-semibold text-zinc-700">
            {cutSize !== null
              ? t("printBracket.sheetTitleCut", { cut: cutSize })
              : t("printBracket.sheetTitle")}
          </p>
        </div>
        <p className="text-right text-[11px] leading-snug text-zinc-500">{t("printBracket.printed", { date: generatedAt })}</p>
      </div>

      {elimCountZero(sections) ? (
        <p className="py-8 text-center text-sm text-zinc-500">{t("printBracket.empty")}</p>
      ) : (
        sections.map((section, si) => (
          <div key={section.key || "open"} className={cn(si > 0 && "mt-6 border-t border-dashed border-zinc-300 pt-4")}>
            {hasPools && (
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-zinc-600">
                {section.key === "" ? t("printBracket.openPool") : t("printBracket.poolSection", { name: section.key })}
              </p>
            )}
            {/* One column per elim round; wide brackets scroll on screen and
                shrink gracefully on paper (cards are compact by design). */}
            <div
              className="grid gap-3"
              style={{ gridTemplateColumns: `repeat(${Math.max(1, section.rounds.length)}, minmax(9rem, 1fr))` }}
            >
              {section.rounds.map(({ round, matches }) => (
                <div key={round.id} className="min-w-0">
                  <div className="mb-2 flex items-center justify-between gap-1 border-b border-zinc-300 pb-1">
                    <p className="text-xs font-bold uppercase tracking-wide text-zinc-700">
                      {t("printBracket.roundCol", { n: round.number })}
                    </p>
                    {round.cutSize !== null && (
                      <span className="rounded-full border border-zinc-400 px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-zinc-600">
                        {t("printBracket.cutChip", { n: round.cutSize })}
                      </span>
                    )}
                  </div>
                  <div className="space-y-2">
                    {(() => {
                      // M-numbers count REAL matches only (a BYE seat is a
                      // bracket slot, not a match) — the paper reads like a
                      // standard bracket sheet.
                      let matchIndex = 0;
                      return matches.map(({ pairing, isBye }) =>
                        isBye ? (
                          <ByeCard key={pairing.id} pairing={pairing} nameOf={nameOf} />
                        ) : (
                          <MatchCard key={pairing.id} pairing={pairing} nameOf={nameOf} index={++matchIndex} />
                        )
                      );
                    })()}
                    {matches.length === 0 && (
                      <p className="rounded-lg border border-dashed border-zinc-300 px-2 py-3 text-center text-[10px] italic text-zinc-400">
                        {t("printBracket.noMatches")}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))
      )}

      {/* Legend — states the advancement rule instead of drawing connectors a
          per-pool bracket could make wrong. */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-zinc-300 pt-2.5 text-[10px] text-zinc-500">
        <p>{t("printBracket.legend")}</p>
        <p className="font-mono">{event.eventCode}</p>
      </div>
    </div>
  );
}

/** One played match: seed chips + names, LOCKED winners bolded with points.
 *  `index` is the match's 1-based position within its pool's round column —
 *  the printed M-number is per-bracket, while the real table number rides
 *  along as a chip (global numbering across pools). */
function MatchCard({ pairing, nameOf, index }: { pairing: ApiPairing; nameOf: (pid: string) => string; index: number }) {
  const { t } = useI18n();
  const locked = pairing.score?.state === "LOCKED";
  const placements = locked ? pairing.score?.placements ?? [] : [];
  // Competition ranking: placement 1 can be shared — both bolded, honestly.
  const totalOf = (pid: string) => placements.find((pl) => pl.playerId === pid);
  const isWinner = (pid: string) => placements.some((pl) => pl.playerId === pid && pl.placement === 1);
  const seats = pairing.seeds ?? pairing.playerIds.map((pid) => ({ playerId: pid, seed: null as number | null }));

  return (
    <div className="rounded-lg border border-zinc-400 bg-white">
      <div className="flex items-center justify-between gap-1 border-b border-dashed border-zinc-300 px-2 py-1">
        <span className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
          {t("printBracket.matchOf", { n: index })}
        </span>
        <span className="text-[9px] uppercase tracking-wider text-zinc-400">
          {t("printBracket.tableChip", { n: pairing.tableNumber })}
        </span>
      </div>
      <div className="divide-y divide-zinc-200">
        {seats.map(({ playerId, seed }) => {
          const winner = isWinner(playerId);
          const pl = totalOf(playerId);
          return (
            <div key={playerId} className={cn("flex items-center justify-between gap-1.5 px-2 py-1", winner && "bg-zinc-50")}>
              <span className={cn("flex min-w-0 items-center gap-1 text-xs", winner ? "font-bold text-zinc-900" : "text-zinc-700")}>
                {seed !== null && (
                  <span className="shrink-0 font-mono text-[10px] text-zinc-500" aria-label={t("printBracket.seedAria", { seed })}>
                    ({seed})
                  </span>
                )}
                <span className="truncate">{nameOf(playerId)}</span>
              </span>
              {winner ? (
                <span className="flex shrink-0 items-center gap-0.5 text-[10px] font-bold text-emerald-700">
                  {pl && pl.total > 0 && <span>{pl.total}</span>}
                  <Check className="size-3" aria-hidden />
                  <span className="sr-only">{t("printBracket.winnerAria")}</span>
                </span>
              ) : locked && pl ? (
                <span className="shrink-0 font-mono text-[10px] text-zinc-400">{pl.total}</span>
              ) : null}
            </div>
          );
        })}
      </div>
      {!locked && (
        <p className="border-t border-dashed border-zinc-200 px-2 py-0.5 text-[9px] italic text-zinc-400">
          {t("printBracket.pending")}
        </p>
      )}
    </div>
  );
}

/** A BYE seat: the honest paper record of who sits out and advances. */
function ByeCard({ pairing, nameOf }: { pairing: ApiPairing; nameOf: (pid: string) => string }) {
  const { t } = useI18n();
  const seats = pairing.seeds ?? pairing.playerIds.map((pid) => ({ playerId: pid, seed: null as number | null }));
  return (
    <div className="rounded-lg border border-dashed border-zinc-400 bg-zinc-50 px-2 py-1.5">
      {seats.map(({ playerId, seed }) => (
        <div key={playerId} className="flex items-center justify-between gap-1.5">
          <span className="flex min-w-0 items-center gap-1 text-xs font-semibold text-zinc-700">
            {seed !== null && (
              <span className="shrink-0 font-mono text-[10px] text-zinc-500" aria-label={t("printBracket.seedAria", { seed })}>
                ({seed})
              </span>
            )}
            <span className="truncate">{nameOf(playerId)}</span>
          </span>
          <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-zinc-500">{t("printBracket.byeChip")}</span>
        </div>
      ))}
      <p className="mt-0.5 text-[9px] italic text-zinc-400">{t("printBracket.byeAdvances")}</p>
    </div>
  );
}

function elimCountZero(sections: BracketSection[]): boolean {
  return (sections[0]?.rounds.length ?? 0) === 0;
}
