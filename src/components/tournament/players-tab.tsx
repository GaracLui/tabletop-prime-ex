"use client";

// Players tab: roster management with bulk add, demo seed, check-in toggles
// (44px targets), drop/remove with AlertDialog confirmations.
//
// UX-003 (audit): the self-contained dialogs moved to ./players/ —
// bulk-add-dialog, auto-split-dialog, player-edit-dialogs (rename + group),
// player-confirm-dialogs (drop + remove). This file keeps the roster rows,
// filters and the add/single-add form.

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  CircleSlash,
  EyeOff,
  History,
  Loader2,
  Pencil,
  Search,
  Sparkles,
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
import { PlayerHistoryDialog } from "@/components/tournament/player-history-dialog";
import { AutoSplitDialog } from "@/components/tournament/players/auto-split-dialog";
import { BulkAddDialog } from "@/components/tournament/players/bulk-add-dialog";
import {
  DropPlayerDialog,
  RemovePlayerDialog,
} from "@/components/tournament/players/player-confirm-dialogs";
import {
  PlayerGroupDialog,
  RenamePlayerDialog,
} from "@/components/tournament/players/player-edit-dialogs";
import { useEventActions } from "@/hooks/use-tournament";
import { useTierMode } from "@/components/tournament/tier-mode";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail, ApiPlayer } from "@/lib/tournament/client";
import { asEventTier, playerLimitFor, slotsLeftFor, type EventTier } from "@/lib/tiers";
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
  const [query, setQuery] = useState("");
  const [removeTarget, setRemoveTarget] = useState<ApiPlayer | null>(null);
  const [dropTarget, setDropTarget] = useState<ApiPlayer | null>(null);
  const [renameTarget, setRenameTarget] = useState<ApiPlayer | null>(null);
  const [renameValue, setRenameValue] = useState("");
  // R71 groups/pools: per-player label editor + optional batch label.
  const [groupTarget, setGroupTarget] = useState<ApiPlayer | null>(null);
  const [groupValue, setGroupValue] = useState("");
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



  // Monetization R102 — mode-aware plan ceiling. The SERVER decides the
  // mode (TIER_ENFORCEMENT via the layout context); this UI only
  // mirrors it: "block" locks the forms at the cap (R101 behavior),
  // "allow" keeps every affordance live and labels the roster honestly
  // while the server records each breach for the Phase 2 demand signal.
  // PROD-001: the ceiling itself is the event's own tier's — free 32,
  // Pro 128 (operator-granted; the badge gains a Pro chip and the copy
  // swaps to the Pro variants). Same shape as before, tier-aware numbers.
  const tierMode = useTierMode();
  const blockMode = tierMode === "block";
  const tier: EventTier = asEventTier(event.tier);
  const isPro = tier === "pro";
  const limit = playerLimitFor(tier);
  const rosterCount = event.players.length;
  const slotsLeft = slotsLeftFor(tier, rosterCount);
  const atCap = slotsLeft === 0;
  // Over-plan magnitude: slotsLeftFor clamps at 0, so the delta must come
  // from the raw counts (33 on the roster → 1 over) — this drives the amber
  // badge and the soft-mode "over the plan" card.
  const overBy = Math.max(0, rosterCount - limit);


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
              {/* Plan counter (R101/R102 + PROD-001): always visible so the
                  limit is never a surprise. Amber when the roster is full
                  (block mode) or over the plan (soft mode — allowed, but
                  labeled). Pro events add a chip naming the tier. */}
              {isPro && (
                <span
                  data-testid="players-pro-badge"
                  className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary"
                  title={t("players.proBadgeTitle")}
                >
                  {t("players.proBadge")}
                </span>
              )}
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
                aria-label={t(isPro ? "players.capBadgeAriaPro" : "players.capBadgeAria", { n: rosterCount, limit })}
              >
                {rosterCount}/{limit}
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
                {t(isPro ? "players.capFullTitlePro" : "players.capFullTitle")}
              </p>
              <p className="mt-1 text-xs font-normal text-amber-900/80 dark:text-amber-200/80">
                {t(isPro ? "players.capFullBodyPro" : "players.capFullBody", { limit })}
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
                  {t(isPro ? "players.capOverTitlePro" : "players.capOverTitle")}
                </p>
                <p className="mt-1 text-xs font-normal text-amber-900/80 dark:text-amber-200/80">
                  {t(isPro ? "players.capOverBodyPro" : "players.capOverBody", { over: overBy, limit })}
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
            {/* The limit is stated before it is hit — no surprise at the cap. */}
            <p className="text-xs text-muted-foreground">{t(isPro ? "players.capHintPro" : "players.capHint", { limit })}</p>
          </form>

          <div className="relative py-1 text-center">
            <div className="absolute inset-0 flex items-center" aria-hidden>
              <span className="w-full border-t" />
            </div>
            <span className="relative bg-card px-2 text-xs text-muted-foreground">{t("players.or")}</span>
          </div>

          <BulkAddDialog eventId={event.id} rosterCount={event.players.length} tier={tier} />

          {/* R72 auto-split: the one-tap answer to "20 in A, 19 in B".
              Hidden while a dialog round-trip is pending; the roster count
              gate keeps it out of empty rosters where it has nothing to do. */}
          <AutoSplitDialog
            eventId={event.id}
            activeCount={activePlayers.length}
            ungroupedCount={splitUngroupedCount}
          />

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
      <RenamePlayerDialog
        eventId={event.id}
        target={renameTarget}
        value={renameValue}
        onValueChange={setRenameValue}
        onClose={() => setRenameTarget(null)}
      />

      {/* Group (pool) dialog — same pattern as rename: mounted only while a
          target is set, datalist offers the labels already in play. */}
      <PlayerGroupDialog
        eventId={event.id}
        target={groupTarget}
        value={groupValue}
        onValueChange={setGroupValue}
        onClose={() => setGroupTarget(null)}
        existingGroups={existingGroups}
      />

      <DropPlayerDialog
        eventId={event.id}
        target={dropTarget}
        onClose={() => setDropTarget(null)}
      />

      <RemovePlayerDialog
        eventId={event.id}
        target={removeTarget}
        onClose={() => setRemoveTarget(null)}
      />

      {journeyPlayer && (
        <PlayerHistoryDialog event={event} player={journeyPlayer} onClose={() => setJourneyPlayer(null)} />
      )}
    </div>
  );
}
