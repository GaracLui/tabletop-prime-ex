"use client";

// Players tab: roster management with bulk add, demo seed, check-in toggles
// (44px targets), drop/remove with AlertDialog confirmations.

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  CircleSlash,
  EyeOff,
  History,
  ListPlus,
  Loader2,
  Pencil,
  Search,
  Sparkles,
  Split,
  Tag,
  Undo2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
} from "lucide-react";

import { PlayerAvatar } from "@/components/tournament/player-avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { ScrollRegion } from "@/components/ui/scroll-region";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { PlayerHistoryDialog } from "@/components/tournament/player-history-dialog";
import { useEventActions } from "@/hooks/use-tournament";
import { useTierMode } from "@/components/tournament/tier-mode";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail, ApiPlayer } from "@/lib/tournament/client";
import { FREE_PLAYER_LIMIT, freeSlotsLeft } from "@/lib/tiers";
import { cn } from "@/lib/utils";

export function PlayersTab({
  event,
  staffMode = false,
  focusPlayerId,
  onFocusPlayerConsumed,
}: {
  event: ApiEventDetail;
  staffMode?: boolean;
  /** ⌘K palette deep link: open this player's journey dialog once, then
   *  report back so the same id can re-open later. */
  focusPlayerId?: string | null;
  onFocusPlayerConsumed?: () => void;
}) {
  const { t } = useI18n();
  const actions = useEventActions(event.id);
  const [newName, setNewName] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [query, setQuery] = useState("");
  const [removeTarget, setRemoveTarget] = useState<ApiPlayer | null>(null);
  const [dropTarget, setDropTarget] = useState<ApiPlayer | null>(null);
  const [renameTarget, setRenameTarget] = useState<ApiPlayer | null>(null);
  const [renameValue, setRenameValue] = useState("");
  // R71 groups/pools: per-player label editor + optional batch label.
  const [groupTarget, setGroupTarget] = useState<ApiPlayer | null>(null);
  const [groupValue, setGroupValue] = useState("");
  const [bulkGroup, setBulkGroup] = useState("");
  // R72 auto-split: distribute the roster into N pools in one shot — no more
  // hand-tagging 39 players. Dialog state is self-contained and reset on open.
  const [autoSplitOpen, setAutoSplitOpen] = useState(false);
  const [splitPools, setSplitPools] = useState(2);
  const [splitMode, setSplitMode] = useState<"snake" | "random">("snake");
  const [splitScope, setSplitScope] = useState<"ungrouped" | "all">("ungrouped");
  const [splitLabels, setSplitLabels] = useState("");
  // Player journey (round 12): roster rows get a history timeline too.
  const [journeyPlayer, setJourneyPlayer] = useState<ApiPlayer | null>(null);

  // ⌘K palette deep link: land on the roster WITH the journey dialog open.
  // Deferred like the scorer's scroll-focus (DOM/parent sync happens in a
  // timer, not synchronously in the effect); focusPlayerId is a one-shot
  // trigger — consuming it clears the parent state so the same id can be
  // re-fired later.
  useEffect(() => {
    if (!focusPlayerId) return;
    const timer = setTimeout(() => {
      setJourneyPlayer(event.players.find((p) => p.id === focusPlayerId) ?? null);
      onFocusPlayerConsumed?.();
    }, 150);
    return () => clearTimeout(timer);
  }, [focusPlayerId]);

  const activePlayers = useMemo(() => event.players.filter((p) => !p.dropped), [event.players]);
  const droppedPlayers = useMemo(() => event.players.filter((p) => p.dropped), [event.players]);
  // Existing labels feed the datalist — one tap to reuse "A" instead of typing it.
  const existingGroups = useMemo(
    () => [...new Set(event.players.map((p) => p.group).filter((g): g is string => !!g))].sort((a, b) => a.localeCompare(b)),
    [event.players]
  );
  const hasGroups = existingGroups.length > 0;
  // R72 auto-split scope sizes — dropped players never participate (they left;
  // tagging them would pollute the pool counts every screen shows).
  const splitUngroupedCount = useMemo(
    () => event.players.filter((p) => !p.dropped && p.group === null).length,
    [event.players]
  );
  const splitActiveCount = useMemo(() => event.players.filter((p) => !p.dropped).length, [event.players]);
  const splitScopeCount = splitScope === "all" ? splitActiveCount : splitUngroupedCount;
  const splitLabelList = useMemo(
    () =>
      splitLabels
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12),
    [splitLabels]
  );
  const splitLabelsValid = splitLabelList.length === 0 || splitLabelList.length === splitPools;
  const splitLabelsFinal = splitLabelList.length > 0 ? splitLabelList : null;
  // Honest preview: the EXACT snake walk the server runs (not a naive
  // base+remainder split — the snake's leftover lands on the last row, whose
  // parity decides which pool gets the extra; the QA suite caught the
  // mismatch). Random mode shares these sizes (shuffle first, same walk).
  const splitPreview = useMemo(() => {
    const counts = new Array<number>(splitPools).fill(0);
    for (let i = 0; i < splitScopeCount; i++) {
      const row = Math.floor(i / splitPools);
      const col = i % splitPools;
      counts[row % 2 === 0 ? col : splitPools - 1 - col]++;
    }
    return counts
      .map((c, i) => `${splitLabelsFinal?.[i] ?? String.fromCharCode(65 + i)} (${c})`)
      .join(" · ");
  }, [splitScopeCount, splitPools, splitLabelsFinal]);

  function applyAutoSplit() {
    actions.assignGroups.mutate(
      {
        pools: splitPools,
        mode: splitMode,
        scope: splitScope,
        ...(splitLabelsFinal && { labels: splitLabelsFinal }),
      },
      {
        onSuccess: () => setAutoSplitOpen(false),
      }
    );
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return { active: activePlayers, dropped: droppedPlayers };
    return {
      active: activePlayers.filter((p) => p.name.toLowerCase().includes(q)),
      dropped: droppedPlayers.filter((p) => p.name.toLowerCase().includes(q)),
    };
  }, [activePlayers, droppedPlayers, query]);

  function addSingle() {
    const name = newName.trim();
    if (!name) return;
    actions.addPlayers.mutate(
      { name },
      {
        onSuccess: () => setNewName(""),
      }
    );
  }

  function addBulk() {
    const names = bulkText
      .split("\n")
      .map((n) => n.trim())
      .filter(Boolean);
    if (names.length === 0) {
      toast.error(t("players.bulkEmptyError"));
      return;
    }
    actions.addPlayers.mutate(
      // R71: the whole batch lands in one pool (empty = the open pool).
      { names, ...(bulkGroup.trim() && { group: bulkGroup.trim() }) },
      {
        onSuccess: () => {
          setBulkText("");
          setBulkGroup("");
          setBulkOpen(false);
        },
      }
    );
  }

  // UX audit R90: the API caps every name at 40 chars — surface violations
  // in the dialog (with the first offender) instead of a generic 400 toast.
  const bulkLongNames = bulkText
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 40);

  // Monetization R102 — mode-aware free-plan ceiling. The SERVER decides
  // the mode (TIER_ENFORCEMENT via the layout context); this UI only
  // mirrors it: "block" locks the forms at the cap (R101 behavior),
  // "allow" keeps every affordance live and labels the roster honestly
  // while the server records each breach for the Phase 2 demand signal.
  const tierMode = useTierMode();
  const blockMode = tierMode === "block";
  const rosterCount = event.players.length;
  const slotsLeft = freeSlotsLeft(rosterCount);
  const atCap = slotsLeft === 0;
  // Over-plan magnitude: freeSlotsLeft clamps at 0, so the delta must come
  // from the raw counts (33 on the roster → 1 over) — this drives the amber
  // badge and the soft-mode "over the free plan" card.
  const overBy = Math.max(0, rosterCount - FREE_PLAYER_LIMIT);
  const bulkNames = bulkText.split("\n").map((n) => n.trim()).filter(Boolean);
  const bulkOverCap = bulkNames.length > slotsLeft;

  function saveGroup() {
    if (!groupTarget) return;
    const label = groupValue.trim();
    if (label === (groupTarget.group ?? "")) return;
    actions.updatePlayer.mutate(
      { playerId: groupTarget.id, body: { group: label || null } },
      {
        onSuccess: () => {
          toast.success(t("groups.saved"));
          setGroupTarget(null);
        },
      }
    );
  }

  const seatedIds = new Set(event.rounds.flatMap((r) => r.pairings.flatMap((p) => p.playerIds)));

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      {/* Roster */}
      <Card>
        <CardHeader className="p-4 sm:p-6 sm:pb-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="size-4 text-primary" aria-hidden />
              {t("players.title")}
              <span className="text-sm font-normal text-muted-foreground">
                {t("players.activeChecked", { active: activePlayers.length, checked: event.checkedInCount })}
              </span>
              {/* Free-plan counter (R101/R102): always visible so the limit
                  is never a surprise. Amber when the roster is full (block
                  mode) or over the plan (soft mode — allowed, but labeled). */}
              <span
                data-testid="players-cap-badge"
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                  overBy > 0 || (blockMode && atCap)
                    ? "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
                    : slotsLeft <= 4
                      ? "bg-secondary text-secondary-foreground"
                      : "bg-muted text-muted-foreground"
                )}
                aria-label={t("players.capBadgeAria", { n: rosterCount, limit: FREE_PLAYER_LIMIT })}
              >
                {rosterCount}/{FREE_PLAYER_LIMIT}
              </span>
            </CardTitle>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("players.searchPh")}
                aria-label={t("players.searchAria")}
                className="h-11 w-44 ps-8 sm:w-56"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-4 sm:p-6">
          {filtered.active.length === 0 && filtered.dropped.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center">
              <Users className="size-8 text-muted-foreground" aria-hidden />
              <p className="font-medium">{query ? t("players.noMatch") : t("players.noPlayers")}</p>
              <p className="text-sm text-muted-foreground">
                {query ? t("players.tryDifferent") : t("players.addHint")}
              </p>
            </div>
          ) : (
            // R107: roster scrolls on its own — focusable named region.
            <ScrollRegion className="max-h-96 overflow-y-auto scroll-slim pe-1" label={t("players.rosterAria")}>
              <ul className="space-y-1.5">
              {filtered.active.map((player) => (
                <li
                  key={player.id}
                  className={cn(
                    "flex items-center gap-3 rounded-lg border p-2.5 transition-colors",
                    player.checkedIn ? "bg-card" : "bg-muted/40"
                  )}
                >
                  <PlayerAvatar name={player.name} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {player.name}
                      {player.group && (
                        <span className="ms-1.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wide text-primary">
                          <Tag className="size-2.5" aria-hidden />
                          {player.group}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {player.checkedIn ? t("players.checkedIn") : t("players.notCheckedIn")}
                      {seatedIds.has(player.id) ? t("players.seatedHint") : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {/* Staff view: roster mutations are organizer-only (the
                        server would 401 on a protected event) — keep the
                        read-only journey button, filter the actions. */}
                    {!staffMode && (
                      <>
                        <Label htmlFor={`check-${player.id}`} className="sr-only">
                          {t("players.checkInAria", { name: player.name })}
                        </Label>
                        <Switch
                          id={`check-${player.id}`}
                          checked={player.checkedIn}
                          disabled={actions.updatePlayer.isPending}
                          onCheckedChange={(checked) => actions.updatePlayer.mutate({ playerId: player.id, body: { checkedIn: checked } })}
                          className="data-[state=unchecked]:bg-input"
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-11 text-muted-foreground hover:text-foreground"
                          aria-label={t("groups.chipAria", { name: player.name })}
                          title={t("groups.chipAria", { name: player.name })}
                          onClick={() => {
                            setGroupTarget(player);
                            setGroupValue(player.group ?? "");
                          }}
                        >
                          <Tag className="size-4" aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-11 text-muted-foreground hover:text-foreground"
                          aria-label={t("players.renameAria", { name: player.name })}
                          onClick={() => {
                            setRenameTarget(player);
                            setRenameValue(player.name);
                          }}
                        >
                          <Pencil className="size-4" aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-11 text-muted-foreground hover:text-foreground"
                          aria-label={t("players.dropAria", { name: player.name })}
                          onClick={() => setDropTarget(player)}
                        >
                          <CircleSlash className="size-4" aria-hidden />
                        </Button>
                      </>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11 text-muted-foreground hover:text-foreground"
                      aria-label={t("history.viewAria", { name: player.name })}
                      onClick={() => setJourneyPlayer(player)}
                    >
                      <History className="size-4" aria-hidden />
                    </Button>
                  </div>
                </li>
              ))}
              {filtered.dropped.map((player) => (
                <li key={player.id} className="flex items-center gap-3 rounded-lg border border-dashed p-2.5 opacity-70">
                  <PlayerAvatar name={player.name} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium line-through">{player.name}</p>
                    <p className="text-xs text-muted-foreground">{t("players.droppedHint")}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 text-muted-foreground hover:text-foreground"
                    aria-label={t("history.viewAria", { name: player.name })}
                    onClick={() => setJourneyPlayer(player)}
                  >
                    <History className="size-4" aria-hidden />
                  </Button>
                  {!staffMode && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-11 gap-1.5"
                        onClick={() => actions.updatePlayer.mutate({ playerId: player.id, body: { dropped: false, checkedIn: false } })}
                        disabled={actions.updatePlayer.isPending}
                      >
                        <Undo2 className="size-4" aria-hidden />
                        {t("players.undo")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-11 text-muted-foreground hover:text-destructive"
                        aria-label={t("players.removeAria", { name: player.name })}
                        onClick={() => setRemoveTarget(player)}
                      >
                        <UserX className="size-4" aria-hidden />
                      </Button>
                    </>
                  )}
                </li>
              ))}
              </ul>
            </ScrollRegion>
          )}
        </CardContent>
      </Card>

      {/* Add players — organizer only. Staff devices get an honest
          read-only note instead of forms that would 401 on submit. */}
      {staffMode ? (
        <Card className="h-fit border-dashed">
          <CardContent className="flex flex-col gap-2 p-4 sm:p-6">
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <EyeOff className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              {t("players.staffNote")}
            </p>
          </CardContent>
        </Card>
      ) : (
      <Card className="h-fit">
        <CardHeader className="p-4 sm:p-6 sm:pb-2">
          <CardTitle className="text-base">{t("players.addTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 p-4 sm:p-6">
          {/* Full-cap (block mode) vs over-plan (soft mode) — two different
              honest states. Neither ever shows a dead upgrade button: block
              names the limit, soft confirms nothing is broken. */}
          {blockMode && atCap ? (
            <div
              data-testid="players-cap-full"
              className="rounded-lg border border-amber-300 bg-amber-50/70 p-3 dark:border-amber-800 dark:bg-amber-950/40"
              role="status"
            >
              <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                <Users className="size-3.5" aria-hidden />
                {t("players.capFullTitle")}
              </p>
              <p className="mt-1 text-xs font-normal text-amber-900/80 dark:text-amber-200/80">
                {t("players.capFullBody", { limit: FREE_PLAYER_LIMIT })}
              </p>
            </div>
          ) : (
            overBy > 0 && (
              <div
                data-testid="players-cap-over"
                className="rounded-lg border border-amber-300 bg-amber-50/70 p-3 dark:border-amber-800 dark:bg-amber-950/40"
                role="status"
              >
                <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                  <Users className="size-3.5" aria-hidden />
                  {t("players.capOverTitle")}
                </p>
                <p className="mt-1 text-xs font-normal text-amber-900/80 dark:text-amber-200/80">
                  {t("players.capOverBody", { over: overBy, limit: FREE_PLAYER_LIMIT })}
                </p>
              </div>
            )
          )}
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              addSingle();
            }}
          >
            <Label htmlFor="player-name">{t("players.single")}</Label>
            <div className="flex gap-2">
              <Input
                id="player-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t("players.namePh")}
                autoComplete="off"
                maxLength={40}
                disabled={blockMode && atCap}
                className="min-h-11"
              />
              <Button
                type="submit"
                className="min-h-11 gap-1.5"
                disabled={(blockMode && atCap) || !newName.trim() || actions.addPlayers.isPending}
              >
                {actions.addPlayers.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <UserPlus className="size-4" aria-hidden />}
                {t("players.add")}
              </Button>
            </div>
            {/* The limit is stated before it is hit — no surprise at 32. */}
            <p className="text-xs text-muted-foreground">{t("players.capHint", { limit: FREE_PLAYER_LIMIT })}</p>
          </form>

          <div className="relative py-1 text-center">
            <div className="absolute inset-0 flex items-center" aria-hidden>
              <span className="w-full border-t" />
            </div>
            <span className="relative bg-card px-2 text-xs text-muted-foreground">{t("players.or")}</span>
          </div>

          <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" className="min-h-11 w-full gap-2">
                <ListPlus className="size-4" aria-hidden />
                {t("players.bulkBtn")}
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>{t("players.bulkTitle")}</DialogTitle>
                <DialogDescription>{t("players.bulkDesc")}</DialogDescription>
              </DialogHeader>
              <div className="grid gap-1.5">
                <Label htmlFor="bulk-names">{t("players.bulkNames")}</Label>
                <Textarea
                  id="bulk-names"
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  rows={7}
                  placeholder={"Aria Chen\nBruno Silva\nCamila Rojas"}
                  className="scroll-slim"
                />
                {/* UX audit R90: the API rejects any name over 40 chars — say
                    so here (with the first offender) instead of a generic
                    error toast after submit. */}
                {bulkLongNames.length > 0 && (
                  <p
                    className="rounded-md border border-amber-300 bg-amber-50/70 px-2.5 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                    role="alert"
                  >
                    {t("players.bulkTooLong", { count: bulkLongNames.length })}
                    <span className="mt-0.5 block truncate font-normal opacity-80">“{bulkLongNames[0]}”</span>
                  </p>
                )}
                {/* Free-plan ceiling (R102): block mode warns and disables
                    before submit; soft mode informs and still adds — the
                    paste is never silently trimmed either way, and the
                    server stays the real gate. */}
                {bulkOverCap ? (
                  blockMode ? (
                    <p
                      className="rounded-md border border-amber-300 bg-amber-50/70 px-2.5 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                      role="alert"
                      data-testid="bulk-cap-warning"
                    >
                      {t("players.capBulkOver", { left: slotsLeft })}
                    </p>
                  ) : (
                    <p
                      className="rounded-md border border-amber-300 bg-amber-50/70 px-2.5 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                      role="status"
                      data-testid="bulk-cap-soft"
                    >
                      {t("players.capBulkOverSoft", { left: Math.max(slotsLeft, 0) })}
                    </p>
                  )
                ) : (
                  slotsLeft < FREE_PLAYER_LIMIT &&
                  slotsLeft > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {t("players.capSlotsLeft", { n: slotsLeft, limit: FREE_PLAYER_LIMIT })}
                    </p>
                  )
                )}
              </div>
              {/* R71: optional pool for the whole batch — the fastest way to
                  seed Group A / Group B from a pasted list. */}
              <div className="grid gap-1.5">
                <Label htmlFor="bulk-group">{t("groups.bulkLabel")}</Label>
                <Input
                  id="bulk-group"
                  list="existing-group-options"
                  value={bulkGroup}
                  onChange={(e) => setBulkGroup(e.target.value)}
                  maxLength={40}
                  placeholder={t("groups.placeholder")}
                  autoComplete="off"
                />
                <p className="text-xs text-muted-foreground">{t("groups.bulkHint")}</p>
              </div>
              <DialogFooter>
                <Button variant="outline" className="min-h-11" onClick={() => setBulkOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button
                  className="min-h-11"
                  onClick={addBulk}
                  disabled={
                    actions.addPlayers.isPending ||
                    bulkLongNames.length > 0 ||
                    (blockMode && bulkOverCap)
                  }
                >
                  {actions.addPlayers.isPending && <Loader2 className="me-1 size-4 animate-spin" aria-hidden />}
                  {t("players.bulkAdd", { count: bulkNames.length })}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* R72 auto-split: the one-tap answer to "20 in A, 19 in B".
              Hidden while a dialog round-trip is pending; the roster count
              gate keeps it out of empty rosters where it has nothing to do. */}
          {splitActiveCount >= 2 && (
            <Dialog
              open={autoSplitOpen}
              onOpenChange={(open) => {
                setAutoSplitOpen(open);
                if (open) {
                  // Fresh defaults every open — a stale pool count from last
                  // night must not silently re-tag tonight's roster.
                  setSplitPools(2);
                  setSplitMode("snake");
                  setSplitScope("ungrouped");
                  setSplitLabels("");
                }
              }}
            >
              <DialogTrigger asChild>
                <Button variant="outline" className="min-h-11 w-full gap-2">
                  <Split className="size-4 text-primary" aria-hidden />
                  {t("groups.autoBtn")}
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-md">
                <DialogHeader>
                  <DialogTitle>{t("groups.autoTitle")}</DialogTitle>
                  <DialogDescription>{t("groups.autoDesc")}</DialogDescription>
                </DialogHeader>

                <div className="grid gap-1.5">
                  <Label htmlFor="split-pools">{t("groups.autoPools")}</Label>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="size-11 shrink-0 p-0"
                      onClick={() => setSplitPools((n) => Math.max(2, n - 1))}
                      disabled={splitPools <= 2}
                      aria-label={t("groups.autoFewer")}
                    >
                      −
                    </Button>
                    <Input
                      id="split-pools"
                      type="number"
                      inputMode="numeric"
                      min={2}
                      max={12}
                      value={splitPools}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n)) setSplitPools(Math.min(12, Math.max(2, Math.round(n))));
                      }}
                      className="min-h-11 text-center"
                      aria-label={t("groups.autoPools")}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="size-11 shrink-0 p-0"
                      onClick={() => setSplitPools((n) => Math.min(12, n + 1))}
                      disabled={splitPools >= 12}
                      aria-label={t("groups.autoMore")}
                    >
                      +
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">{t("groups.autoPoolsHint")}</p>
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="split-labels">{t("groups.autoLabels")}</Label>
                  <Input
                    id="split-labels"
                    value={splitLabels}
                    onChange={(e) => setSplitLabels(e.target.value)}
                    maxLength={200}
                    placeholder={t("groups.autoLabelsPh")}
                    autoComplete="off"
                    // R107 (Modern Web Guidance, forms + validate-after-interaction):
                    // a mismatch can only exist after the user typed, so
                    // aria-invalid never fires prematurely; the description
                    // target doubles as hint (valid) and error (invalid) and
                    // role="status" announces the swap politely.
                    aria-invalid={!splitLabelsValid || undefined}
                    aria-describedby="split-labels-msg"
                  />
                  <p
                    id="split-labels-msg"
                    role="status"
                    className={cn("text-xs", splitLabelsValid ? "text-muted-foreground" : "text-destructive")}
                  >
                    {splitLabelsValid ? t("groups.autoLabelsHint") : t("groups.autoLabelsMismatch", { n: splitPools })}
                  </p>
                </div>

                {/* Mode — snake keeps the roster order fair, random shuffles */}
                <div
                  role="radiogroup"
                  aria-label={t("groups.autoMode")}
                  className="grid grid-cols-2 gap-2"
                >
                  {([
                    { value: "snake", label: t("groups.autoModeSnake"), hint: t("groups.autoModeSnakeHint") },
                    { value: "random", label: t("groups.autoModeRandom"), hint: t("groups.autoModeRandomHint") },
                  ] as const).map((opt) => {
                    const selected = splitMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setSplitMode(opt.value)}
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

                {/* Scope — fill the open pool vs re-balance everyone */}
                <div
                  role="radiogroup"
                  aria-label={t("groups.autoScope")}
                  className="grid grid-cols-2 gap-2"
                >
                  {([
                    { value: "ungrouped", label: t("groups.autoScopeUngrouped"), hint: t("groups.autoScopeUngroupedHint", { count: splitUngroupedCount }) },
                    { value: "all", label: t("groups.autoScopeAll"), hint: t("groups.autoScopeAllHint", { count: splitActiveCount }) },
                  ] as const).map((opt) => {
                    const selected = splitScope === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setSplitScope(opt.value)}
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

                {/* Honest preview: exactly what the split will look like */}
                <div className="rounded-lg border bg-muted/40 px-3 py-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {t("groups.autoPreviewLabel")}
                  </p>
                  {splitScopeCount === 0 ? (
                    <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">{t("groups.autoNone")}</p>
                  ) : (
                    <p className="mt-1 text-sm font-semibold tabular-nums">{splitPreview}</p>
                  )}
                </div>

                <DialogFooter>
                  <Button variant="outline" className="min-h-11" onClick={() => setAutoSplitOpen(false)}>
                    {t("common.cancel")}
                  </Button>
                  <Button
                    className="min-h-11 gap-1.5"
                    onClick={applyAutoSplit}
                    disabled={
                      actions.assignGroups.isPending ||
                      splitScopeCount === 0 ||
                      !splitLabelsValid ||
                      splitPools > splitScopeCount
                    }
                  >
                    {actions.assignGroups.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                    {t("groups.autoApply", { count: splitScopeCount })}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}

          <Button
            variant="secondary"
            className="min-h-11 w-full gap-2"
            // Demo seed under the free-plan ceiling: block mode clamps to
            // the remaining slots; soft mode seeds the full dozen and lets
            // the server record the breach like any other over-cap add.
            onClick={() =>
              actions.addPlayers.mutate({ demo: true, count: blockMode ? Math.min(12, slotsLeft) : 12 })
            }
            disabled={actions.addPlayers.isPending || (blockMode && atCap)}
          >
            <Sparkles className="size-4 text-primary" aria-hidden />
            {t("players.demo")}
          </Button>

          {/* Batch check-in shortcuts — a 40-player roster must never mean
              40 individual switches before the venue kiosk can open. */}
          {activePlayers.length > 0 && (
            <div className="space-y-2 rounded-lg border p-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <UserCheck className="size-3.5" aria-hidden />
                {t("players.batchTitle")}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  className="min-h-11 gap-1.5"
                  onClick={() => actions.checkInAll.mutate(true)}
                  disabled={actions.checkInAll.isPending}
                >
                  {actions.checkInAll.isPending ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <UserCheck className="size-4" aria-hidden />
                  )}
                  {t("players.batchAllIn")}
                </Button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      variant="outline"
                      className="min-h-11 gap-1.5"
                      disabled={actions.checkInAll.isPending}
                    >
                      <UserX className="size-4" aria-hidden />
                      {t("players.batchAllOut")}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>{t("players.batchConfirmTitle")}</AlertDialogTitle>
                      <AlertDialogDescription>{t("players.batchConfirmDesc")}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel className="min-h-11">{t("common.cancel")}</AlertDialogCancel>
                      <AlertDialogAction
                        className="min-h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        onClick={() => actions.checkInAll.mutate(false)}
                      >
                        {t("players.batchConfirmBtn")}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">{t("players.batchHint")}</p>
            </div>
          )}

          <p className="text-xs leading-relaxed text-muted-foreground">{t("players.hint")}</p>
          {hasGroups && <p className="text-xs leading-relaxed text-muted-foreground">{t("groups.hint")}</p>}
        </CardContent>
      </Card>
      )}

      {/* Rename dialog */}
      <Dialog open={!!renameTarget} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("players.renameTitle")}</DialogTitle>
            <DialogDescription>{t("players.renameDesc")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="rename-player">{t("players.playerName")}</Label>
            <Input
              id="rename-player"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              maxLength={40}
              autoComplete="off"
              onKeyDown={(e) => {
                // IME guard: Enter during CJK composition (isComposing / keyCode 229)
                // confirms a candidate, not the edit — never submit then.
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                // Same pending-guard as the Save button — Enter must not bypass it.
                if (e.key === "Enter" && renameTarget && renameValue.trim() && !actions.updatePlayer.isPending) {
                  actions.updatePlayer.mutate(
                    { playerId: renameTarget.id, body: { name: renameValue.trim() } },
                    {
                      onSuccess: () => {
                        toast.success(t("players.renamed"));
                        setRenameTarget(null);
                      },
                    }
                  );
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" className="min-h-11" onClick={() => setRenameTarget(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              className="min-h-11"
              disabled={!renameValue.trim() || renameValue.trim() === renameTarget?.name || actions.updatePlayer.isPending}
              onClick={() => {
                if (!renameTarget) return;
                actions.updatePlayer.mutate(
                  { playerId: renameTarget.id, body: { name: renameValue.trim() } },
                  {
                    onSuccess: () => {
                      toast.success(t("players.renamed"));
                      setRenameTarget(null);
                    },
                  }
                );
              }}
            >
              {actions.updatePlayer.isPending && <Loader2 className="me-1 size-4 animate-spin" aria-hidden />}
              {t("players.saveName")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Group (pool) dialog — same pattern as rename: mounted only while a
          target is set, datalist offers the labels already in play. */}
      <Dialog open={!!groupTarget} onOpenChange={(open) => !open && setGroupTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("groups.editTitle")}</DialogTitle>
            <DialogDescription>{t("groups.editDesc")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="player-group">{t("groups.fieldLabel")}</Label>
            <Input
              id="player-group"
              list="existing-group-options"
              value={groupValue}
              onChange={(e) => setGroupValue(e.target.value)}
              maxLength={40}
              placeholder={t("groups.placeholder")}
              autoComplete="off"
              onKeyDown={(e) => {
                // IME guard: Enter during CJK composition (isComposing / keyCode 229)
                // confirms a candidate, not the edit — never submit then.
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                // Same pending-guard as the Save button — Enter must not bypass it.
                if (e.key === "Enter" && groupTarget && !actions.updatePlayer.isPending) saveGroup();
              }}
            />
            <datalist id="existing-group-options">
              {existingGroups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </div>
          <DialogFooter>
            {groupTarget?.group && (
              <Button
                variant="outline"
                className="min-h-11"
                disabled={actions.updatePlayer.isPending}
                onClick={() => {
                  if (!groupTarget) return;
                  actions.updatePlayer.mutate(
                    { playerId: groupTarget.id, body: { group: null } },
                    {
                      onSuccess: () => {
                        toast.success(t("groups.saved"));
                        setGroupTarget(null);
                      },
                    }
                  );
                }}
              >
                {t("groups.clear")}
              </Button>
            )}
            <Button
              className="min-h-11"
              disabled={!groupTarget || groupValue.trim() === (groupTarget?.group ?? "") || actions.updatePlayer.isPending}
              onClick={saveGroup}
            >
              {actions.updatePlayer.isPending && <Loader2 className="me-1 size-4 animate-spin" aria-hidden />}
              {t("groups.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmations */}
      <AlertDialog open={!!dropTarget} onOpenChange={(open) => !open && setDropTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("players.dropTitle", { name: dropTarget?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("players.dropDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t("players.keepPlaying")}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={() => {
                const target = dropTarget;
                setDropTarget(null);
                if (!target) return;
                actions.updatePlayer.mutate(
                  { playerId: target.id, body: { dropped: true, checkedIn: false } },
                  {
                    onSuccess: () => {
                      // Same one-tap-undo contract as seat swaps: restoring
                      // is exactly the inverse PATCH, so the toast can offer
                      // it honestly instead of a vague "done".
                      toast.success(t("players.droppedToast", { name: target.name }), {
                        duration: 8000,
                        action: {
                          label: t("toasts.undo"),
                          onClick: () =>
                            actions.updatePlayer.mutate({
                              playerId: target.id,
                              body: { dropped: false, checkedIn: false },
                            }),
                        },
                      });
                    },
                  }
                );
              }}
            >
              {t("players.dropAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!removeTarget} onOpenChange={(open) => !open && setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("players.removeTitle", { name: removeTarget?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("players.removeDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11 bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                if (removeTarget) actions.deletePlayer.mutate(removeTarget.id);
                setRemoveTarget(null);
              }}
            >
              {t("players.removeAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {journeyPlayer && (
        <PlayerHistoryDialog event={event} player={journeyPlayer} onClose={() => setJourneyPlayer(null)} />
      )}
    </div>
  );
}
