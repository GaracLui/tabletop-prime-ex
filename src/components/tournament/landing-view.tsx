"use client";

// Landing: hero, stats strip, event grid (keyboard-accessible cards — audit U4),
// create-event dialog with proper <label htmlFor> (audit U5), destructive
// delete behind AlertDialog (audit U6).

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowRight,
  BookOpen,
  Bookmark,
  CalendarPlus,
  Check,
  Copy,
  CopyPlus,
  Flag,
  Gamepad2,
  HardDrive,
  Layers,
  Loader2,
  Lock,
  LockKeyhole,
  Globe2,
  MonitorSpeaker,
  MoreVertical,
  Play,
  RefreshCw,
  Save,
  Search,
  SearchX,
  ShieldCheck,
  Sparkles,
  Swords,
  Ticket,
  Timer,
  Trash2,
  Trophy,
  UserRound,
  Users,
  UsersRound,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { EventStatusBadge } from "@/components/tournament/status-badges";
import { RecoveryEntryRow } from "@/components/tournament/recovery-key";
import { OrganizerAccountEntry } from "@/components/tournament/organizer-account";
import { copyText } from "@/lib/clipboard";
import { EventBanner } from "@/components/tournament/event-banner";
import { LandingSkeleton } from "@/components/tournament/skeletons";
import { ErrorState } from "@/components/tournament/error-state";
import { useCreateEvent, useDeleteEvent, useEvents } from "@/hooks/use-tournament";
import { useI18n, type TKey } from "@/lib/i18n";
import { addPlayers, getEvent, resolveEventByCode } from "@/lib/tournament/client";
import type { ApiError, ApiEventDetail, ApiEventSummary } from "@/lib/tournament/client";
import {
  deleteUserPreset,
  loadUserPresets,
  saveUserPreset,
  type UserPreset,
} from "@/lib/tournament/user-presets";
import type { ScoringRules } from "@/lib/tournament/types";
import { DEFAULT_JUDGE_SLA, parseJudgeSla } from "@/lib/tournament/types";
import { cn } from "@/lib/utils";

type StatusFilter = "all" | "running" | "draft" | "finished";
type SortKey = "newest" | "name" | "players";

/** Join-by-code lifecycle: idle → loading → (open) | inline error states. */
type JoinState =
  | { kind: "idle" }
  | { kind: "loading"; code: string }
  | { kind: "invalid" }
  | { kind: "notfound"; code: string }
  | { kind: "error"; message: string };

const FILTER_LABEL_KEY: Record<StatusFilter, TKey> = {
  all: "landing.filterAll",
  running: "landing.filterRunning",
  draft: "landing.filterDraft",
  finished: "landing.filterFinished",
};

// Recent join codes — device-persisted (like every other pref here), capped,
// self-validating on load: a stale/tampered entry never reaches the UI.
const RECENT_CODES_KEY = "ttp.recentJoinCodes";
const RECENT_CODES_MAX = 4;

function loadRecentCodes(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_CODES_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list
      .filter((c): c is string => typeof c === "string" && /^[A-Z0-9]{4,10}$/.test(c))
      .slice(0, RECENT_CODES_MAX);
  } catch {
    return [];
  }
}

function saveRecentCodes(codes: string[]) {
  try {
    window.localStorage.setItem(RECENT_CODES_KEY, JSON.stringify(codes.slice(0, RECENT_CODES_MAX)));
  } catch {
    // Storage unavailable (private mode, quota) — memory-only for the session.
  }
}

export function LandingView({ onOpenEvent }: { onOpenEvent: (id: string) => void }) {
  const { t } = useI18n();
  const { data: events, isLoading, isError, error, refetch, isRefetching } = useEvents();
  const [createOpen, setCreateOpen] = useState(false);
  const [duplicateSource, setDuplicateSource] = useState<ApiEventSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApiEventSummary | null>(null);
  const [deletePasscode, setDeletePasscode] = useState("");
  const [demoLoading, setDemoLoading] = useState(false);
  // Finder bar — pure client-side filtering (the device list is small;
  // zero extra requests). Search spans name + game + code.
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<SortKey>("newest");
  // Join by code (hero): local list lookup first, then the lightweight
  // resolve endpoint; the workspace's authority model takes over after.
  const [joinCode, setJoinCode] = useState("");
  const [joinState, setJoinState] = useState<JoinState>({ kind: "idle" });
  // Recent codes: loaded after mount (SSR renders [] — no hydration mismatch).
  const [recentCodes, setRecentCodes] = useState<string[]>([]);
  useEffect(() => {
    setRecentCodes(loadRecentCodes());
  }, []);

  const createEvent = useCreateEvent((id) => {
    setCreateOpen(false);
    setDuplicateSource(null);
    onOpenEvent(id);
  });
  const deleteEvent = useDeleteEvent();

  const totalPlayers = (events ?? []).reduce((sum, e) => sum + e.playerCount, 0);
  const running = (events ?? []).filter((e) => e.status === "ACTIVE" || e.status === "CHECK_IN").length;

  // Per-chip counts for the finder (language-neutral number pills).
  const statusCounts = useMemo(() => {
    const list = events ?? [];
    return {
      all: list.length,
      running: list.filter((e) => e.status === "ACTIVE" || e.status === "CHECK_IN").length,
      draft: list.filter((e) => e.status === "DRAFT").length,
      finished: list.filter((e) => e.status === "FINISHED").length,
    } as Record<StatusFilter, number>;
  }, [events]);

  // Exact code match in the finder: a search that IS a valid code and belongs
  // to a listed event pins a highlight (ring + chip) on that card and scrolls
  // it into view — searching by code finds the card, not just the list.
  const normalizedQuery = query.trim().toUpperCase();
  const codeMatchId = useMemo(() => {
    if (!/^[A-Z0-9]{4,10}$/.test(normalizedQuery)) return null;
    return (events ?? []).find((e) => e.eventCode === normalizedQuery)?.id ?? null;
  }, [events, normalizedQuery]);

  useEffect(() => {
    if (!codeMatchId) return;
    // R111 motion guide: programmatic scroll honors prefers-reduced-motion
    // (same idiom as the venue dot scroller in share-view).
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(`event-card-${codeMatchId}`)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  }, [codeMatchId]);

  const filtersActive = query.trim() !== "" || statusFilter !== "all";
  const filteredEvents = useMemo(() => {
    if (!events) return [];
    const q = query.trim().toLowerCase();
    const list = events.filter((e) => {
      if (statusFilter === "running" && e.status !== "ACTIVE" && e.status !== "CHECK_IN") return false;
      if (statusFilter === "draft" && e.status !== "DRAFT") return false;
      if (statusFilter === "finished" && e.status !== "FINISHED") return false;
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.gameName.toLowerCase().includes(q) ||
        e.eventCode.toLowerCase().includes(q)
      );
    });
    if (sort === "name") return list.toSorted((a, b) => a.name.localeCompare(b.name));
    if (sort === "players") return list.toSorted((a, b) => b.playerCount - a.playerCount);
    // "newest" keeps the API's createdAt-desc order.
    return list;
  }, [events, query, statusFilter, sort]);

  function clearFilters() {
    setQuery("");
    setStatusFilter("all");
  }

  function handleJoinInput(value: string) {
    setJoinCode(value.toUpperCase());
    // Typing always clears the previous inline result/error.
    if (joinState.kind !== "idle" && joinState.kind !== "loading") setJoinState({ kind: "idle" });
  }

  // R70 UX sweep — desktop-only autofocus: on a laptop the join code is the
  // fastest path back into an event, so the field is ready to type. Phones
  // keep the keyboard closed until tapped (an instant keyboard on load is
  // hostile to first-time visitors who came to look around).
  const joinInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (window.matchMedia("(min-width: 640px)").matches) joinInputRef.current?.focus();
  }, []);

  async function runJoin(code: string) {
    if (joinState.kind === "loading") return;
    if (!/^[A-Z0-9]{4,10}$/.test(code)) {
      setJoinState({ kind: "invalid" });
      return;
    }
    // Local list first — zero network when the event is already on this device.
    const local = events?.find((ev) => ev.eventCode === code);
    if (local) {
      setJoinState({ kind: "idle" });
      rememberCode(code);
      onOpenEvent(local.id);
      return;
    }
    setJoinState({ kind: "loading", code });
    try {
      const resolved = await resolveEventByCode(code);
      setJoinState({ kind: "idle" });
      rememberCode(code);
      onOpenEvent(resolved.id);
    } catch (err) {
      if ((err as ApiError)?.status === 404) {
        setJoinState({ kind: "notfound", code });
        // The resolve endpoint is the truth: a 404 means the code is gone
        // (or never existed) — prune it from the recent list instead of
        // leaving a permanently dead one-tap chip around.
        const next = loadRecentCodes().filter((c) => c !== code);
        saveRecentCodes(next);
        setRecentCodes(next);
      } else {
        setJoinState({ kind: "error", message: err instanceof Error ? err.message : t("common.unknownError") });
      }
    }
  }

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    await runJoin(joinCode.trim().toUpperCase());
  }

  // Recent-code chip: fill the input and join in one tap.
  function quickJoin(code: string) {
    setJoinCode(code);
    setJoinState({ kind: "idle" });
    void runJoin(code);
  }

  function rememberCode(code: string) {
    // Storage is written SYNCHRONOUSLY (source of truth): a successful join
    // swaps this view for the workspace in the same tick, and a pending state
    // update on the unmounting landing view would never commit.
    const next = [code, ...loadRecentCodes().filter((c) => c !== code)].slice(0, RECENT_CODES_MAX);
    saveRecentCodes(next);
    setRecentCodes(next);
  }

  function clearRecentCodes() {
    setRecentCodes([]);
    saveRecentCodes([]);
  }

  async function handleDemoEvent() {
    setDemoLoading(true);
    try {
      const event = await createEvent.mutateAsync({
        name: t("landing.demoName"),
        gameName: t("landing.demoGame"),
        description: t("landing.demoDescription"),
        totalRounds: 3,
        minPlayersPerTable: 3,
        maxPlayersPerTable: 4,
      });
      await addPlayers(event.id, { demo: true, count: 12 });
      toast.success(t("landing.demoReady"));
      onOpenEvent(event.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("landing.demoFailed"));
    } finally {
      setDemoLoading(false);
    }
  }

  return (
    <div className="relative space-y-10">
      <div className="hero-dots pointer-events-none absolute inset-x-0 -top-6 h-72" aria-hidden />
      <section
        className="motion-enter relative space-y-5 pt-2"
        style={{ "--motion-dur": "0.35s", "--motion-dy": "12px" } as React.CSSProperties}
      >
        <div className="inline-flex items-center gap-2 rounded-full border bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground">
          <Sparkles className="size-3.5 text-primary" aria-hidden />
          {t("landing.badge")}
        </div>
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          {t("landing.titleTop")}
          <br className="hidden sm:block" />{" "}
          <span className="text-primary">{t("landing.titleAccent")}</span>
        </h1>
        <p className="max-w-2xl text-base text-muted-foreground sm:text-lg">{t("landing.subtitle")}</p>
        <div className="flex flex-wrap items-center gap-3">
          {/* Controlled dialog: serves both "create" and "duplicate" modes.
              Keyed remount on mode change → form state initializes fresh. */}
          <Dialog
            open={createOpen || duplicateSource !== null}
            onOpenChange={(open) => {
              if (!open) {
                setCreateOpen(false);
                setDuplicateSource(null);
              }
            }}
          >
            <Button
              size="lg"
              className="min-h-12 gap-2 px-6 text-base"
              onClick={() => setCreateOpen(true)}
            >
              <CalendarPlus className="size-5" aria-hidden />
              {t("landing.createEvent")}
            </Button>
            {createOpen || duplicateSource !== null ? (
              <CreateEventDialogContent
                pending={createEvent.isPending}
                mode={
                  duplicateSource
                    ? { kind: "duplicate", source: duplicateSource }
                    : { kind: "create" }
                }
                onSubmit={(body) => createEvent.mutate(body)}
                onCancel={() => {
                  setCreateOpen(false);
                  setDuplicateSource(null);
                }}
              />
            ) : null}
          </Dialog>
          <Button size="lg" variant="outline" className="min-h-12 gap-2 px-6 text-base" onClick={handleDemoEvent} disabled={demoLoading}>
            {demoLoading ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Play className="size-5" aria-hidden />}
            {demoLoading ? t("landing.preparingDemo") : t("landing.tryDemo")}
          </Button>

          {/* R74 — the third hero action: first-time visitors get a guide
              before they commit to anything. Quiet link, loud enough.
              R93 — real /help route. */}
          <a
            href="/help"
            data-testid="landing-help"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <BookOpen className="size-4" aria-hidden />
            {t("help.landingCta")}
          </a>

          {/* Join by code — hero tertiary action. Resolves locally first (the
              event may already be on this device), then via the lightweight
              code→event endpoint; the workspace's authority model (organizer /
              staff / lock screen) takes over after the handoff.
              R108 html guide — a find-by-code mechanism gets the native
              <search> landmark (implicit role=search, no ARIA needed). */}
          <search className="w-full max-w-sm rounded-xl border bg-card/80 p-3 lg:w-auto">
            <p className="flex items-center gap-1.5 text-sm font-semibold">
              <Ticket className="size-4 text-primary" aria-hidden />
              {t("landing.joinTitle")}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("landing.joinDesc")}</p>
            <form className="mt-2 flex gap-2" onSubmit={handleJoin}>
              <Input
                id="join-code"
                ref={joinInputRef}
                value={joinCode}
                onChange={(e) => handleJoinInput(e.target.value)}
                placeholder={t("landing.joinPlaceholder")}
                aria-label={t("landing.joinAria")}
                aria-invalid={joinState.kind === "invalid" || joinState.kind === "notfound" || joinState.kind === "error"}
                aria-describedby="join-status"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                maxLength={10}
                className="min-h-11 flex-1 border bg-background font-mono uppercase tracking-[0.18em] sm:w-40 sm:flex-none"
              />
              <Button
                type="submit"
                variant="outline"
                className="min-h-11 gap-1.5 px-4"
                disabled={joinState.kind === "loading"}
              >
                {joinState.kind === "loading" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <ArrowRight className="size-4" aria-hidden />
                )}
                {t("landing.joinAction")}
              </Button>
            </form>
            {/* Inline status — reserved one-line slot so nothing jumps. */}
            <div id="join-status" className="mt-1.5 min-h-4" aria-live="polite">
              {joinState.kind === "loading" && (
                <p className="text-xs text-muted-foreground">{t("landing.joinLookup", { code: joinState.code })}</p>
              )}
              {joinState.kind === "invalid" && <p className="text-xs text-destructive">{t("landing.joinInvalid")}</p>}
              {joinState.kind === "notfound" && (
                <p className="text-xs text-destructive">{t("landing.joinNotFound", { code: joinState.code })}</p>
              )}
              {joinState.kind === "error" && <p className="text-xs text-destructive">{joinState.message}</p>}
            </div>
            {/* Recent codes: the codes this browser joined before — one tap
                re-enters. Cleared explicitly; survives reloads per device. */}
            {recentCodes.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">{t("landing.joinRecent")}</span>
                {recentCodes.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => quickJoin(c)}
                    className="inline-flex min-h-11 items-center rounded-full border bg-background px-3.5 font-mono text-xs tracking-widest text-foreground transition-colors hover:border-primary/50 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {c}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={clearRecentCodes}
                  aria-label={t("landing.joinRecentClear")}
                  className="flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
            )}
          </search>

          {/* R104 — event recovery: the device-key pocket surface. Lives on
              the landing because "Your events" is a device concept, not an
              event concept; the same row is reused in event settings. */}
          <RecoveryEntryRow testIdPrefix="landing" />
        </div>
      </section>

      {/* Stats strip */}
      <section aria-label={t("landing.statsAria")} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard icon={<Trophy className="size-4" />} label={t("landing.statsEvents")} value={events?.length ?? 0} />
        <StatCard icon={<Users className="size-4" />} label={t("landing.statsPlayers")} value={totalPlayers} />
        <StatCard icon={<Play className="size-4" />} label={t("landing.statsRunning")} value={running} />
        <StatCard icon={<Lock className="size-4" />} label={t("landing.statsStates")} value={4} />
      </section>

      {/* Events */}
      <section aria-label={t("landing.yourEventsAria")} className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">{t("landing.eventsTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("landing.eventsHint")}</p>
          </div>
          {/* PROD-002 — the optional organizer account: "Sign in" when
              anonymous, the organizer's name once signed in. Lives exactly
              where the device-scoped list is announced, because the account
              is the listing layer's durable half. */}
          <OrganizerAccountEntry testIdPrefix="landing" />
        </div>
        {/* Ownership privacy note (account layer): the list is device-scoped
            now — say so honestly, once, right where the list lives. */}
        <p className="flex items-start gap-2 rounded-lg border bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
          {t("landing.privacyNote")}
        </p>

        {/* Finder bar — search + status chips + sort. Pure client-side: the
            device list is small, so zero extra requests, instant feedback. */}
        {events && events.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  id="event-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("landing.searchPlaceholder")}
                  aria-label={t("landing.finderSearchLabel")}
                  className="min-h-11 ps-9 pe-9 [&::-webkit-search-cancel-button]:hidden"
                />
                {query !== "" && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label={t("landing.searchClear")}
                    className="absolute right-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                )}
              </div>
              <div
                role="group"
                aria-label={t("landing.filterGroupAria")}
                className="flex flex-wrap items-center gap-0.5 self-start rounded-full border bg-secondary/40 p-1"
              >
                {(["all", "running", "draft", "finished"] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={statusFilter === key}
                    onClick={() => setStatusFilter(key)}
                    className={cn(
                      "flex h-9 items-center rounded-full px-2.5 text-xs font-medium transition-colors sm:px-3",
                      statusFilter === key
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {t(FILTER_LABEL_KEY[key])}
                    {/* Language-neutral count pill (aria-hidden — the chip's
                        accessible name stays the status label). */}
                    <span
                      aria-hidden
                      className={cn(
                        "ms-1.5 inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none",
                        statusFilter === key ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"
                      )}
                    >
                      {statusCounts[key]}
                    </span>
                  </button>
                ))}
              </div>
              <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
                <SelectTrigger aria-label={t("landing.sortLabel")} className="min-h-11 lg:w-52">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="newest">{t("landing.sortNewest")}</SelectItem>
                  <SelectItem value="name">{t("landing.sortName")}</SelectItem>
                  <SelectItem value="players">{t("landing.sortPlayers")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {filtersActive && (
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {t("landing.resultsCount", { shown: filteredEvents.length, total: events.length })}
              </p>
            )}
          </div>
        )}

        {isLoading && <LandingSkeleton />}
        {isError && (
          <ErrorState
            title={t("landing.loadFailed")}
            message={error instanceof Error ? error.message : t("common.unknownError")}
            onRetry={() => refetch()}
            pending={isRefetching}
          />
        )}

        {events && events.length === 0 && (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center gap-3 p-10 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-accent">
                <Gamepad2 className="size-6 text-accent-foreground" aria-hidden />
              </div>
              <p className="font-semibold">{t("landing.noEventsYet")}</p>
              <p className="max-w-sm text-sm text-muted-foreground">{t("landing.noEventsHint")}</p>
              <Button className="mt-2 min-h-11 gap-2" onClick={() => setCreateOpen(true)}>
                <CalendarPlus className="size-4" aria-hidden />
                {t("landing.createFirst")}
              </Button>
            </CardContent>
          </Card>
        )}

        {events && events.length > 0 && (
          filteredEvents.length > 0 ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredEvents.map((event) => (
                <EventCard
                  key={event.id}
                  event={event}
                  codeMatch={event.id === codeMatchId}
                  onOpen={() => onOpenEvent(event.id)}
                  onDuplicate={() => setDuplicateSource(event)}
                  onDelete={() => setDeleteTarget(event)}
                  deletePending={deleteEvent.isPending && deleteEvent.variables?.eventId === event.id}
                />
              ))}
            </div>
          ) : (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center gap-2 p-10 text-center">
                <div className="flex size-12 items-center justify-center rounded-full bg-accent">
                  <SearchX className="size-6 text-accent-foreground" aria-hidden />
                </div>
                <p className="font-semibold">{t("landing.noMatches")}</p>
                <p className="max-w-sm text-sm text-muted-foreground">{t("landing.noMatchesHint")}</p>
                <Button variant="outline" className="mt-2 min-h-11" onClick={clearFilters}>
                  {t("landing.clearFilters")}
                </Button>
              </CardContent>
            </Card>
          )
        )}
      </section>

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeletePasscode("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("landing.deleteTitle", { name: deleteTarget?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("landing.deleteDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          {deleteTarget?.passcodeProtected && (
            <div className="grid gap-1.5">
              <Label htmlFor="delete-passcode">{t("auth.passcodeLabel")}</Label>
              <Input
                id="delete-passcode"
                type="password"
                value={deletePasscode}
                onChange={(e) => setDeletePasscode(e.target.value)}
                autoComplete="off"
                className="min-h-11"
                autoFocus
              />
              <p className="text-xs text-muted-foreground">{t("auth.errors.required")}</p>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t("landing.keepEvent")}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11 bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive"
              disabled={deleteEvent.isPending || (deleteTarget?.passcodeProtected === true && !deletePasscode.trim())}
              onClick={(e) => {
                e.preventDefault(); // keep the dialog open until the server answers
                if (!deleteTarget) return;
                deleteEvent.mutate(
                  {
                    eventId: deleteTarget.id,
                    ...(deleteTarget.passcodeProtected && { passcode: deletePasscode.trim() }),
                  },
                  { onSuccess: () => setDeleteTarget(null) }
                );
              }}
            >
              {deleteEvent.isPending ? (
                <Loader2 className="me-1 size-4 animate-spin" aria-hidden />
              ) : (
                <Trash2 className="me-1 size-4" aria-hidden />
              )}
              {t("landing.deletePermanently")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">{icon}</div>
      <div className="min-w-0">
        <p className="truncate text-xs text-muted-foreground">{label}</p>
        <p className="text-lg font-semibold tabular-nums">{value}</p>
      </div>
    </div>
  );
}

function EventCard({
  event,
  onOpen,
  onDuplicate,
  onDelete,
  deletePending,
  codeMatch = false,
}: {
  event: ApiEventSummary;
  onOpen: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  deletePending: boolean;
  /** Finder searched this card's exact code — pin a warm highlight. */
  codeMatch?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Card
      id={`event-card-${event.id}`}
      className={cn(
        "flex flex-col overflow-hidden pt-0 transition-shadow hover:shadow-md",
        codeMatch && "ring-2 ring-amber-500 ring-offset-2 ring-offset-background shadow-md"
      )}
    >
      <EventBanner eventId={event.id} title={event.name} size="card" className="rounded-none" />
      <CardHeader className="p-4 pb-0 sm:p-6 sm:pb-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <CardTitle className="truncate text-base">{event.name}</CardTitle>
            <p className="truncate text-sm text-muted-foreground">{event.gameName}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <EventStatusBadge status={event.status} />
            {event.passcodeProtected && (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-stone-300 bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold text-stone-700 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
                title={t("landing.passcodeProtected")}
              >
                <LockKeyhole className="size-2.5" aria-hidden />
                {t("landing.passcodeProtected")}
              </span>
            )}
            {/* Finder hit: the search text IS this event's code. */}
            {codeMatch && (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
                title={t("landing.codeMatchTitle")}
              >
                <Ticket className="size-2.5" aria-hidden />
                {t("landing.codeMatchChip")}
              </span>
            )}
            {/* Ownership chips (account layer): owned = tied to THIS device;
                accountOwned = linked to the signed-in organizer's account
                (shows on every signed-in device — PROD-002); unclaimed =
                legacy event still visible to every browser until claimed. */}
            {event.owned && (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                title={t("landing.deviceChipTitle")}
              >
                <HardDrive className="size-2.5" aria-hidden />
                {t("landing.deviceChip")}
              </span>
            )}
            {!event.owned && event.accountOwned && (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                title={t("landing.accountChipTitle")}
              >
                <UserRound className="size-2.5" aria-hidden />
                {t("landing.accountChip")}
              </span>
            )}
            {!event.claimed && (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
                title={t("landing.unclaimedChipTitle")}
              >
                <Globe2 className="size-2.5" aria-hidden />
                {t("landing.unclaimedChip")}
              </span>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex-1 p-4 sm:p-6">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Users className="size-4 shrink-0" aria-hidden />
            <dd>
              {event.playerCount === 1
                ? t("landing.playersOne")
                : t("landing.playersMany", { count: event.playerCount })}
            </dd>
          </div>
          <div className="flex items-center justify-end gap-1.5 text-muted-foreground">
            <Trophy className="size-4 shrink-0" aria-hidden />
            <dd>{t("landing.roundsCount", { current: event.currentRound, total: event.totalRounds })}</dd>
          </div>
        </dl>
        <div className="mt-3 flex items-center gap-2">
          <code className="rounded bg-muted px-2 py-1 font-mono text-xs tracking-widest">{event.eventCode}</code>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t("landing.copyCode", { code: event.eventCode })}
            onClick={async () => {
              const ok = await copyText(event.eventCode);
              if (ok) toast.success(t("landing.codeCopied"));
              else toast.error(t("landing.codeCopyFailed"));
            }}
          >
            <Copy className="size-3.5" aria-hidden />
          </Button>
        </div>
      </CardContent>
      <CardFooter className="gap-2 p-4 pt-0 sm:p-6 sm:pt-0">
        <Button onClick={onOpen} className="min-h-11 flex-1 gap-2">
          <Play className="size-4" aria-hidden />
          {t("landing.openEvent")}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" className="size-11 shrink-0" aria-label={t("landing.moreActions", { name: event.name })}>
              <MoreVertical className="size-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={() => window.open(`/#/share/${event.eventCode}`, "_blank")}
              className="gap-2"
            >
              <MonitorSpeaker className="size-4" aria-hidden />
              {t("landing.openPublicScreen")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={onDuplicate}
              className="gap-2"
              aria-label={t("landing.duplicateAria", { name: event.name })}
            >
              <CopyPlus className="size-4" aria-hidden />
              {t("landing.duplicateMenu")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onDelete} variant="destructive" className="gap-2">
              <Trash2 className="size-4" aria-hidden />
              {t("landing.deleteEventMenu")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </CardFooter>
      {deletePending && (
        <div className="flex items-center justify-center gap-2 border-t py-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden /> {t("landing.deleting")}
        </div>
      )}
    </Card>
  );
}

/** Tournament presets — a starting point for the create dialog.
 * Rules ship to POST /api/events (same zod validation as PATCH), and every
 * value stays editable in the form below the picker. */
type PresetId = "classic" | "duel" | "bigtables" | "gameday" | "marathon" | "race";

const PRESETS: Array<{
  id: PresetId;
  icon: React.ComponentType<{ className?: string }>;
  nameKey: "landing.presetClassicName" | "landing.presetDuelName" | "landing.presetBigTablesName" | "landing.presetGamedayName" | "landing.presetMarathonName" | "landing.presetRaceName";
  descKey: "landing.presetClassicDesc" | "landing.presetDuelDesc" | "landing.presetBigTablesDesc" | "landing.presetGamedayDesc" | "landing.presetMarathonDesc" | "landing.presetRaceDesc";
  metaKey: "landing.presetMeta";
  summaryKey: "landing.presetClassicSummary" | "landing.presetDuelSummary" | "landing.presetBigTablesSummary" | "landing.presetGamedaySummary" | "landing.presetMarathonSummary" | "landing.presetRaceSummary";
  rounds: number;
  minPer: number;
  maxPer: number;
  rules: ScoringRules;
}> = [
  {
    id: "classic",
    icon: UsersRound,
    nameKey: "landing.presetClassicName",
    descKey: "landing.presetClassicDesc",
    metaKey: "landing.presetMeta",
    summaryKey: "landing.presetClassicSummary",
    rounds: 4,
    minPer: 3,
    maxPer: 4,
    rules: { placementPoints: [5, 3, 2, 1], byePoints: 1, byeAwardMode: "fixed", tiedPlacementPolicy: "each", tiebreakers: ["wins", "gamePoints"], components: { position: true, game: true, bonus: true }, judgeSla: DEFAULT_JUDGE_SLA },
  },
  {
    id: "duel",
    icon: Swords,
    nameKey: "landing.presetDuelName",
    descKey: "landing.presetDuelDesc",
    metaKey: "landing.presetMeta",
    summaryKey: "landing.presetDuelSummary",
    rounds: 5,
    minPer: 2,
    maxPer: 2,
    rules: { placementPoints: [3, 0], byePoints: 1, byeAwardMode: "fixed", tiedPlacementPolicy: "each", tiebreakers: ["wins", "gamePoints"], components: { position: true, game: true, bonus: true }, judgeSla: DEFAULT_JUDGE_SLA },
  },
  {
    // Position-only showcase: game points stay recorded (the gamePoints
    // tiebreaker still works) but only placement scores. The new components
    // feature made this classic "race" format expressible.
    id: "race",
    icon: Flag,
    nameKey: "landing.presetRaceName",
    descKey: "landing.presetRaceDesc",
    metaKey: "landing.presetMeta",
    summaryKey: "landing.presetRaceSummary",
    rounds: 4,
    minPer: 3,
    maxPer: 5,
    rules: { placementPoints: [5, 3, 2, 1], byePoints: 1, byeAwardMode: "fixed", tiedPlacementPolicy: "each", tiebreakers: ["gamePoints", "wins"], components: { position: true, game: false, bonus: false }, judgeSla: DEFAULT_JUDGE_SLA },
  },
  {
    id: "bigtables",
    icon: Layers,
    nameKey: "landing.presetBigTablesName",
    descKey: "landing.presetBigTablesDesc",
    metaKey: "landing.presetMeta",
    summaryKey: "landing.presetBigTablesSummary",
    rounds: 3,
    minPer: 5,
    maxPer: 6,
    rules: { placementPoints: [8, 5, 3, 1, 0], byePoints: 2, byeAwardMode: "fixed", tiedPlacementPolicy: "each", tiebreakers: ["gamePoints", "wins"], components: { position: true, game: true, bonus: true }, judgeSla: DEFAULT_JUDGE_SLA },
  },
  {
    // Game-day / convention scale: a long Swiss over big mixed tables —
    // the format that carries 100-player events (8 rounds, 6–12 seated).
    id: "gameday",
    icon: Trophy,
    nameKey: "landing.presetGamedayName",
    descKey: "landing.presetGamedayDesc",
    metaKey: "landing.presetMeta",
    summaryKey: "landing.presetGamedaySummary",
    rounds: 8,
    minPer: 6,
    maxPer: 12,
    rules: { placementPoints: [10, 8, 6, 4, 2, 1], byePoints: 2, byeAwardMode: "fixed", tiedPlacementPolicy: "each", tiebreakers: ["gamePoints", "wins"], components: { position: true, game: true, bonus: true }, judgeSla: DEFAULT_JUDGE_SLA },
  },
  {
    id: "marathon",
    icon: Timer,
    nameKey: "landing.presetMarathonName",
    descKey: "landing.presetMarathonDesc",
    metaKey: "landing.presetMeta",
    summaryKey: "landing.presetMarathonSummary",
    rounds: 8,
    minPer: 4,
    maxPer: 6,
    rules: { placementPoints: [5, 3, 2, 1], byePoints: 1, byeAwardMode: "fixed", tiedPlacementPolicy: "each", tiebreakers: ["wins", "gamePoints"], components: { position: true, game: true, bonus: true }, judgeSla: DEFAULT_JUDGE_SLA },
  },
];

/** Which template is currently applied — built-ins, device-saved presets,
 * or "custom" (duplicate source rules, or nothing applied yet). Purely
 * informational (highlights a card); every value below stays editable. */
type Selection = { kind: "builtin"; id: PresetId } | { kind: "mine"; id: string } | { kind: "custom" };

function rulesSummary(rules: UserPreset["rules"]): string {
  return `${rules.placementPoints.join("/")} pts · BYE ${rules.byePoints}`;
}

/** Event rules → what POST /api/events accepts. Legacy stored rules may carry
 * the engine-default "points" tiebreaker (implicit primary anyway) — parseScoringRules
 * already drops it; here we dedupe, cap and clamp values to schema bounds. */
function normalizeRulesForCreate(rules: ScoringRules): ScoringRules {
  const placement = rules.placementPoints
    .map((n) => Math.max(0, Math.min(100, Math.round(n))))
    .slice(0, 12);
  while (placement.length < 2) placement.push(0);
  const tbs = Array.from(new Set(rules.tiebreakers)).slice(0, 5);
  const c = rules.components ?? { position: true, game: true, bonus: true };
  const components = {
    position: c.position !== false,
    game: c.game !== false,
    bonus: c.bonus !== false,
  };
  if (!components.position && !components.game && !components.bonus) {
    components.position = true;
    components.game = true;
    components.bonus = true;
  }
  return {
    placementPoints: placement,
    byePoints: Math.max(0, Math.min(50, Math.round(rules.byePoints))),
    byeAwardMode: rules.byeAwardMode === "average" ? "average" : "fixed",
    tiebreakers: tbs,
    tiedPlacementPolicy: rules.tiedPlacementPolicy === "split" ? "split" : "each",
    components,
    judgeSla: parseJudgeSla(rules.judgeSla),
  };
}

function CreateEventDialogContent({
  pending,
  mode,
  onSubmit,
  onCancel,
}: {
  pending: boolean;
  mode: { kind: "create" } | { kind: "duplicate"; source: ApiEventSummary };
  onSubmit: (body: {
    name: string;
    gameName: string;
    description?: string;
    totalRounds: number;
    minPlayersPerTable: number;
    maxPlayersPerTable: number;
    scoringRules: ScoringRules;
    playerNames?: string[];
  }) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const duplicate = mode.kind === "duplicate";
  const source = duplicate ? mode.source : null;

  // Keyed remount per dialog open (LandingView renders us only while open),
  // so these initializers are the single source of truth — no reset effects.
  const [myPresets, setMyPresets] = useState<UserPreset[]>(() => loadUserPresets());
  const [selection, setSelection] = useState<Selection>(
    duplicate ? { kind: "custom" } : { kind: "builtin", id: "classic" }
  );
  const [rules, setRules] = useState<ScoringRules>(() =>
    source ? normalizeRulesForCreate(source.scoringRules) : PRESETS[0].rules
  );
  const [name, setName] = useState(source ? t("landing.duplicateName", { name: source.name }) : "");
  const [gameName, setGameName] = useState(source?.gameName ?? "");
  const [description, setDescription] = useState(source?.description ?? "");
  const [totalRounds, setTotalRounds] = useState(source?.totalRounds ?? 4);
  const [minPer, setMinPer] = useState(source?.minPlayersPerTable ?? 3);
  const [maxPer, setMaxPer] = useState(source?.maxPlayersPerTable ?? 4);
  const [touched, setTouched] = useState(false);

  // "Save current settings" mini-form (device-local preset library)
  const [saveFormOpen, setSaveFormOpen] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [presetNameError, setPresetNameError] = useState("");
  const [deletePresetTarget, setDeletePresetTarget] = useState<UserPreset | null>(null);

  // Duplicate-with-roster: fetch the source's roster once when the dialog
  // opens in duplicate mode (summaries don't carry names). Honest states —
  // loading, failed-with-retry — never a silent empty copy.
  const [rosterState, setRosterState] = useState<"idle" | "loading" | "ready" | "error">(
    duplicate ? "loading" : "idle"
  );
  const [activeNames, setActiveNames] = useState<string[]>([]);
  const [copyRoster, setCopyRoster] = useState(true);
  const [rosterAttempt, setRosterAttempt] = useState(0);

  useEffect(() => {
    if (!duplicate || !source) return;
    let cancelled = false;
    getEvent(source.id)
      .then((detail) => {
        if (cancelled) return;
        setActiveNames(detail.players.filter((p) => !p.dropped).map((p) => p.name));
        setRosterState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setRosterState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [duplicate, source, rosterAttempt]);

  function applyBuiltin(id: PresetId) {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    setSelection({ kind: "builtin", id });
    setTotalRounds(p.rounds);
    setMinPer(p.minPer);
    setMaxPer(p.maxPer);
    setRules(p.rules);
  }

  function applyMine(p: UserPreset) {
    setSelection({ kind: "mine", id: p.id });
    setTotalRounds(p.rounds);
    setMinPer(p.minPer);
    setMaxPer(p.maxPer);
    setRules(p.rules);
  }

  function savePreset() {
    const trimmed = presetName.trim();
    if (!trimmed) {
      setPresetNameError(t("landing.myPresetsErrName"));
      return;
    }
    if (myPresets.length >= 12) {
      setPresetNameError(t("landing.myPresetsErrFull"));
      return;
    }
    const next = saveUserPreset({
      name: trimmed,
      rounds: totalRounds,
      minPer,
      maxPer,
      rules: normalizeRulesForCreate(rules),
    });
    setMyPresets(next);
    setSelection({ kind: "mine", id: next[0].id });
    setSaveFormOpen(false);
    setPresetName("");
    setPresetNameError("");
    toast.success(t("landing.myPresetsSaved", { name: next[0].name }));
  }

  function deletePreset(preset: UserPreset) {
    const next = deleteUserPreset(preset.id);
    setMyPresets(next);
    setDeletePresetTarget(null);
    setSelection((sel) => (sel.kind === "mine" && sel.id === preset.id ? { kind: "custom" } : sel));
    toast.success(t("landing.myPresetsDeleted", { name: preset.name }));
  }

  const nameError = touched && !name.trim() ? t("landing.errNameRequired") : "";
  const gameError = touched && !gameName.trim() ? t("landing.errGameRequired") : "";
  const rangeError = maxPer < minPer ? t("landing.errRange") : "";
  const valid = name.trim() && gameName.trim() && !rangeError;

  return (
    /* Primary action (Create) PINNED: the preset picker + full form tower
       above it scrolls, the submit bar never leaves the frame — Enter still
       submits via the form= association and the hidden in-form submit. */
    <DialogContent
      className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-lg"
      pinnedFooter={
        <DialogFooter className="gap-2">
          <Button variant="outline" className="min-h-11" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="create-event-form" className="min-h-11 gap-2" disabled={pending || !valid}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {duplicate ? t("landing.duplicateAction") : t("landing.createEvent")}
          </Button>
        </DialogFooter>
      }
    >
      <DialogHeader>
        <DialogTitle>
          {duplicate
            ? t("landing.duplicateTitle", { name: source?.name ?? "" })
            : t("landing.createTitle")}
        </DialogTitle>
        <DialogDescription>
          {duplicate ? t("landing.duplicateDesc") : t("landing.createDesc")}
        </DialogDescription>
      </DialogHeader>
      <form
        id="create-event-form"
        className="grid gap-4 py-2"
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (!valid) return;
          onSubmit({
            name: name.trim(),
            gameName: gameName.trim(),
            description: description.trim() || undefined,
            totalRounds,
            minPlayersPerTable: minPer,
            maxPlayersPerTable: maxPer,
            scoringRules: normalizeRulesForCreate(rules),
            ...(duplicate && copyRoster && rosterState === "ready" && activeNames.length > 0
              ? { playerNames: activeNames }
              : {}),
          });
        }}
      >
        {/* Built-in presets — a starting point, every value below stays editable */}
        <div className="grid gap-2" role="radiogroup" aria-label={t("landing.presetsAria")}>
          <Label>{t("landing.presetsTitle")}</Label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {PRESETS.map((p) => {
              const selected = selection.kind === "builtin" && selection.id === p.id;
              const Icon = p.icon;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => applyBuiltin(p.id)}
                  className={cn(
                    "min-h-11 rounded-xl border p-3 text-start transition-[border-color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                    selected
                      ? "border-primary/60 bg-accent/60 shadow-sm ring-1 ring-primary"
                      : "bg-card hover:border-primary/40 hover:bg-accent/30"
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className={cn(
                        "flex size-7 shrink-0 items-center justify-center rounded-lg",
                        selected ? "bg-primary text-primary-foreground" : "bg-accent text-accent-foreground"
                      )}
                      aria-hidden
                    >
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1 text-sm font-semibold leading-snug">{t(p.nameKey)}</span>
                    {selected && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                  </span>
                  <span className="mt-1.5 block text-xs text-muted-foreground">{t(p.descKey)}</span>
                  <span className="mt-1 block text-[11px] font-medium tabular-nums text-muted-foreground/80">
                    {t(p.metaKey, { rounds: p.rounds, min: p.minPer, max: p.maxPer })} · {t(p.summaryKey)}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">{t("landing.presetsHint")}</p>
        </div>

        {/* My presets — the organizer's own reusable setups, saved on this device */}
        <div className="grid gap-2 rounded-xl border border-dashed p-3" role="radiogroup" aria-label={t("landing.myPresetsTitle")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label className="flex items-center gap-1.5">
              <Bookmark className="size-3.5 text-primary" aria-hidden />
              {t("landing.myPresetsTitle")}
              {myPresets.length > 0 && (
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-muted-foreground">
                  {myPresets.length}/12
                </span>
              )}
            </Label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-9 gap-1.5 px-3"
              onClick={() => {
                setSaveFormOpen((v) => !v);
                setPresetNameError("");
              }}
              aria-expanded={saveFormOpen}
            >
              <Save className="size-3.5" aria-hidden />
              {t("landing.myPresetsSave")}
            </Button>
          </div>

          {saveFormOpen && (
            <div className="grid gap-1.5 rounded-lg border bg-muted/30 p-2.5">
              <Label htmlFor="preset-name" className="text-xs">
                {t("landing.myPresetsSavingName")}
              </Label>
              <div className="flex gap-2">
                <Input
                  id="preset-name"
                  value={presetName}
                  onChange={(e) => {
                    setPresetName(e.target.value);
                    if (presetNameError) setPresetNameError("");
                  }}
                  placeholder={t("landing.myPresetsNamePH")}
                  maxLength={60}
                  autoComplete="off"
                  aria-invalid={!!presetNameError}
                  aria-describedby={presetNameError ? "preset-name-error" : undefined}
                  className="min-h-11"
                />
                <Button type="button" className="min-h-11 shrink-0 gap-1.5" onClick={savePreset}>
                  <Check className="size-4" aria-hidden />
                  {t("landing.myPresetsSaveAction")}
                </Button>
              </div>
              {presetNameError && <p id="preset-name-error" className="text-xs text-destructive">{presetNameError}</p>}
            </div>
          )}

          {myPresets.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("landing.myPresetsEmpty")}</p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {myPresets.map((p) => {
                const selected = selection.kind === "mine" && selection.id === p.id;
                return (
                  <div key={p.id} className="relative">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => applyMine(p)}
                      className={cn(
                        "min-h-11 w-full rounded-xl border border-dashed p-3 pe-12 text-start transition-[border-color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                        selected
                          ? "border-primary/60 bg-accent/60 shadow-sm ring-1 ring-primary"
                          : "bg-card hover:border-primary/40 hover:bg-accent/30"
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={cn(
                            "flex size-7 shrink-0 items-center justify-center rounded-lg",
                            selected ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                          )}
                          aria-hidden
                        >
                          <Bookmark className="size-3.5" />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold leading-snug">{p.name}</span>
                        {selected && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                      </span>
                      <span className="mt-1 block text-[11px] font-medium tabular-nums text-muted-foreground/80">
                        {t("landing.presetMeta", { rounds: p.rounds, min: p.minPer, max: p.maxPer })} ·{" "}
                        {rulesSummary(p.rules)}
                      </span>
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute right-1.5 top-1.5 size-9 text-muted-foreground/70 hover:text-destructive"
                      aria-label={t("landing.myPresetsDeleteAria", { name: p.name })}
                      onClick={() => setDeletePresetTarget(p)}
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground/80">
            <HardDrive className="size-3 shrink-0" aria-hidden />
            {t("landing.myPresetsDevice")}
          </p>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="ev-name">{t("landing.fieldName")}</Label>
          <Input
            id="ev-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("landing.phName")}
            aria-invalid={!!nameError}
            aria-describedby={nameError ? "ev-name-error" : undefined}
            autoComplete="off"
          />
          {nameError && <p id="ev-name-error" className="text-xs text-destructive">{nameError}</p>}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="ev-game">{t("landing.fieldGame")}</Label>
          <Input
            id="ev-game"
            value={gameName}
            onChange={(e) => setGameName(e.target.value)}
            placeholder={t("landing.phGame")}
            aria-invalid={!!gameError}
            aria-describedby={gameError ? "ev-game-error" : undefined}
            autoComplete="off"
          />
          {gameError && <p id="ev-game-error" className="text-xs text-destructive">{gameError}</p>}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="ev-desc">{t("landing.fieldDesc")}</Label>
          <Textarea
            id="ev-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("landing.phDesc")}
            rows={2}
            maxLength={2000}
          />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="ev-rounds">{t("landing.fieldRounds")}</Label>
            <Input
              id="ev-rounds"
              type="number"
              min={1}
              max={12}
              value={totalRounds}
              onChange={(e) => setTotalRounds(Math.max(1, Math.min(12, Number(e.target.value) || 1)))}
              inputMode="numeric"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ev-min">{t("landing.fieldMin")}</Label>
            <Input
              id="ev-min"
              type="number"
              min={2}
              max={12}
              value={minPer}
              onChange={(e) => setMinPer(Math.max(2, Math.min(12, Number(e.target.value) || 2)))}
              inputMode="numeric"
              aria-describedby={rangeError ? "ev-range-error" : undefined}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ev-max">{t("landing.fieldMax")}</Label>
            <Input
              id="ev-max"
              type="number"
              min={2}
              max={12}
              value={maxPer}
              onChange={(e) => setMaxPer(Math.max(2, Math.min(12, Number(e.target.value) || 2)))}
              inputMode="numeric"
              aria-invalid={!!rangeError}
              aria-describedby={rangeError ? "ev-range-error" : undefined}
            />
          </div>
        </div>
        {rangeError && <p id="ev-range-error" className="text-xs text-destructive">{rangeError}</p>}

        {/* Duplicate-with-roster (only in duplicate mode): copy the source's
            active players in one atomic create. Honest states, never silent. */}
        {duplicate && (
          <div className="rounded-xl border p-3">
            {rosterState === "loading" && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                {t("landing.dupRosterLoading")}
              </p>
            )}
            {rosterState === "error" && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-destructive">{t("landing.dupRosterFailed")}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-9 gap-1.5 px-3"
                  onClick={() => {
                    setRosterState("loading");
                    setRosterAttempt((n) => n + 1);
                  }}
                >
                  <RefreshCw className="size-3.5" aria-hidden />
                  {t("landing.dupRosterRetry")}
                </Button>
              </div>
            )}
            {rosterState === "ready" && activeNames.length > 0 && (
              <button
                type="button"
                role="checkbox"
                aria-checked={copyRoster}
                onClick={() => setCopyRoster((v) => !v)}
                className={cn(
                  "flex min-h-11 w-full items-start gap-3 rounded-lg p-2 text-start transition-[border-color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                  copyRoster ? "bg-accent/40" : "hover:bg-accent/20"
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded border-2 transition-colors",
                    copyRoster ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40"
                  )}
                  aria-hidden
                >
                  {copyRoster && (
                    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="3">
                      <path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                    <Users className="size-3.5 text-primary" aria-hidden />
                    {t("landing.dupRosterTitle")}
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-muted-foreground">
                      {t("landing.dupRosterCount", { count: activeNames.length })}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                    {t("landing.dupRosterHint")}
                  </span>
                </span>
              </button>
            )}
            {rosterState === "ready" && activeNames.length === 0 && (
              <p className="text-sm text-muted-foreground">{t("landing.dupRosterEmpty")}</p>
            )}
          </div>
        )}

        {/* Hidden submit so Enter works without bypassing validation (audit U21) */}
        <button type="submit" className="sr-only" aria-hidden tabIndex={-1}>
          {t("common.submit")}
        </button>
      </form>

      {/* Delete-preset confirmation (audit U6: destructive actions confirm) */}
      <AlertDialog
        open={!!deletePresetTarget}
        onOpenChange={(open) => {
          if (!open) setDeletePresetTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("landing.myPresetsDeleteAria", { name: deletePresetTarget?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("landing.myPresetsDevice")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11 bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive"
              onClick={() => deletePresetTarget && deletePreset(deletePresetTarget)}
            >
              <Trash2 className="me-1 size-4" aria-hidden />
              {t("common.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DialogContent>
  );
}
