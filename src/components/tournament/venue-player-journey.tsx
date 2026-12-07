"use client";

// Venue player journey dialog (R75) — the PUBLIC mirror of the organizer's
// player-history dialog. A visitor taps a player's name on the venue
// standings and gets their round-by-round statistics: table, tablemates,
// placement, points, running total — the same confirmed results the big
// screen already publishes, reorganized around one player.
//
// Data comes from the by-code journey endpoint (fail-closed: 404 while
// standings are unpublished, numbers only for LOCKED tables), so this dialog
// can never disagree with the podium it was opened from. It keeps the venue's
// 15 s heartbeat while open — a table that locks mid-reading shows up on its
// own. Presentational pieces are shared with the organizer dialog
// (player-history-dialog.tsx): one visual language, two data sources.

import { EyeOff, RefreshCw, Trophy } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ScrollRegion } from "@/components/ui/scroll-region";
import { JourneyEmpty, JourneyStatsGrid, JourneyTimeline } from "@/components/tournament/player-history-dialog";
import { PlayerAvatar } from "@/components/tournament/player-avatar";
import { usePublicPlayerJourney } from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";

export function VenuePlayerJourneyDialog({
  code,
  player,
  rank,
  onClose,
}: {
  code: string;
  player: { id: string; name: string };
  /** Rank in the standings row that opened the dialog (from the podium). */
  rank?: number;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const journey = usePublicPlayerJourney(code, player.id);
  const hidden = journey.error instanceof Error && (journey.error as { status?: number }).status === 404;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-hidden sm:max-w-lg" scrollBody={false}>
        <div className="-m-6 flex max-h-[calc(90vh-3rem)] flex-col">
          <div className="border-b p-6 pb-4">
            <DialogHeader className="space-y-0 text-start">
              <DialogTitle className="flex items-center gap-3">
                <PlayerAvatar name={player.name} />
                <span className="min-w-0 truncate">{player.name}</span>
                {rank !== undefined && journey.isSuccess && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border bg-accent/60 px-2.5 py-1 text-xs font-semibold text-accent-foreground">
                    <Trophy className="size-3.5 text-primary" aria-hidden />
                    {t("history.rankChip", { rank })}
                  </span>
                )}
              </DialogTitle>
              <DialogDescription className="mt-1.5">{t("history.publicDesc")}</DialogDescription>
            </DialogHeader>

            {journey.isSuccess && journey.data.stats.roundsLocked > 0 && (
              <JourneyStatsGrid stats={journey.data.stats} />
            )}
          </div>

          {/* R107: the journey body is the dialog's scroll surface — focusable named region. */}
          <ScrollRegion className="min-h-0 flex-1 overflow-y-auto scroll-slim p-6 pt-4" label={t("history.bodyAria")}>
            {journey.isPending ? (
              <div className="space-y-3" aria-busy="true" aria-label={t("common.loading")}>
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-20 w-full rounded-xl" />
                ))}
              </div>
            ) : journey.isError ? (
              hidden ? (
                /* Same policy as the podium: while standings are unpublished
                   there is nothing to show — say so honestly. */
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center">
                  <EyeOff className="size-8 text-muted-foreground" aria-hidden />
                  <p className="font-medium">{t("history.hiddenTitle")}</p>
                  <p className="text-sm text-muted-foreground">{t("history.hiddenHint")}</p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-8 text-center">
                  <p className="font-medium">{t("history.loadFailed")}</p>
                  <Button size="sm" variant="outline" className="min-h-11" onClick={() => journey.refetch()}>
                    <RefreshCw className="size-4" aria-hidden />
                    {t("common.retry")}
                  </Button>
                </div>
              )
            ) : journey.data.rounds.length === 0 ? (
              <JourneyEmpty />
            ) : (
              <JourneyTimeline history={journey.data.rounds} name={player.name} />
            )}
          </ScrollRegion>

          <p className="flex flex-wrap items-center gap-x-2 border-t px-6 py-3 text-xs text-muted-foreground">
            <span>{t("history.publicFooter")}</span>
            <span className="text-muted-foreground/50" aria-hidden>
              ·
            </span>
            <span className="inline-flex items-center gap-1">
              <RefreshCw className="size-3" aria-hidden />
              {t("history.autoRefresh")}
            </span>
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
