"use client";

// Player journey dialog (round 12 flagship): round-by-round timeline for one
// player — table, tablemates, placement, points and the honest running total.
// Data comes entirely from the serialized event detail (no extra fetch);
// computed by buildPlayerHistory() in lib/tournament/history.ts.
//
// R75: the presentational pieces (stats grid, timeline, empty state) are
// exported and reused by the PUBLIC venue dialog (venue-player-journey.tsx),
// which fetches the same journey from the by-code journey endpoint — one
// visual language for organizers and visitors alike.

import { useMemo } from "react";
import { motion } from "framer-motion";
import { EyeOff, Medal, Sparkles, Trophy } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScoreStateBadge } from "@/components/tournament/status-badges";
import { ScrollRegion } from "@/components/ui/scroll-region";
import { PlayerAvatar } from "@/components/tournament/player-avatar";
import {
  buildPlayerHistory,
  summarizeJourney,
  type PlayerHistoryRound,
  type PlayerJourneyStats,
} from "@/lib/tournament/history";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail } from "@/lib/tournament/client";
import { cn } from "@/lib/utils";

const MEDALS = ["🥇", "🥈", "🥉"];

export function PlayerHistoryDialog({
  event,
  player,
  rank,
  onClose,
}: {
  event: ApiEventDetail;
  player: { id: string; name: string };
  /** Current standings rank, when opened from the standings tab. */
  rank?: number;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const history = useMemo(() => buildPlayerHistory(event, player.id), [event, player.id]);
  const stats = useMemo(() => summarizeJourney(history), [history]);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      {/* scrollBody={false}: this dialog manages its own fixed-header +
          scrolling-list layout via negative margins — the base scroll body
          would clip the pulled-out header edges. */}
      <DialogContent className="max-h-[90vh] overflow-hidden sm:max-w-lg" scrollBody={false}>
        <div className="-m-6 flex max-h-[calc(90vh-3rem)] flex-col">
          <div className="border-b p-6 pb-4">
            <DialogHeader className="space-y-0 text-start">
              <DialogTitle className="flex items-center gap-3">
                <PlayerAvatar name={player.name} />
                <span className="min-w-0 truncate">{player.name}</span>
                {rank !== undefined && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border bg-accent/60 px-2.5 py-1 text-xs font-semibold text-accent-foreground">
                    <Trophy className="size-3.5 text-primary" aria-hidden />
                    {t("history.rankChip", { rank })}
                  </span>
                )}
              </DialogTitle>
              <DialogDescription className="mt-1.5">{t("history.desc")}</DialogDescription>
            </DialogHeader>

            {history.length > 0 && <JourneyStatsGrid stats={stats} />}
          </div>

          {/* R107: the history body is the dialog's scroll surface — focusable named region. */}
          <ScrollRegion className="min-h-0 flex-1 overflow-y-auto scroll-slim p-6 pt-4" label={t("history.bodyAria")}>
            {history.length === 0 ? <JourneyEmpty /> : <JourneyTimeline history={history} name={player.name} />}
          </ScrollRegion>

          <p className="border-t px-6 py-3 text-xs text-muted-foreground">{t("history.footer")}</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The four headline numbers (points / wins / best / average) — shared by
 *  the organizer dialog and the public venue dialog. */
export function JourneyStatsGrid({ stats }: { stats: PlayerJourneyStats }) {
  const { t, ordinal } = useI18n();
  return (
    <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Stat label={t("history.statPoints")} value={String(stats.points)} accent />
      <Stat label={t("history.statWins")} value={String(stats.wins)} />
      <Stat
        label={t("history.statBest")}
        value={stats.bestPlacement !== null ? ordinal(stats.bestPlacement) : "—"}
      />
      <Stat label={t("history.statAvg")} value={stats.avgPoints.toFixed(1)} />
    </dl>
  );
}

/** The round-by-round timeline — the heart both dialogs share. */
export function JourneyTimeline({ history, name }: { history: PlayerHistoryRound[]; name: string }) {
  const { t, ordinal } = useI18n();

  return (
    <ol className="relative space-y-3" aria-label={t("history.timelineAria", { name })}>
      {/* Timeline rail */}
      <span
        className="absolute bottom-3 left-[19px] top-3 w-px bg-border"
        aria-hidden
      />
      {history.map((r, idx) => (
        <motion.li
          key={`${r.roundNumber}-${r.tableNumber}`}
          initial={{ opacity: 0, x: -6 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.2, delay: Math.min(idx * 0.04, 0.3) }}
          className="relative flex gap-3"
        >
          {/* Round node */}
          <span
            className={cn(
              "relative z-10 mt-0.5 flex size-10 shrink-0 flex-col items-center justify-center rounded-full border-2 bg-card text-[10px] font-bold leading-none",
              r.isBonus
                ? "border-amber-400 text-amber-700 dark:border-amber-600 dark:text-amber-300"
                : "border-primary/40 text-primary"
            )}
            aria-hidden
          >
            {r.isBonus && <Sparkles className="mb-0.5 size-3" />}
            {r.roundNumber}
          </span>

          <div
            className={cn(
              "min-w-0 flex-1 rounded-xl border p-3",
              r.isBye && "border-dashed bg-muted/30",
              r.isBonus && !r.isBye && "border-amber-300/70 dark:border-amber-800/70"
            )}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-semibold">
                {r.isBonus && r.label ? r.label : t("history.roundN", { n: r.roundNumber })}
              </span>
              {r.isBonus && (
                <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                  <Sparkles className="size-3" aria-hidden />
                  {t("history.bonusTag")}
                </span>
              )}
              {!r.countsTowardStandings && (
                <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  <EyeOff className="size-3" aria-hidden />
                  {t("history.exhibitionTag")}
                </span>
              )}
              {r.isBye ? (
                <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  {t("history.byeTag")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  {t("history.tableN", { n: r.tableNumber })}
                </span>
              )}
              <span className="ms-auto">
                {r.scoreState === "LOCKED" ? (
                  <span className="sr-only">{t("badges.LOCKED")}</span>
                ) : (
                  <ScoreStateBadge state={r.scoreState} />
                )}
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              {r.scoreState === "LOCKED" && r.placement !== null ? (
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <span aria-hidden>{r.placement <= 3 ? MEDALS[r.placement - 1] : <Medal className="size-4 text-muted-foreground" />}</span>
                  {ordinal(r.placement)}
                  <span className="sr-only">{t("history.placementAria", { n: r.placement })}</span>
                </span>
              ) : r.scoreState === "MISSING" ? (
                <span className="text-sm text-muted-foreground">{t("history.notScored")}</span>
              ) : (
                <span className="text-sm text-muted-foreground">{t("history.awaitingConfirm")}</span>
              )}

              {r.scoreState === "LOCKED" && r.total !== null && (
                <span className="flex items-center gap-1.5">
                  <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-sm font-bold tabular-nums text-primary">
                    +{r.total}
                  </span>
                  {r.cumulative !== null && (
                    <span className="rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">
                      {t("history.runningTotal", { n: r.cumulative })}
                    </span>
                  )}
                </span>
              )}
            </div>

            {/* Points breakdown when it's more than placement alone */}
            {r.scoreState === "LOCKED" && r.total !== null && (r.gamePoints ?? 0) + (r.bonus ?? 0) > 0 && (
              <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                {t("history.breakdown", {
                  base: r.basePoints ?? 0,
                  game: r.gamePoints ?? 0,
                  bonus: r.bonus ?? 0,
                })}
              </p>
            )}

            {r.isBye ? (
              <p className="mt-1.5 text-xs text-muted-foreground">{t("history.byeNote")}</p>
            ) : r.tablemates.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">{t("history.with")}</span>
                {r.tablemates.map((m, i) => (
                  <span
                    key={`${r.roundNumber}-${i}`}
                    className="flex items-center gap-1 rounded-full bg-muted/70 py-0.5 ps-0.5 pe-2 text-xs font-medium"
                  >
                    <PlayerAvatar name={m.name} />
                    {m.name}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </motion.li>
      ))}
    </ol>
  );
}

/** Empty state — a player never seated in a paired round. */
export function JourneyEmpty() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center">
      <Trophy className="size-8 text-muted-foreground" aria-hidden />
      <p className="font-medium">{t("history.noRounds")}</p>
      <p className="text-sm text-muted-foreground">{t("history.noRoundsHint")}</p>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2",
        accent && "border-primary/30 bg-primary/5"
      )}
    >
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 text-lg font-bold tabular-nums", accent && "text-primary")}>{value}</dd>
    </div>
  );
}
