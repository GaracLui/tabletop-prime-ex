"use client";

// Event workspace: header with lifecycle actions + progress, then five tabs
// (Rounds, Scoring, Standings, Players, Judge Calls). Every surface has a
// loading skeleton, error+retry, and honest empty states (audit U1/U9 fixes).

import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  BellRing,
  CheckCheck,
  ChevronLeft,
  ClipboardList,
  Flag,
  ListOrdered,
  Loader2,
  LogOut,
  Play,
  RotateCcw,
  Trophy,
  Sparkles,
  ShieldCheck,
  Undo2,
  UserCheck,
  Users,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { EventStatusBadge } from "@/components/tournament/status-badges";
import { EventBanner } from "@/components/tournament/event-banner";
import { RoundTimerControl } from "@/components/tournament/round-timer";
import { CommandPalette } from "@/components/tournament/command-palette";
import { CommandCenter } from "@/components/tournament/command-center";
import { WorkspaceSkeleton } from "@/components/tournament/skeletons";
import { ErrorState } from "@/components/tournament/error-state";
import { RecoveryKeyDialog } from "@/components/tournament/recovery-key";
import { RoundsTab } from "@/components/tournament/rounds-tab";
import { ScoringTab } from "@/components/tournament/scoring-tab";
import { StandingsTab } from "@/components/tournament/standings-tab";
import { PlayersTab } from "@/components/tournament/players-tab";
import { JudgeCallsTab } from "@/components/tournament/judge-calls-tab";
import { ShareDialog } from "@/components/tournament/share-dialog";
import { EventSettingsDialog } from "@/components/tournament/event-settings-dialog";
import { OrganizerAccessDialog, OrganizerLockScreen } from "@/components/tournament/organizer-access";
import { useEvent, useEventActions, useJudgeCalls, useClaimEvent, useStaffIdentity } from "@/hooks/use-tournament";
import { useEventLive } from "@/hooks/use-event-stream";
import { useDocumentTitle } from "@/hooks/use-document-title";
import { useI18n } from "@/lib/i18n";
import {
  AUTH_REQUIRED_EVENT,
  STAFF_IDENTITY_EVENT,
  clearStoredPasscode,
  getStaffIdentity,
  getStoredPasscode,
  setAuthEventContext,
  type StaffIdentity,
} from "@/lib/tournament/client";

// ARCH-003 — the workspace tab lives in the URL (page.tsx hash route
// #/event/<id>?tab=<name>) so standings/judge calls deep-link, reload and
// survive a screen share. This list is the source of truth for both sides.
const WORKSPACE_TABS = ["rounds", "scoring", "standings", "players", "judges"] as const;
type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

function asWorkspaceTab(value: string | null | undefined): WorkspaceTab | null {
  return (WORKSPACE_TABS as readonly string[]).includes(value ?? "") ? (value as WorkspaceTab) : null;
}

export function EventWorkspace({
  eventId,
  onBack,
  initialTab,
  onTabChange,
}: {
  eventId: string;
  onBack: () => void;
  /** URL-derived tab (ARCH-003): pre-selects the view on deep links and
   * follows browser back/forward when the hash changes underneath us. */
  initialTab?: string | null;
  /** Called on every tab switch so the page can mirror it into the URL
   * (history-replace — deep-linkable without spamming the back stack). */
  onTabChange?: (tab: WorkspaceTab) => void;
}) {
  const { t } = useI18n();
  const { data: event, isLoading, isError, error, refetch, isRefetching } = useEvent(eventId);
  // R70 UX sweep — the tab follows the view: an open workspace announces the
  // event name in the browser tab. Null while loading — never a placeholder.
  useDocumentTitle(event ? `${event.name} — TableTop Prime` : null);
  const actions = useEventActions(eventId);
  // R104 — the claim-time save ritual: when the adoption lands, the
  // recovery-key dialog opens once so the organizer leaves this flow with
  // a saved pocket key (skippable — the checkbox gates only its own Done).
  const [recoveryRitualOpen, setRecoveryRitualOpen] = useState(false);
  const claim = useClaimEvent(eventId, { onClaimed: () => setRecoveryRitualOpen(true) });
  const { data: judgeData } = useJudgeCalls(eventId);
  const openJudgeCalls = judgeData?.counts.open ?? 0;
  // ARCH-002 — one SSE subscription per open workspace: pushes invalidate the
  // React Query cache instantly; the 30 s polling fallback above stays as the
  // safety net for environments where the stream is unavailable.
  useEventLive(eventId);
  const [tab, setTab] = useState<WorkspaceTab>(() => asWorkspaceTab(initialTab) ?? "rounds");
  // ARCH-003 — every tab switch (tabs bar, command palette, score-table
  // shortcut) mirrors into the URL via the page's replaceState handler.
  const changeTab = useCallback(
    (next: string) => {
      const valid = asWorkspaceTab(next);
      if (!valid) return;
      setTab(valid);
      onTabChange?.(valid);
    },
    [onTabChange]
  );
  // Browser back/forward (or a shared deep link opened in-place) changes the
  // hash underneath the workspace — follow it honestly. React's documented
  // "adjust state when a prop changes" pattern: the setState-during-render
  // is guarded by the previous-value check, so there is no cascade.
  const [prevUrlTab, setPrevUrlTab] = useState<string | null | undefined>(initialTab);
  if (initialTab !== prevUrlTab) {
    setPrevUrlTab(initialTab);
    const next = asWorkspaceTab(initialTab);
    if (next) setTab(next);
  }
  const [focusedPairingId, setFocusedPairingId] = useState<string | undefined>(undefined);
  // ⌘K palette deep link: navigate to Players and auto-open this player's
  // journey dialog. Cleared by the tab once consumed so it stays one-shot.
  const [focusPlayerId, setFocusPlayerId] = useState<string | null>(null);
  const handleFocusPlayer = useCallback(
    (playerId: string) => {
      changeTab("players");
      setFocusPlayerId(playerId);
    },
    [changeTab]
  );
  // Two credentials, one workspace: the organizer passcode (full control)
  // and a signed-in staff account (judge-queue authority + attribution).
  // Both live in sessionStorage only.
  const [hasPasscode, setHasPasscode] = useState(() => {
    if (typeof window === "undefined") return false;
    return !!getStoredPasscode(eventId);
  });
  const [identity, setIdentity] = useState<StaffIdentity | null>(() => {
    if (typeof window === "undefined") return null;
    return getStaffIdentity(eventId);
  });
  const staffAuth = useStaffIdentity(eventId);

  useEffect(() => {
    // Outgoing API calls should carry this event's passcode header.
    setAuthEventContext(eventId);
    return () => setAuthEventContext(null);
  }, [eventId]);

  useEffect(() => {
    // Sign-in/out from ANY surface (lock screen, judge queue chip, header):
    // re-read the identity so the header chip and queue authority stay honest.
    const onStaffChanged = (e: Event) => {
      const detail = (e as CustomEvent).detail as { eventId?: string | null } | undefined;
      if (!detail?.eventId || detail.eventId === eventId) {
        setIdentity(getStaffIdentity(eventId));
      }
    };
    window.addEventListener(STAFF_IDENTITY_EVENT, onStaffChanged);
    return () => window.removeEventListener(STAFF_IDENTITY_EVENT, onStaffChanged);
  }, [eventId]);

  useEffect(() => {
    // The server answered ORGANIZER_AUTH_REQUIRED (passcode set/rotated
    // elsewhere, evicted session, …) — drop the passcode honestly. A signed-in
    // staff identity stays: the workspace downgrades to the staff view (judge
    // queue keeps working) instead of kicking a judge's tablet to the lock.
    const onAuthRequired = (e: Event) => {
      const detail = (e as CustomEvent).detail as { eventId?: string | null } | undefined;
      if (!detail?.eventId || detail.eventId === eventId) {
        clearStoredPasscode(eventId);
        setHasPasscode(false);
      }
    };
    window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
  }, [eventId]);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" className="min-h-11 gap-1.5 px-3" onClick={onBack}>
          <ChevronLeft className="size-4" aria-hidden /> {t("workspace.allEvents")}
        </Button>
        <WorkspaceSkeleton />
      </div>
    );
  }

  if (isError || !event) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" className="min-h-11 gap-1.5 px-3" onClick={onBack}>
          <ChevronLeft className="size-4" aria-hidden /> {t("workspace.allEvents")}
        </Button>
        <ErrorState
          title={t("workspace.couldNotLoad")}
          message={error instanceof Error ? error.message : t("common.unknownError")}
          onRetry={() => refetch()}
          pending={isRefetching}
        />
      </div>
    );
  }

  // Authority model: full organizer control (unprotected event OR verified
  // session passcode) vs staff view (verified staff account only — the judge
  // queue works; organizer-only mutations stay hidden/locked). null = locked.
  const authority: "organizer" | "staff" | null =
    !event.passcodeProtected || hasPasscode ? "organizer" : identity ? "staff" : null;
  // Scoring authority within the workspace: organizer = full (submit, confirm,
  // reopen, reset); staff with the score-runner grant = submit/reset only;
  // everyone else reads. The server re-verifies per request — this only
  // decides what the UI offers up front.
  const scoringRole: "organizer" | "runner" | "viewer" =
    authority === "organizer"
      ? "organizer"
      : identity && (identity.role === "ORGANIZER" || identity.canEnterScores)
        ? "runner"
        : "viewer";

  // Locked gate: a protected event without a verified session credential.
  if (!authority) {
    return (
      <OrganizerLockScreen
        event={event}
        onUnlocked={(mode) => {
          if (mode === "organizer") setHasPasscode(true);
          // Staff path: the sign-in already stored + announced the identity —
          // the STAFF_IDENTITY_EVENT listener above re-reads it.
        }}
        onBack={onBack}
      />
    );
  }

  const status = event.status;
  const bonusCount = event.rounds.filter((r) => r.isBonus).length;
  const unresolvedCount = event.rounds.reduce(
    (sum, r) => sum + r.stats.pending + r.stats.disputed + (r.stats.total - r.stats.locked - r.stats.pending - r.stats.disputed),
    0
  );

  return (
    <div
      className="motion-enter space-y-6"
      style={{ "--motion-dur": "0.3s", "--motion-dy": "8px" } as React.CSSProperties}
    >
      {/* Workspace header */}
      <section className="scroll-mt-4 overflow-hidden rounded-xl border bg-card">
        <EventBanner eventId={event.id} title={event.name} subtitle={`${event.gameName} · ${t("workspace.codeLabel", { code: event.eventCode })}`} size="header" />
        <div className="p-4 sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3">
              <Button variant="ghost" size="icon" className="size-11 shrink-0" onClick={onBack} aria-label={t("workspace.backAria")}>
                <ArrowLeft className="size-5" aria-hidden />
              </Button>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-xl font-bold tracking-tight sm:text-2xl">{event.name}</h1>
                  <EventStatusBadge status={status} />
                  <CommandPalette
                    event={event}
                    authority={authority}
                    onNavigate={changeTab}
                    onSetStatus={(s) => actions.setStatus.mutate(s)}
                    statusPending={actions.setStatus.isPending}
                    onQuickPair={() => actions.generateRound.mutate({ format: "SWISS" })}
                    quickPairPending={actions.generateRound.isPending}
                    onSignOut={() => staffAuth.signOut.mutate()}
                    signOutPending={staffAuth.signOut.isPending}
                    onFocusPlayer={handleFocusPlayer}
                  />
                </div>
                <p className="truncate text-sm text-muted-foreground">
                  {event.gameName} ·{" "}
                  {t("common.roundOf", {
                    current: Math.min(event.currentRound, event.totalRounds) || 0,
                    total: event.totalRounds,
                  })}{" "}
                  · {t("workspace.checkedIn", { checked: event.checkedInCount, total: event.playerCount })} ·{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs tracking-widest">{event.eventCode}</code>
                </p>
              </div>
            </div>

          {/* Lifecycle controls — organizer-only; staff devices see who they
              are and sign out instead. */}
          {authority === "staff" ? (
            <div className="flex scroll-mt-4 items-center gap-2">
              <span className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-primary/30 bg-primary/5 px-3 text-sm font-medium text-primary">
                <BadgeCheck className="size-4 shrink-0" aria-hidden />
                <span className="max-w-32 truncate">{identity?.name}</span>
                {scoringRole === "runner" && (
                  <ClipboardList className="size-3.5 shrink-0" aria-label={t("staff.scorerBadge")} />
                )}
                <span className="text-[10px] font-semibold uppercase tracking-wide opacity-80">
                  {t("workspace.staffMode")}
                </span>
              </span>
              <Button
                variant="outline"
                className="min-h-11 gap-2"
                onClick={() => {
                  // clearStaffIdentity announces the change — the listener
                  // re-reads and the workspace drops to the lock screen.
                  staffAuth.signOut.mutate();
                }}
                disabled={staffAuth.signOut.isPending}
              >
                <LogOut className="size-4" aria-hidden />
                {t("staff.signOutShort")}
              </Button>
            </div>
          ) : (
          <TooltipProvider delayDuration={200}>
            <div className="flex flex-wrap scroll-mt-4 items-center gap-2">
              <OrganizerAccessDialog event={event} />
              <EventSettingsDialog event={event} />
              <ShareDialog event={event} />
              {status === "DRAFT" && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      className="min-h-11 gap-2"
                      onClick={() => actions.setStatus.mutate("CHECK_IN")}
                      disabled={actions.setStatus.isPending}
                    >
                      {actions.setStatus.isPending ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <UserCheck className="size-4" aria-hidden />
                      )}
                      {t("workspace.openCheckIn")}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("workspace.openCheckInTooltip")}</TooltipContent>
                </Tooltip>
              )}
              {status === "CHECK_IN" && (
                <Button
                  variant="ghost"
                  className="min-h-11 gap-2"
                  onClick={() => actions.setStatus.mutate("DRAFT")}
                  disabled={actions.setStatus.isPending}
                >
                  <Undo2 className="size-4" aria-hidden />
                  {t("workspace.backToDraft")}
                </Button>
              )}
              {(status === "DRAFT" || status === "CHECK_IN") && (
                <Button
                  className="min-h-11 gap-2"
                  onClick={() => actions.setStatus.mutate("ACTIVE")}
                  disabled={actions.setStatus.isPending || event.checkedInCount < 2}
                >
                  {actions.setStatus.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Play className="size-4" aria-hidden />}
                  {t("workspace.startEvent")}
                </Button>
              )}
              {status === "ACTIVE" && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      className="min-h-11 gap-2"
                      onClick={() => actions.setStatus.mutate("CHECK_IN")}
                      disabled={actions.setStatus.isPending}
                    >
                      <UserCheck className="size-4" aria-hidden />
                      {t("workspace.checkinDesk")}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("workspace.checkinDeskTooltip")}</TooltipContent>
                </Tooltip>
              )}
              {status === "ACTIVE" && (
                <AlertDialog>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <AlertDialogTrigger asChild>
                        <Button variant="outline" className="min-h-11 gap-2" disabled={actions.setStatus.isPending}>
                          <Flag className="size-4" aria-hidden />
                          {t("workspace.finishEvent")}
                        </Button>
                      </AlertDialogTrigger>
                    </TooltipTrigger>
                    <TooltipContent>{t("workspace.finishTooltip")}</TooltipContent>
                  </Tooltip>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>{t("workspace.finishTitle", { name: event.name })}</AlertDialogTitle>
                      <AlertDialogDescription>
                        {unresolvedCount > 0
                          ? unresolvedCount === 1
                            ? t("workspace.finishDescUnresolvedOne")
                            : t("workspace.finishDescUnresolvedMany", { count: unresolvedCount })
                          : t("workspace.finishDescClean")}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel className="min-h-11">{t("workspace.notYet")}</AlertDialogCancel>
                      <AlertDialogAction className="min-h-11" onClick={() => actions.setStatus.mutate("FINISHED")}>
                        {t("workspace.finishEvent")}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
              {status === "FINISHED" && (
                <Button variant="outline" className="min-h-11 gap-2" onClick={() => actions.setStatus.mutate("ACTIVE")} disabled={actions.setStatus.isPending}>
                  <RotateCcw className="size-4" aria-hidden />
                  {t("workspace.reopenEvent")}
                </Button>
              )}
            </div>
          </TooltipProvider>
          )}
          </div>

          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {t("workspace.roundsPaired", { current: event.currentRound, total: event.totalRounds })}
                {bonusCount > 0 && (
                  <span className="ms-1.5 inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                    <Sparkles className="size-3" aria-hidden />
                    {bonusCount === 1 ? t("workspace.bonusChipOne") : t("workspace.bonusChipMany", { count: bonusCount })}
                  </span>
                )}
              </span>
              <span>
                {unresolvedCount > 0
                  ? unresolvedCount === 1
                    ? t("workspace.awaitingOne")
                    : t("workspace.awaitingMany", { count: unresolvedCount })
                  : t("workspace.allLocked")}
              </span>
            </div>
            <Progress value={(event.currentRound / event.totalRounds) * 100} className="h-2" aria-label={t("workspace.progressAria")} />
          </div>
        </div>
      </section>

      {/* Round timer (organizer): start a per-round countdown that every
          venue screen mirrors. Shown while the event runs — or while a timer
          is still ticking (e.g. the organizer dropped to the check-in desk
          mid-event and can still stop it). */}
      {authority === "organizer" && (status === "ACTIVE" || event.roundTimer !== null) && (
        <RoundTimerControl
          startedAt={event.roundTimer?.startedAt ?? null}
          durationMin={event.roundTimer?.durationMin ?? null}
          onStart={(minutes) => actions.setRoundTimer.mutate({ action: "start", durationMin: minutes })}
          onStop={() => actions.setRoundTimer.mutate({ action: "stop" })}
          pending={actions.setRoundTimer.isPending}
        />
      )}

      {/* Ownership claim banner (account layer): unclaimed events are listed
          on every browser and openly deletable — offer the adoption flow once,
          right where the organizer works. Staff devices don't claim. */}
      {authority === "organizer" && !event.claimed && (
        <div
          className="motion-enter flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 sm:flex-row sm:items-center dark:border-amber-800 dark:bg-amber-950/40"
          role="status"
          style={{ "--motion-dur": "0.25s", "--motion-dy": "-4px" } as React.CSSProperties}
        >
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100">
            <ShieldCheck className="size-5" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-amber-950 dark:text-amber-100">{t("workspace.claimTitle")}</p>
            <p className="text-xs text-amber-900/80 dark:text-amber-200/80">{t("workspace.claimDesc")}</p>
          </div>
          <Button
            size="sm"
            className="min-h-11 shrink-0 gap-2 bg-amber-900 text-amber-50 hover:bg-amber-900/90 dark:bg-amber-100 dark:text-amber-950 dark:hover:bg-amber-100/90"
            onClick={() => claim.mutate()}
            disabled={claim.isPending}
          >
            {claim.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />}
            {t("workspace.claimAction")}
          </Button>
        </div>
      )}

      {/* R104 — recovery-key save ritual (opens right after a successful
          claim; plain export/import entries live in settings + landing). */}
      <RecoveryKeyDialog open={recoveryRitualOpen} onOpenChange={setRecoveryRitualOpen} ritual />

      {/* Command center: at-a-glance status + state-aware next-step coach */}
      <CommandCenter
        event={event}
        unresolvedCount={unresolvedCount}
        openJudgeCalls={openJudgeCalls}
        onNavigate={changeTab}
        onSetStatus={(s) => actions.setStatus.mutate(s)}
        statusPending={actions.setStatus.isPending}
        onQuickPair={() => actions.generateRound.mutate({ format: "SWISS" })}
        quickPairPending={actions.generateRound.isPending}
        staffMode={authority === "staff"}
        staffCanScore={scoringRole === "runner"}
      />

      {/* Tabs */}
      <Tabs value={tab} onValueChange={changeTab}>
        <TabsList className="h-11 w-full justify-start overflow-x-auto scroll-slim sm:w-auto">
          <TabsTrigger value="rounds" className="min-h-11 gap-1.5 px-3 sm:px-4">
            <ListOrdered className="size-4" aria-hidden />
            <span className="hidden sm:inline">{t("workspace.tabRounds")}</span>
            <span className="sm:hidden">{t("workspace.tabRoundsShort")}</span>
          </TabsTrigger>
          <TabsTrigger value="scoring" className="min-h-11 gap-1.5 px-3 sm:px-4">
            <ClipboardList className="size-4" aria-hidden />
            <span className="hidden sm:inline">{t("workspace.tabScoring")}</span>
            <span className="sm:hidden">{t("workspace.tabScoringShort")}</span>
            {unresolvedCount > 0 && (
              <span className="ms-1 inline-flex min-w-5 items-center justify-center rounded-full bg-amber-500/90 px-1.5 text-[11px] font-semibold text-amber-950">
                {unresolvedCount}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="standings" className="min-h-11 gap-1.5 px-3 sm:px-4">
            <Trophy className="size-4" aria-hidden />
            <span className="hidden sm:inline">{t("workspace.tabStandings")}</span>
            <span className="sm:hidden">{t("workspace.tabRankingShort")}</span>
          </TabsTrigger>
          <TabsTrigger value="players" className="min-h-11 gap-1.5 px-3 sm:px-4">
            <Users className="size-4" aria-hidden />
            <span className="hidden sm:inline">{t("workspace.tabPlayers")}</span>
            <span className="sm:hidden">{t("workspace.tabPlayers")}</span>
          </TabsTrigger>
          <TabsTrigger value="judges" className="min-h-11 gap-1.5 px-3 sm:px-4">
            <BellRing className="size-4" aria-hidden />
            <span className="hidden sm:inline">{t("workspace.tabJudges")}</span>
            <span className="sm:hidden">{t("workspace.tabJudgesShort")}</span>
            {openJudgeCalls > 0 && (
              <span className="ms-1 inline-flex min-w-5 items-center justify-center rounded-full bg-amber-500/90 px-1.5 text-[11px] font-semibold text-amber-950">
                {openJudgeCalls}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="rounds" className="mt-4">
          <RoundsTab
            event={event}
            staffMode={authority === "staff"}
            onScoreTable={(pairingId) => {
              setFocusedPairingId(pairingId);
              changeTab("scoring");
            }}
          />
        </TabsContent>
        <TabsContent value="scoring" className="mt-4">
          <ScoringTab
            event={event}
            scoringRole={scoringRole}
            focusedPairingId={focusedPairingId}
            onConsumeFocus={() => setFocusedPairingId(undefined)}
          />
        </TabsContent>
        <TabsContent value="standings" className="mt-4">
          <StandingsTab event={event} staffMode={authority === "staff"} />
        </TabsContent>
        <TabsContent value="players" className="mt-4">
          <PlayersTab
            event={event}
            staffMode={authority === "staff"}
            focusPlayerId={focusPlayerId}
            onFocusPlayerConsumed={() => setFocusPlayerId(null)}
          />
        </TabsContent>
        <TabsContent value="judges" className="mt-4">
          <JudgeCallsTab event={event} authority={authority === "staff" ? "staff" : "organizer"} identity={identity} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
