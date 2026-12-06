"use client";

// TieDetailDialog — the "why is this a tie?" answer. Opens from a shared
// rank in the standings and shows every configured tiebreaker's actual
// numbers for the group members: the honest proof that the math did its
// job and these players are genuinely level (plus how to split them).

import { CircleHelp } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ScrollRegion } from "@/components/ui/scroll-region";
import { useI18n } from "@/lib/i18n";
import type { Standing, Tiebreaker } from "@/lib/tournament/types";

/** Short per-tiebreaker header labels + cell rendering for the detail table. */
function tieCell(row: Standing, tb: Tiebreaker, ordinal: (n: number) => string): string {
  switch (tb) {
    case "wins":
      return String(row.wins);
    case "gamePoints":
      return String(row.gamePoints);
    case "tablePoints":
      return String(row.tablePoints);
    case "tiebreakPoints":
      return String(row.tiebreakPoints);
    case "vpPercentage":
      return String(row.vpPercentage);
    case "margin":
      return String(Math.round(row.margin * 10) / 10);
    case "buchholz":
      return String(row.buchholz);
    case "tableStrength":
      return String(row.tableStrength);
    case "bestPlacement":
      return row.bestPlacement > 0 ? ordinal(row.bestPlacement) : "—";
    case "dropWorstRound":
      return String(row.dropWorstRound);
    case "headToHead":
      return "—"; // pairwise — explained in the footnote, not a single number
  }
}

export function TieDetailDialog({
  rank,
  group,
  chain,
  variant = "organizer",
  onClose,
}: {
  rank: number;
  group: Standing[];
  chain: Tiebreaker[];
  /** "organizer" (workspace) gets the coaching hint; "public" (venue screen)
   * gets a neutral explanation — viewers can't edit the chain. */
  variant?: "organizer" | "public";
  onClose: () => void;
}) {
  const { t, ordinal } = useI18n();
  const points = group[0]?.points ?? 0;

  const COL_LABEL: Record<Tiebreaker, string> = {
    wins: t("standings.tieColWins"),
    gamePoints: t("standings.tieColGamePoints"),
    tablePoints: t("standings.tieColTablePoints"),
    tiebreakPoints: t("standings.tieColTiebreak"),
    vpPercentage: t("standings.tieColVpPct"),
    headToHead: t("standings.tieColH2H"),
    margin: t("standings.tieColMargin"),
    buchholz: t("standings.tieColBuchholz"),
    tableStrength: t("standings.tieColTableStrength"),
    bestPlacement: t("standings.tieColBestPlace"),
    dropWorstRound: t("standings.tieColDropWorst"),
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-base">
            {t("standings.whyTitle", { rank: rank, count: group.length })}
          </DialogTitle>
          <DialogDescription>{t("standings.whyDesc", { points: points })}</DialogDescription>
        </DialogHeader>

        {/* R107: focusable named region — the tie table scrolls horizontally on narrow dialogs. */}
        <ScrollRegion className="overflow-x-auto scroll-slim rounded-lg border" label={t("standings.tieTableAria")}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-3">{t("standings.colPlayer")}</TableHead>
                {chain.map((tb) => (
                  <TableHead key={tb} className="whitespace-nowrap text-center text-xs">
                    {COL_LABEL[tb]}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {group.map((row) => (
                <TableRow key={row.playerId}>
                  <TableCell className="pl-3 font-medium">{row.name}</TableCell>
                  {chain.map((tb) => (
                    <TableCell
                      key={tb}
                      className="whitespace-nowrap text-center tabular-nums text-muted-foreground"
                    >
                      {tieCell(row, tb, ordinal)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ScrollRegion>

        {chain.includes("headToHead") && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <CircleHelp className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t("standings.whyH2HNote")}
          </p>
        )}

        {chain.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-xs leading-relaxed text-muted-foreground">
            {t("standings.whyNoChain")}
          </p>
        ) : variant === "public" ? (
          <p className="rounded-lg border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
            {t("standings.whyHintPublic")}
          </p>
        ) : (
          <p className="rounded-lg border border-amber-300 bg-amber-50/70 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            {t("standings.whyHint")}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
