"use client";

// Judge Calls tab: the staff-facing queue. Open calls first (pulsing),
// then a collapsed resolved history. Each call can be CLAIMED by a staff
// member (typed-in name, no accounts by design) so two judges never walk
// to the same table, and carries a NOTES thread — the audit trail of what
// was decided, which rule applied, any score adjustment.
// Resolve is one click with undo (reopen); dismiss is destructive and confirmed.

import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  BadgeCheck,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  ChevronDown,
  Clock,
  Download,
  History,
  Loader2,
  MessageSquareText,
  MessageSquarePlus,
  StickyNote,
  Trash2,
  Undo2,
  UserCog,
  UserRound,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ScrollRegion } from "@/components/ui/scroll-region";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/tournament/error-state";
import { StaffSignInDialog, StaffTeamBlock } from "@/components/tournament/staff-team";
import {
  useJudgeCallActions,
  useJudgeCalls,
  useJudgeNoteActions,
  useJudgeNotes,
  useStaffIdentity,
  useStaffName,
  useStaffNames,
} from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";
import { playChime } from "@/lib/sound";
import type { ApiEventDetail, ApiJudgeCall, ApiJudgeNote, StaffIdentity } from "@/lib/tournament/client";
import { downloadJudgeCallsCsv } from "@/lib/tournament/client";
import { cn } from "@/lib/utils";

export function JudgeCallsTab({
  event,
  authority = "organizer",
  identity,
}: {
  event: ApiEventDetail;
  /** "staff" = signed-in staff device without the organizer passcode:
   *  the queue works fully but dismiss + staff management stay hidden. */
  authority?: "organizer" | "staff";
  /** Verified staff account riding this device (attribution + authority). */
  identity: StaffIdentity | null;
}) {
  const { t } = useI18n();
  const { data, isLoading, isError, error, refetch, isRefetching } = useJudgeCalls(event.id);
  const actions = useJudgeCallActions(event.id);
  // Per-event escalation pacing (round 37): the organizer tunes it in the
  // rules dialog; defaults 3/8 min. Pure queue cosmetics — no data effects.
  const warnMs = event.scoringRules.judgeSla.warnMinutes * 60_000;
  const urgentMs = event.scoringRules.judgeSla.urgentMinutes * 60_000;
  const staffIdentity = useStaffIdentity(event.id);
  const { data: staffNamesData } = useStaffNames(event.id);
  const hasStaffAccounts = (staffNamesData?.staff.length ?? 0) > 0;
  const [signInOpen, setSignInOpen] = useState(false);
  const [dismissTarget, setDismissTarget] = useState<ApiJudgeCall | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [staffName, setStaffName] = useStaffName();
  const [exporting, setExporting] = useState(false);
  // Assignee filter for the load strip (round 38). State lives BEFORE the
  // loading/error early-returns (rules-of-hooks); the derivations that need
  // the guarded data run after them.
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");

  // New-call attention ping. The queue refetches every 10s; when the open
  // count GROWS (a table just called), a short two-tone beep tells the
  // organizer who isn't staring at the screen. The organizer's own resolve
  // actions never trigger it (count only goes down). Mute state persists.
  const SOUND_KEY = `ttprime:judge-sound:${event.id}`;
  const [soundOn, setSoundOn] = useState(true);
  useEffect(() => {
    try {
      setSoundOn(localStorage.getItem(SOUND_KEY) !== "off");
    } catch {
      /* private mode — default on */
    }
  }, [SOUND_KEY]);
  const toggleSound = () => {
    setSoundOn((v) => {
      const next = !v;
      try {
        localStorage.setItem(SOUND_KEY, next ? "on" : "off");
      } catch {
        /* ignore */
      }
      return next;
    });
  };
  const openCountRef = useRef<number | null>(null);
  useEffect(() => {
    const count = data?.open.length ?? 0;
    const prev = openCountRef.current;
    openCountRef.current = count;
    if (prev !== null && count > prev && soundOn) playChime([880, 1318.5]);
  }, [data?.open.length, soundOn]);

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    try {
      await downloadJudgeCallsCsv(event.id);
    } catch (err) {
      const code = (err as { code?: string }).code;
      toast.error(
        code === "ORGANIZER_AUTH_INVALID"
          ? t("auth.errors.invalid")
          : code === "ORGANIZER_RATE_LIMITED"
            ? t("auth.errors.rateLimited")
            : `${t("judges.exportFailed")} — ${err instanceof Error ? err.message : t("common.unknownError")}`,
        { duration: 7000 }
      );
    } finally {
      setExporting(false);
    }
  }

  // Ticks every 15s so the "waiting" times stay honest without a per-card timer.
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  // ---- Assignee load view (round 38) — data aggregation --------------------
  // Per-judge open/resolved counts for the load strip. Hook order: this
  // useMemo lives BEFORE the loading/error early-returns (rules-of-hooks);
  // it reads the raw query data with a null fallback.
  const loadRows = useMemo(() => {
    const byName = new Map<string, { open: number; resolved: number; verified: boolean }>();
    const bump = (name: string, key: "open" | "resolved", verified: boolean) => {
      const row = byName.get(name) ?? { open: 0, resolved: 0, verified: false };
      row[key] += 1;
      row.verified = row.verified || verified;
      byName.set(name, row);
    };
    for (const c of data?.open ?? []) if (c.assignee) bump(c.assignee, "open", c.assigneeVerified);
    for (const c of data?.resolved ?? []) if (c.assignee) bump(c.assignee, "resolved", c.assigneeVerified);
    // Busiest first, then alphabetical — the triage order an organizer scans.
    return [...byName.entries()].sort(
      (a, b) => b[1].open - a[1].open || a[0].localeCompare(b[0])
    );
  }, [data?.open, data?.resolved]);

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="p-4 sm:p-6 sm:pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <BellRing className="size-4 text-primary" aria-hidden />
            {t("judges.title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 p-4 sm:p-6">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </CardContent>
      </Card>
    );
  }

  if (isError || !data) {
    return (
      <ErrorState
        title={t("judges.loadFailed")}
        message={error instanceof Error ? error.message : t("common.unknownError")}
        onRetry={() => refetch()}
        pending={isRefetching}
      />
    );
  }

  const open = data.open;

  // ---- Assignee load view + filter (round 38) ------------------------------
  // The queue's social story at a glance: who is carrying how many open
  // calls (and how many they already closed). The chips double as a filter —
  // tap a judge to see only their calls. Derived at render (no sync effect):
  // a stale selection (judge deleted / every call reassigned) silently reads
  // as "all" while the raw state stays dormant, mirroring the venue filter.
  // (The per-judge aggregation itself, loadRows, is a useMemo above the
  // early returns; these plain derivations are safe here.)
  const unassignedCount = open.filter((c) => !c.assignee).length;
  const effectiveFilter =
    assigneeFilter === "all"
      ? "all"
      : assigneeFilter === "unassigned"
        ? unassignedCount > 0
          ? "unassigned"
          : "all"
        : loadRows.some(([name]) => name === assigneeFilter)
          ? assigneeFilter
          : "all";
  const visibleCalls =
    effectiveFilter === "all"
      ? open
      : effectiveFilter === "unassigned"
        ? open.filter((c) => !c.assignee)
        : open.filter((c) => c.assignee === effectiveFilter);
  const filterActive = effectiveFilter !== "all";

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <Card>
        <CardHeader className="p-4 sm:p-6 sm:pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <BellRing className="size-4 text-primary" aria-hidden />
              {t("judges.title")}
              {open.length > 0 && (
                <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-amber-500/90 px-1.5 text-[11px] font-semibold text-amber-950">
                  {open.length}
                </span>
              )}
            </CardTitle>
            {/* SLA summary: how long the longest-waiting table has been sitting
                unhelped — the number a busy organizer actually triages by. */}
            {open.length > 0 &&
              (() => {
                const oldest = open.reduce(
                  (a, c) => (new Date(c.createdAt).getTime() < new Date(a.createdAt).getTime() ? c : a),
                  open[0]
                );
                const w = Date.now() - new Date(oldest.createdAt).getTime();
                const urgent = w >= urgentMs;
                const warn = !urgent && w >= warnMs;
                return (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums",
                      urgent
                        ? "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
                        : warn
                          ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
                          : "border-border bg-muted text-muted-foreground"
                    )}
                    title={urgent ? t("judges.slaUrgentTitle", { n: Math.round(urgentMs / 60_000) }) : warn ? t("judges.slaWarnTitle", { n: Math.round(warnMs / 60_000) }) : undefined}
                    aria-label={t("judges.oldestWaitingAria", { time: formatWait(oldest.createdAt) })}
                  >
                    <Clock className="size-3" aria-hidden />
                    {t("judges.oldestWaiting", { time: formatWait(oldest.createdAt) })}
                  </span>
                );
              })()}
            <div className="flex items-center gap-1">
              <span className="hidden text-xs text-muted-foreground sm:inline">{t("judges.autoRefresh")}</span>
              <Button
                variant="ghost"
                size="icon"
                className="size-9 text-muted-foreground hover:text-foreground"
                onClick={toggleSound}
                aria-label={soundOn ? t("judges.soundOn") : t("judges.soundOff")}
                aria-pressed={soundOn}
                title={soundOn ? t("judges.soundOn") : t("judges.soundOff")}
              >
                {soundOn ? <Volume2 className="size-4" aria-hidden /> : <VolumeX className="size-4" aria-hidden />}
              </Button>
              {authority === "organizer" && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-9 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={handleExport}
                  disabled={exporting}
                  aria-label={t("judges.exportCsvAria")}
                >
                  {exporting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Download className="size-3.5" aria-hidden />}
                  {t("judges.exportCsv")}
                </Button>
              )}
            </div>
          </div>
          {/* Who is working the queue — verified staff identity first, typed
              name as the no-accounts fallback. */}
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-2">
            {identity ? (
              <>
                <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                  <BadgeCheck className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{identity.name}</span>
                  <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide opacity-80">
                    {identity.role === "ORGANIZER" ? t("staff.roleOrganizer") : t("staff.roleJudge")}
                  </span>
                </span>
                <span className="hidden text-[11px] text-muted-foreground sm:inline">{t("staff.signedInNote")}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="ms-auto min-h-9 gap-1.5 px-2 text-xs text-muted-foreground"
                  onClick={() => staffIdentity.signOut.mutate()}
                  disabled={staffIdentity.signOut.isPending}
                >
                  <X className="size-3.5" aria-hidden />
                  {t("staff.signOutShort")}
                </Button>
              </>
            ) : (
              <>
                <UserRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <label className="sr-only" htmlFor="staff-name-input">
                  {t("judges.staffWhoAria")}
                </label>
                <Input
                  id="staff-name-input"
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  placeholder={t("judges.staffWhoPh")}
                  aria-label={t("judges.staffWhoAria")}
                  maxLength={40}
                  className="h-8 min-w-32 flex-1 border-0 bg-transparent text-sm shadow-none focus-visible:ring-1"
                />
                {staffName && (
                  <span className="hidden shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary sm:inline-flex">
                    <Check className="size-3" aria-hidden />
                    {staffName}
                  </span>
                )}
                {hasStaffAccounts && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="ms-auto min-h-9 gap-1.5 px-2 text-xs"
                    onClick={() => setSignInOpen(true)}
                  >
                    <UserCog className="size-3.5" aria-hidden />
                    {t("staff.signInShort")}
                  </Button>
                )}
              </>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3 p-4 sm:p-6">
          {/* Assignee load strip (round 38): open counts per judge, tap to
              filter. Only with calls on the board — an empty queue needs no
              triage chrome. Hidden entirely behind the empty state. */}
          {open.length > 0 && (
            <div
              role="group"
              aria-label={t("judges.loadAria")}
              className="flex flex-wrap items-center gap-1.5"
            >
              <span className="me-1 inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <Users className="size-3.5" aria-hidden />
                {t("judges.loadLabel")}
              </span>
              <button
                type="button"
                onClick={() => setAssigneeFilter("all")}
                aria-pressed={effectiveFilter === "all"}
                className={cn(
                  "inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors",
                  effectiveFilter === "all"
                    ? "border-primary/60 bg-primary/10 font-semibold text-primary"
                    : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                {t("judges.loadAll", { count: open.length })}
              </button>
              {unassignedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setAssigneeFilter("unassigned")}
                  aria-pressed={effectiveFilter === "unassigned"}
                  className={cn(
                    "inline-flex h-8 items-center gap-1 rounded-full border px-3 text-xs font-medium transition-colors",
                    effectiveFilter === "unassigned"
                      ? "border-primary/60 bg-primary/10 font-semibold text-primary"
                      : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  <UserRound className="size-3" aria-hidden />
                  {t("judges.loadUnassigned", { count: unassignedCount })}
                </button>
              )}
              {loadRows.map(([name, load]) => {
                const active = effectiveFilter === name;
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setAssigneeFilter(name)}
                    aria-pressed={active}
                    aria-label={t("judges.loadChipAria", { name, open: load.open, resolved: load.resolved })}
                    title={t("judges.loadChipTitle", { open: load.open, resolved: load.resolved })}
                    className={cn(
                      "inline-flex h-8 max-w-44 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
                      active
                        ? "border-primary/60 bg-primary/10 font-semibold text-primary"
                        : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    {load.verified && <BadgeCheck className="size-3 shrink-0" aria-hidden />}
                    <span className="truncate">{name}</span>
                    <span
                      className={cn(
                        "inline-flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums",
                        active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                      )}
                    >
                      {load.open}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {open.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center">
              <BellOff className="size-8 text-muted-foreground" aria-hidden />
              <p className="font-medium">{t("judges.empty")}</p>
              <p className="max-w-sm text-sm text-muted-foreground">{t("judges.emptyHint")}</p>
            </div>
          ) : (
            <>
              {filterActive && visibleCalls.length === 0 && (
                // The queue moved under the filter (everything resolved or
                // reassigned between polls) — say so instead of an empty list.
                <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                  {t("judges.loadEmpty")}
                </p>
              )}
              <ul className="space-y-2.5" aria-label={t("judges.queueAria")}>
                {visibleCalls.map((call, idx) => (
                  <OpenCallCard
                    key={call.id}
                    call={call}
                    idx={idx}
                    staffName={staffName}
                    identity={identity}
                    authority={authority}
                    actions={actions}
                    warnMs={warnMs}
                    urgentMs={urgentMs}
                    onDismiss={() => setDismissTarget(call)}
                  />
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>

      {/* Sidebar: staff management (organizer) + resolved history */}
      <div className="space-y-4">
        {authority === "organizer" && <StaffTeamBlock event={event} />}

        {/* Resolved history */}
        <Card className="h-fit">
        <CardHeader className="p-4 sm:p-6 sm:pb-2">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-start"
            aria-expanded={historyOpen}
          >
            <CardTitle className="flex items-center gap-2 text-base">
              <History className="size-4 text-muted-foreground" aria-hidden />
              {t("judges.resolved")}
              <span className="text-sm font-normal text-muted-foreground">({data.counts.resolved})</span>
            </CardTitle>
            <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", historyOpen && "rotate-180")} aria-hidden />
          </button>
        </CardHeader>
        {historyOpen && (
          <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
            {data.resolved.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                {t("judges.nothingResolved")}
              </p>
            ) : (
              <>
                {/* R107: resolved queue scrolls on its own — focusable named region. */}
                <ScrollRegion className="max-h-72 overflow-y-auto scroll-slim pe-1" label={t("judges.resolvedAria")}>
                  <ul className="space-y-2">
                    {data.resolved.map((call) => (
                      <ResolvedCallRow
                        key={call.id}
                        call={call}
                        authority={authority}
                        actions={actions}
                        onDismiss={() => setDismissTarget(call)}
                      />
                    ))}
                  </ul>
                </ScrollRegion>
                {/* UX audit R90: the server caps the resolved list at 20 —
                    the header count shows the true total, so say what the
                    list is actually showing or the audit trail looks
                    complete when it isn't. */}
                {data.counts.resolved > data.resolved.length && (
                  <p className="mt-2 text-center text-xs text-muted-foreground">
                    {t("judges.resolvedCapped", { shown: data.resolved.length, total: data.counts.resolved })}
                  </p>
                )}
              </>
            )}
          </CardContent>
        )}
        </Card>
      </div>

      <StaffSignInDialog event={event} open={signInOpen} onOpenChange={setSignInOpen} />

      <AlertDialog open={!!dismissTarget} onOpenChange={(o) => !o && setDismissTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("judges.dismissTitle", { n: dismissTarget?.tableNumber ?? 0 })}</AlertDialogTitle>
            <AlertDialogDescription>
              {dismissTarget && dismissTarget.noteCount > 0
                ? `${t("judges.dismissDesc")} ${t("judges.dismissWithNotes", { n: dismissTarget.noteCount })}`
                : t("judges.dismissDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t("judges.keepIt")}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11 bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                if (dismissTarget) actions.dismiss.mutate(dismissTarget.id);
                setDismissTarget(null);
              }}
            >
              {t("judges.dismissAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ---------- Open call card (claim + notes thread) ----------

function OpenCallCard({
  call,
  idx,
  staffName,
  identity,
  authority,
  actions,
  warnMs,
  urgentMs,
  onDismiss,
}: {
  call: ApiJudgeCall;
  idx: number;
  staffName: string;
  identity: StaffIdentity | null;
  authority: "organizer" | "staff";
  actions: ReturnType<typeof useJudgeCallActions>;
  /** Per-event escalation thresholds (ms) from the event's rules. */
  warnMs: number;
  urgentMs: number;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const [threadOpen, setThreadOpen] = useState(false);
  const whoAmI = identity ? identity.name : staffName;
  const mine = !!call.assignee && !!whoAmI && call.assignee === whoAmI;
  const canClaim = !!whoAmI;
  // Urgent SLA re-colors the row's ping dot (rose) — the same signal the
  // wait badge carries, visible even when the badge line wraps away.
  const urgentWait = Date.now() - new Date(call.createdAt).getTime() >= urgentMs;

  return (
    <motion.li
      initial={{ opacity: 0, x: -8 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.25, delay: Math.min(idx * 0.05, 0.3) }}
      className={cn(
        "rounded-xl border p-3.5 transition-colors",
        mine
          ? "border-primary/50 bg-primary/5 dark:bg-primary/10"
          : "border-amber-300/70 bg-amber-50/60 dark:border-amber-800/70 dark:bg-amber-950/20"
      )}
    >
      <div className="flex items-center gap-3">
        <span
          className={cn(
            "relative flex size-10 shrink-0 items-center justify-center rounded-lg",
            mine
              ? "bg-primary/15 text-primary"
              : urgentWait
                ? "bg-rose-500/15 text-rose-700 dark:text-rose-400"
                : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
          )}
          aria-hidden
        >
          {mine ? <UserRound className="size-5" /> : <BellRing className="size-5" />}
          <span className="absolute -right-0.5 -top-0.5 flex size-2.5">
            <span
              className={cn(
                "absolute inline-flex h-full w-full animate-ping rounded-full opacity-60",
                mine ? "bg-primary" : urgentWait ? "bg-rose-500" : "bg-amber-500"
              )}
            />
            <span
              className={cn(
                "relative inline-flex size-2.5 rounded-full",
                mine ? "bg-primary" : urgentWait ? "bg-rose-600" : "bg-amber-600"
              )}
            />
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {t("judges.tableN", { n: call.tableNumber })}
            <span className="ms-2 text-xs font-normal text-muted-foreground">{t("judges.roundN", { n: call.round })}</span>
          </p>
          {call.message ? (
            <p className="mt-0.5 flex items-start gap-1 text-sm text-muted-foreground">
              <MessageSquareText className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span className="line-clamp-2">{call.message}</span>
            </p>
          ) : (
            <p className="mt-0.5 text-sm italic text-muted-foreground">{t("judges.noReason")}</p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <WaitBadge createdAt={call.createdAt} mine={mine} warnMs={warnMs} urgentMs={urgentMs} />
            {call.assignee ? (
              <AssigneeChip name={call.assignee} verified={call.assigneeVerified} mine={mine} />
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-dashed px-2 py-0.5 text-[11px] text-muted-foreground">
                <UserRound className="size-3" aria-hidden />
                {t("judges.unassigned")}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
          {/* Claim / Release */}
          {call.assignee ? (
            <Button
              variant="outline"
              className="min-h-11 gap-1.5"
              onClick={() => actions.assign.mutate({ callId: call.id, assignee: null })}
              disabled={actions.assign.isPending}
              aria-label={t("judges.releaseAria", { n: call.tableNumber })}
            >
              {actions.assign.isPending && actions.assign.variables?.callId === call.id ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <X className="size-4" aria-hidden />
              )}
              {t("judges.release")}
            </Button>
          ) : (
            <Button
              variant="outline"
              className="min-h-11 gap-1.5 border-primary/40 text-primary hover:bg-primary/10 hover:text-primary"
              onClick={() => (whoAmI ? actions.assign.mutate({ callId: call.id, assignee: whoAmI }) : undefined)}
              disabled={actions.assign.isPending || !canClaim}
              aria-label={whoAmI ? t("judges.claimAria", { n: call.tableNumber, name: whoAmI }) : undefined}
              title={whoAmI ? undefined : t("judges.needName")}
            >
              {actions.assign.isPending && actions.assign.variables?.callId === call.id ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <UserRound className="size-4" aria-hidden />
              )}
              {t("judges.claim")}
            </Button>
          )}
          <Button
            className="min-h-11 gap-1.5"
            onClick={() => actions.resolve.mutate(call.id)}
            disabled={actions.resolve.isPending}
          >
            {actions.resolve.isPending && actions.resolve.variables === call.id ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <CheckCheck className="size-4" aria-hidden />
            )}
            {t("judges.resolve")}
          </Button>
          {authority === "organizer" && (
            <Button
              variant="outline"
              className="min-h-11 gap-1.5 text-muted-foreground hover:text-destructive"
              onClick={onDismiss}
              aria-label={t("judges.dismissAria", { n: call.tableNumber })}
            >
              <Trash2 className="size-4" aria-hidden />
              <span className="sr-only sm:not-sr-only">{t("judges.dismiss")}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Notes thread toggle */}
      <button
        type="button"
        onClick={() => setThreadOpen((v) => !v)}
        className="mt-2 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        aria-expanded={threadOpen}
        aria-label={t("judges.notesAria", { n: call.tableNumber })}
      >
        <StickyNote className="size-3.5" aria-hidden />
        {t("judges.notesN", { n: call.noteCount })}
        <ChevronDown className={cn("size-3.5 transition-transform", threadOpen && "rotate-180")} aria-hidden />
      </button>
      {threadOpen && <NotesThread callId={call.id} author={whoAmI} />}
    </motion.li>
  );
}

// ---------- Resolved history row (expandable read-only thread) ----------

function ResolvedCallRow({
  call,
  authority,
  actions,
  onDismiss,
}: {
  call: ApiJudgeCall;
  authority: "organizer" | "staff";
  actions: ReturnType<typeof useJudgeCallActions>;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const [threadOpen, setThreadOpen] = useState(false);
  const took =
    call.resolvedAt && call.createdAt
      ? formatDuration(new Date(call.resolvedAt).getTime() - new Date(call.createdAt).getTime())
      : null;

  return (
    <li className="rounded-lg border p-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <Check className="size-3.5 text-emerald-600" aria-hidden />
          {t("judges.tableN", { n: call.tableNumber })}
        </p>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-9 text-muted-foreground hover:text-foreground"
            aria-label={t("judges.reopenAria", { n: call.tableNumber })}
            onClick={() => actions.reopen.mutate(call.id)}
            disabled={actions.reopen.isPending}
          >
            <Undo2 className="size-3.5" aria-hidden />
          </Button>
          {authority === "organizer" && (
            <Button
              variant="ghost"
              size="icon"
              className="size-9 text-muted-foreground hover:text-destructive"
              aria-label={t("judges.deleteAria", { n: call.tableNumber })}
              onClick={onDismiss}
            >
              <Trash2 className="size-3.5" aria-hidden />
            </Button>
          )}
        </div>
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {t("judges.resolvedAt", {
          time: call.resolvedAt ? relativeTime(call.resolvedAt, t) : "—",
        })}
        {/* The honest metric: how long the table actually waited. */}
        {took ? ` · ${t("judges.resolutionTime", { time: took })}` : ""}
        {call.message ? ` · ${call.message}` : ""}
      </p>
      {(call.assignee || call.noteCount > 0) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {call.assignee && <AssigneeChip name={call.assignee} verified={call.assigneeVerified} mine={false} compact />}
          {call.noteCount > 0 && <NoteCountChip count={call.noteCount} />}
        </div>
      )}
      {/* The audit trail survives resolution: expand to read what was
          decided. Read-only on purpose — reopen the call to continue it. */}
      <button
        type="button"
        onClick={() => setThreadOpen((v) => !v)}
        className="mt-1.5 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        aria-expanded={threadOpen}
        aria-label={t("judges.notesViewAria", { n: call.tableNumber })}
      >
        <StickyNote className="size-3.5" aria-hidden />
        {t("judges.notesN", { n: call.noteCount })}
        <ChevronDown className={cn("size-3.5 transition-transform", threadOpen && "rotate-180")} aria-hidden />
      </button>
      {threadOpen && <NotesThread callId={call.id} author={null} readOnly />}
    </li>
  );
}

// ---------- Notes thread ----------

function NotesThread({ callId, author, readOnly = false }: { callId: string; author: string | null; readOnly?: boolean }) {
  const { t } = useI18n();
  const { data, isLoading, isError, refetch } = useJudgeNotes(callId);
  const noteActions = useJudgeNoteActions(callId);
  const [draft, setDraft] = useState("");

  const canPost = !readOnly && !!author && draft.trim().length > 0;

  const post = () => {
    if (!canPost) return;
    noteActions.add.mutate(
      { author: author as string, text: draft.trim() },
      { onSuccess: () => setDraft("") }
    );
  };

  return (
    <div className="mt-2 rounded-lg border bg-background/60 p-2.5" aria-label={t("judges.notesAria")}>
      {isLoading ? (
        <div className="space-y-1.5">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-3/4" />
        </div>
      ) : isError || !data ? (
        <p className="py-2 text-center text-xs text-muted-foreground">
          {t("common.unknownError")}{" "}
          <button type="button" className="underline" onClick={() => refetch()}>
            ↻
          </button>
        </p>
      ) : data.notes.length === 0 ? (
        <p className="flex items-center gap-1.5 py-1 text-xs italic text-muted-foreground">
          <StickyNote className="size-3.5" aria-hidden />
          {t("judges.notesEmpty")}
        </p>
      ) : (
        // R107: the notes list was an unnamed scroll area — now a focusable named region.
        <ScrollRegion className="max-h-48 overflow-y-auto scroll-slim pe-1" label={t("judges.notesListAria")}>
          <ul className="space-y-2">
            {data.notes.map((note) => (
              <NoteRow key={note.id} note={note} onDelete={() => noteActions.remove.mutate(note.id)} pending={noteActions.remove.isPending} />
            ))}
          </ul>
        </ScrollRegion>
      )}

      {/* Composer — resolved calls are read-only (reopen to continue). */}
      {readOnly ? (
        <p className="mt-2 flex items-center gap-1.5 border-t pt-2 text-[11px] italic text-muted-foreground">
          <Check className="size-3.5 shrink-0 text-emerald-600" aria-hidden />
          {t("judges.notesReadOnly")}
        </p>
      ) : (
        <div className="mt-2 border-t pt-2">
          {!author ? (
            <p className="flex items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1.5 text-xs text-muted-foreground">
              <UserRound className="size-3.5 shrink-0" aria-hidden />
              {t("judges.needName")}
            </p>
          ) : (
            <>
              <label className="sr-only" htmlFor={`note-draft-${callId}`}>
                {t("judges.notesAdd")}
              </label>
              <Textarea
                id={`note-draft-${callId}`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={t("judges.notesPh")}
                rows={2}
                maxLength={500}
                className="min-h-11 resize-none text-sm"
              />
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {author} · {draft.length}/500
                </span>
                <Button
                  size="sm"
                  className="min-h-9 gap-1.5"
                  onClick={post}
                  disabled={!canPost || noteActions.add.isPending}
                >
                  {noteActions.add.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <MessageSquarePlus className="size-3.5" aria-hidden />
                  )}
                  {t("judges.notesPost")}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function NoteRow({ note, onDelete, pending }: { note: ApiJudgeNote; onDelete: () => void; pending: boolean }) {
  const { t } = useI18n();
  const initial = note.author.trim().charAt(0).toUpperCase() || "?";
  // Two-step inline confirm: the first tap arms the button ("Confirm?"),
  // the second deletes. Auto-disarms after ~3.5s or on blur — protection
  // against fat-fingered trash taps without a full dialog for one line of
  // text. (Organizer feedback pattern: destructive ≠ single click.)
  const [armed, setArmed] = useState(false);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function disarm() {
    if (armTimer.current) clearTimeout(armTimer.current);
    armTimer.current = null;
    setArmed(false);
  }

  function handleDeleteClick() {
    if (!armed) {
      setArmed(true);
      if (armTimer.current) clearTimeout(armTimer.current);
      armTimer.current = setTimeout(disarm, 3500);
      return;
    }
    disarm();
    onDelete();
  }

  return (
    <li className="flex items-start gap-2">
      <span
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground"
        aria-hidden
      >
        {initial}
      </span>
      <div className="min-w-0 flex-1 rounded-md bg-muted/50 px-2.5 py-1.5">
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="inline-flex items-center gap-1 text-xs font-semibold">
            {note.author}
            {note.authorVerified && (
              <BadgeCheck
                className="size-3.5 text-emerald-600 dark:text-emerald-400"
                aria-label={t("staff.verifiedAria")}
              />
            )}
          </span>
          <span className="text-[10px] tabular-nums text-muted-foreground">{relativeTime(note.createdAt, t)}</span>
        </p>
        <p className="mt-0.5 whitespace-pre-wrap break-words text-sm">{note.text}</p>
      </div>
      {armed ? (
        <Button
          variant="destructive"
          size="sm"
          className="h-9 shrink-0 px-2.5 text-xs"
          onClick={handleDeleteClick}
          onBlur={disarm}
          disabled={pending}
          aria-label={t("judges.notesConfirmDeleteAria", { author: note.author })}
        >
          {pending ? <Loader2 className="size-3 animate-spin" aria-hidden /> : t("judges.notesConfirmDelete")}
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="icon"
          className="size-9 shrink-0 text-muted-foreground hover:text-destructive"
          onClick={handleDeleteClick}
          disabled={pending}
          aria-label={t("judges.notesDeleteAria", { author: note.author })}
        >
          <Trash2 className="size-3.5" aria-hidden />
        </Button>
      )}
    </li>
  );
}

// ---------- Small shared chips ----------

function AssigneeChip({
  name,
  verified,
  mine,
  compact = false,
}: {
  name: string;
  verified: boolean;
  mine: boolean;
  compact?: boolean;
}) {
  const { t } = useI18n();
  return (
    <span
      className={cn(
        "inline-flex max-w-40 items-center gap-1 truncate rounded-full px-2 py-0.5 text-[11px] font-medium",
        mine ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
        compact && "px-1.5"
      )}
      title={verified ? t("staff.verifiedClaim", { name }) : name}
    >
      {verified ? (
        <BadgeCheck className={cn("shrink-0 text-emerald-600 dark:text-emerald-400", compact ? "size-3" : "size-3.5")} aria-hidden />
      ) : (
        <UserRound className={cn("shrink-0", compact ? "size-2.5" : "size-3")} aria-hidden />
      )}
      <span className="truncate">{mine ? t("judges.claimedBy", { name }) : name}</span>
    </span>
  );
}

function NoteCountChip({ count }: { count: number }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
      <StickyNote className="size-2.5" aria-hidden />
      {t("judges.notesN", { n: count })}
    </span>
  );
}

/** SLA thresholds now come from the event's rules (round 37) — the rules
 *  dialog tunes warn/urgent per event; these defaults only back old callers.
 *  Tuned for table-game pacing — players sit idle while a judge walks over. */
const WAIT_WARN_MS = 3 * 60_000;
const WAIT_URGENT_MS = 8 * 60_000;

/** The elapsed-wait line of an open call, escalated by SLA level: quiet when
 *  fresh, amber past the warn threshold, rose + pulsing past urgent. The
 *  parent tab's 15s tick re-renders this, so level and clock stay honest. */
function WaitBadge({
  createdAt,
  mine,
  warnMs = WAIT_WARN_MS,
  urgentMs = WAIT_URGENT_MS,
}: {
  createdAt: string;
  mine: boolean;
  warnMs?: number;
  urgentMs?: number;
}) {
  const { t } = useI18n();
  const w = Date.now() - new Date(createdAt).getTime();
  const urgent = w >= urgentMs;
  const warn = !urgent && w >= warnMs;
  return (
    <p
      className={cn(
        "inline-flex items-center gap-1 rounded px-1 text-xs font-medium tabular-nums",
        urgent
          ? "bg-rose-100 font-semibold text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
          : warn
            ? "font-semibold text-amber-700 dark:text-amber-400"
            : mine
              ? "text-primary"
              : "text-muted-foreground"
      )}
      title={urgent ? t("judges.slaUrgentTitle", { n: Math.round(urgentMs / 60_000) }) : warn ? t("judges.slaWarnTitle", { n: Math.round(warnMs / 60_000) }) : undefined}
    >
      {urgent && <span className="size-1.5 animate-pulse rounded-full bg-rose-500" aria-hidden />}
      <Clock className="size-3" aria-hidden />
      {t("judges.waiting", { time: formatWait(createdAt) })}
      {urgent && <span className="sr-only">{t("judges.slaUrgentAria")}</span>}
    </p>
  );
}

function formatWait(iso: string): string {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** Fixed-span duration (a call's resolution time) — unlike formatWait, this
 *  never changes while you look at it. */
function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

// ---------- New-call chime ----------

// The rising two-tone "table called" chime moved to @/lib/sound (round 33) —
// the venue screen's result arpeggio shares the same lazy AudioContext.

type TFn = ReturnType<typeof useI18n>["t"];

function relativeTime(iso: string, t: TFn): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return t("judges.justNow");
  if (minutes < 60) return t("judges.mAgo", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("judges.hAgo", { n: hours });
  return t("judges.dAgo", { n: Math.floor(hours / 24) });
}
