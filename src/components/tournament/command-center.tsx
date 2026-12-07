"use client";

// Organizer command center — the answer to the two day-of pain points:
// "Where are we?" (at-a-glance chips, always visible) and "What do I do
// next?" (a state-aware coach with direct actions). The coach suggestion
// can be hidden; it resurfaces automatically when the recommended step
// changes, so it never nags about the same thing twice.

import { useState } from "react";
import {
  BellRing,
  ClipboardCheck,
  ClipboardList,
  Compass,
  Flag,
  ListOrdered,
  Loader2,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { ApiEventDetail } from "@/lib/tournament/client";
import type { EventStatus } from "@/lib/tournament/types";
import { useI18n, type TKey } from "@/lib/i18n";

export type WorkspaceTab = "rounds" | "scoring" | "standings" | "players" | "judges";

interface CommandCenterProps {
  event: ApiEventDetail;
  unresolvedCount: number;
  openJudgeCalls: number;
  onNavigate: (tab: WorkspaceTab) => void;
  onSetStatus: (status: EventStatus) => void;
  statusPending: boolean;
  onQuickPair: () => void;
  quickPairPending: boolean;
  /** Staff view: guidance + navigation stay, organizer-only actions hide. */
  staffMode?: boolean;
  /** Signed-in staff holds the score-runner grant — the coach note says so. */
  staffCanScore?: boolean;
}

// Per-event dismissal memory: { [eventId]: adviceId } — the coach stays
// hidden while the advice is unchanged and resurfaces when it moves on.
const HIDE_KEY = "tt-coach-hide";

function readHiddenMap(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = JSON.parse(window.localStorage.getItem(HIDE_KEY) ?? "{}");
    return raw && typeof raw === "object" ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

type AdviceId = "draft-empty" | "draft-ready" | "checkin" | "scoring" | "next-round" | "wrap-up" | "finished";

interface Advice {
  id: AdviceId;
  title: TKey;
  hint: TKey;
  /** Params applied to both title and hint ({n}, {count}, {total}…). */
  params?: Record<string, string | number>;
}

function buildAdvice(event: ApiEventDetail, unresolvedCount: number): Advice {
  if (event.status === "FINISHED") {
    return { id: "finished", title: "coach.finishedTitle", hint: "coach.finishedHint" };
  }
  if (event.status === "DRAFT") {
    return event.playerCount < 2
      ? { id: "draft-empty", title: "coach.draftEmptyTitle", hint: "coach.draftEmptyHint" }
      : {
          id: "draft-ready",
          title: "coach.draftReadyTitle",
          hint: "coach.draftReadyHint",
          params: { count: event.playerCount },
        };
  }
  if (event.status === "CHECK_IN") {
    return { id: "checkin", title: "coach.checkinTitle", hint: "coach.checkinHint" };
  }
  // ACTIVE
  if (unresolvedCount > 0) {
    return {
      id: "scoring",
      title: "coach.scoringTitle",
      hint: unresolvedCount === 1 ? "coach.scoringHintOne" : "coach.scoringHintMany",
      params: { n: event.currentRound, count: unresolvedCount },
    };
  }
  if (event.currentRound < event.totalRounds) {
    return {
      id: "next-round",
      title: "coach.nextRoundTitle",
      hint: "coach.nextRoundHint",
      params: { n: event.currentRound },
    };
  }
  return {
    id: "wrap-up",
    title: "coach.wrapupTitle",
    hint: "coach.wrapupHint",
    params: { total: event.totalRounds },
  };
}

export function CommandCenter({
  event,
  unresolvedCount,
  openJudgeCalls,
  onNavigate,
  onSetStatus,
  statusPending,
  onQuickPair,
  quickPairPending,
  staffMode = false,
  staffCanScore = false,
}: CommandCenterProps) {
  const { t } = useI18n();
  const advice = buildAdvice(event, unresolvedCount);

  // Dismissal is remembered per event WITH the advice it was made for: the
  // suggestion resurfaces automatically whenever the recommended step moves
  // on (hidden.adviceId !== current advice.id) — derived, no effect needed.
  const [hidden, setHidden] = useState<{ adviceId: string } | null>(() => {
    const stored = readHiddenMap()[event.id];
    return stored ? { adviceId: stored } : null;
  });

  const dismiss = () => {
    setHidden({ adviceId: advice.id });
    try {
      const map = readHiddenMap();
      map[event.id] = advice.id;
      window.localStorage.setItem(HIDE_KEY, JSON.stringify(map));
    } catch {
      // Storage unavailable — dismissal just won't persist.
    }
  };

  const showAdvice = !hidden || hidden.adviceId !== advice.id;
  const checkinBlocked = event.status === "CHECK_IN" && event.checkedInCount < 2;
  const nextRoundNumber = event.currentRound + 1;
  // The server refuses to pair with fewer than 2 available players — the
  // quick action only appears when it can actually succeed (honest UI).
  const canQuickPairFromCheckin =
    event.status === "CHECK_IN" &&
    unresolvedCount === 0 &&
    nextRoundNumber <= event.totalRounds &&
    event.checkedInCount >= 2;

  const chipClass =
    "min-h-11 gap-2 rounded-full border bg-background px-3.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";

  return (
    <section className="rounded-xl border bg-card p-4 sm:p-5" aria-label={t("coach.glanceAria")}>
      {/* At a glance — one tap to the surface that needs attention */}
      <div role="group" aria-label={t("coach.glanceAria")} className="flex flex-wrap items-center gap-2">
        <Button variant="outline" className={chipClass} onClick={() => onNavigate("rounds")} aria-label={t("coach.chipRoundAria")}>
          <ListOrdered className="size-4 text-primary" aria-hidden />
          {t("common.roundOf", { current: Math.min(event.currentRound, event.totalRounds) || 0, total: event.totalRounds })}
        </Button>
        <Button
          variant="outline"
          className={`${chipClass} ${unresolvedCount > 0 ? "border-amber-300 text-amber-900 dark:border-amber-800 dark:text-amber-200" : ""}`}
          onClick={() => onNavigate("scoring")}
          aria-label={t("coach.chipScoresAria")}
        >
          <ClipboardList className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />
          {unresolvedCount === 0
            ? t("coach.scoresZero")
            : unresolvedCount === 1
              ? t("coach.scoresOne")
              : t("coach.scoresMany", { count: unresolvedCount })}
        </Button>
        <Button
          variant="outline"
          className={`${chipClass} ${openJudgeCalls > 0 ? "border-amber-300 text-amber-900 dark:border-amber-800 dark:text-amber-200" : ""}`}
          onClick={() => onNavigate("judges")}
          aria-label={t("coach.chipJudgesAria")}
        >
          <BellRing className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />
          {openJudgeCalls === 0
            ? t("coach.judgesZero")
            : openJudgeCalls === 1
              ? t("coach.judgesOne")
              : t("coach.judgesMany", { count: openJudgeCalls })}
        </Button>
        <Button variant="outline" className={chipClass} onClick={() => onNavigate("players")} aria-label={t("coach.chipCheckinAria")}>
          <Users className="size-4 text-primary" aria-hidden />
          {t("workspace.checkedIn", { checked: event.checkedInCount, total: event.playerCount })}
        </Button>
      </div>

      {/* State-aware coach — re-keyed on advice change; the CSS entrance
          (motion-enter) replays on the remount. Exit is an instant unmount
          (the AnimatePresence exit fade was the one piece CSS cannot express
          without keeping the node mounted — acceptable per animate-
          element-entry-exit fallback guidance). */}
      {showAdvice && (
        <div
          key={advice.id}
          className="motion-enter mt-4 rounded-lg border bg-background/60 p-4"
          style={{ "--motion-dur": "0.18s", "--motion-dy": "6px" } as React.CSSProperties}
        >
            <div className="flex items-start justify-between gap-3">
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Compass className="size-3.5 text-primary" aria-hidden />
                {t("coach.eyebrow")}
              </p>
              <TooltipProvider delayDuration={200}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0 text-muted-foreground"
                      onClick={dismiss}
                      aria-label={t("coach.dismiss")}
                    >
                      <X className="size-4" aria-hidden />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {t("coach.dismiss")} — {t("coach.dismissHint")}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>

            <div className="mt-2 flex items-start gap-3">
              <div
                className="flex size-10 shrink-0 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-primary"
                aria-hidden
              >
                <AdviceIcon adviceId={advice.id} />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h3 className="text-base font-semibold leading-tight">{t(advice.title, advice.params)}</h3>
                <p className="text-sm text-muted-foreground">{t(advice.hint, advice.params)}</p>
                {advice.id === "checkin" && event.playerCount > 0 && (
                  <div className="flex items-center gap-3 pt-1">
                    <Progress
                      value={(event.checkedInCount / event.playerCount) * 100}
                      className="h-2 max-w-60"
                      aria-label={t("coach.checkinProgressAria")}
                    />
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("coach.checkinProgress", { checked: event.checkedInCount, total: event.playerCount })}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!staffMode ? (
              <>
              {advice.id === "draft-empty" && (
                <Button className="min-h-11 gap-2" onClick={() => onNavigate("players")}>
                  <UserPlus className="size-4" aria-hidden />
                  {t("coach.draftEmptyBtn")}
                </Button>
              )}

              {advice.id === "draft-ready" && (
                <>
                  <Button className="min-h-11 gap-2" onClick={() => onSetStatus("CHECK_IN")} disabled={statusPending}>
                    {statusPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <UserCheck className="size-4" aria-hidden />}
                    {t("coach.draftReadyCheckIn")}
                  </Button>
                  <Button variant="outline" className="min-h-11 gap-2" onClick={() => onSetStatus("ACTIVE")} disabled={statusPending}>
                    <Flag className="size-4" aria-hidden />
                    {t("coach.draftReadyStart")}
                  </Button>
                  <Button variant="ghost" className="min-h-11 gap-2" onClick={() => onNavigate("players")}>
                    <Users className="size-4" aria-hidden />
                    {t("coach.draftReadyRoster")}
                  </Button>
                </>
              )}

              {advice.id === "checkin" && (
                <>
                  <TooltipProvider delayDuration={200}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          className="min-h-11 gap-2"
                          onClick={() => onSetStatus("ACTIVE")}
                          disabled={statusPending || checkinBlocked}
                        >
                          {statusPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Flag className="size-4" aria-hidden />}
                          {t("coach.checkinStart")}
                        </Button>
                      </TooltipTrigger>
                      {checkinBlocked && <TooltipContent>{t("coach.checkinStartBlocked")}</TooltipContent>}
                    </Tooltip>
                  </TooltipProvider>
                  {canQuickPairFromCheckin && (
                    <Button variant="outline" className="min-h-11 gap-2" onClick={onQuickPair} disabled={quickPairPending || statusPending}>
                      {quickPairPending ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <ListOrdered className="size-4" aria-hidden />
                      )}
                      {t("coach.checkinPair", { n: nextRoundNumber })}
                    </Button>
                  )}
                  {checkinBlocked && <p className="text-xs text-amber-700 dark:text-amber-300">{t("coach.checkinStartBlocked")}</p>}
                </>
              )}

              {advice.id === "scoring" && (
                <Button className="min-h-11 gap-2" onClick={() => onNavigate("scoring")}>
                  <ClipboardList className="size-4" aria-hidden />
                  {t("coach.scoringBtn")}
                </Button>
              )}

              {advice.id === "next-round" && (
                <>
                  <Button className="min-h-11 gap-2" onClick={onQuickPair} disabled={quickPairPending}>
                    {quickPairPending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <ListOrdered className="size-4" aria-hidden />
                    )}
                    {t("coach.nextRoundPair", { n: nextRoundNumber })}
                  </Button>
                  <Button variant="outline" className="min-h-11 gap-2" onClick={() => onNavigate("rounds")}>
                    <ClipboardCheck className="size-4" aria-hidden />
                    {t("coach.nextRoundSizes")}
                  </Button>
                </>
              )}

              {advice.id === "wrap-up" && (
                <>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button className="min-h-11 gap-2" disabled={statusPending}>
                        <Flag className="size-4" aria-hidden />
                        {t("coach.wrapupFinish")}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>{t("workspace.finishTitle", { name: event.name })}</AlertDialogTitle>
                        <AlertDialogDescription>{t("workspace.finishDescClean")}</AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel className="min-h-11">{t("workspace.notYet")}</AlertDialogCancel>
                        <AlertDialogAction className="min-h-11" onClick={() => onSetStatus("FINISHED")}>
                          {t("workspace.finishEvent")}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  <Button variant="outline" className="min-h-11 gap-2" onClick={() => onNavigate("standings")}>
                    <Trophy className="size-4" aria-hidden />
                    {t("coach.wrapupStandings")}
                  </Button>
                </>
              )}

              {advice.id === "finished" && (
                <>
                  <Button className="min-h-11 gap-2" onClick={() => onNavigate("standings")}>
                    <Trophy className="size-4" aria-hidden />
                    {t("coach.finishedExport")}
                  </Button>
                  <Button variant="outline" className="min-h-11 gap-2" onClick={() => onSetStatus("ACTIVE")} disabled={statusPending}>
                    <Flag className="size-4" aria-hidden />
                    {t("coach.finishedReopen")}
                  </Button>
                </>
              )}
              </>
              ) : (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {staffCanScore ? t("coach.staffScorerNote") : t("coach.staffModeNote")}
                </p>
              )}
            </div>
        </div>
      )}

      {/* Waiting players always outrank the generic advice */}
      {openJudgeCalls > 0 && event.status !== "FINISHED" && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 dark:border-amber-800 dark:bg-amber-950/40">
          <p className="inline-flex items-center gap-2 text-sm font-medium text-amber-900 dark:text-amber-200">
            <BellRing className="size-4 animate-pulse" aria-hidden />
            {openJudgeCalls === 1
              ? t("coach.judgesNoteOne")
              : t("coach.judgesNoteMany", { count: openJudgeCalls })}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="min-h-9 border-amber-300 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:text-amber-200 dark:hover:bg-amber-900/40"
            onClick={() => onNavigate("judges")}
          >
            {t("coach.judgesGo")}
          </Button>
        </div>
      )}
    </section>
  );
}

function AdviceIcon({ adviceId }: { adviceId: AdviceId }) {
  switch (adviceId) {
    case "draft-empty":
      return <UserPlus className="size-5" aria-hidden />;
    case "draft-ready":
      return <ClipboardCheck className="size-5" aria-hidden />;
    case "checkin":
      return <UserCheck className="size-5" aria-hidden />;
    case "scoring":
      return <ClipboardList className="size-5" aria-hidden />;
    case "next-round":
      return <ListOrdered className="size-5" aria-hidden />;
    case "wrap-up":
      return <Flag className="size-5" aria-hidden />;
    case "finished":
      return <Trophy className="size-5" aria-hidden />;
  }
}
