"use client";

// Scoring tab: per-table placement + game points entry, submit → confirm → lock
// flow with dispute visibility. Drafts are local; the server validates against
// the actual seated players (fail-closed) and echoes the resulting state.

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  CheckCheck,
  ClipboardList,
  EyeOff,
  Loader2,
  LockOpen,
  Send,
  Sigma,
  Sparkles,
  Undo2,
  Users,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ScoreStateBadge } from "@/components/tournament/status-badges";
import { PlayerAvatar } from "@/components/tournament/player-avatar";
import { useEventActions } from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail, ApiRound, ApiTableScore } from "@/lib/tournament/client";
import { placementTotal, tiedBasePoints } from "@/lib/tournament/types";
import type { ScoreState } from "@/lib/tournament/types";
import { cn } from "@/lib/utils";

interface DraftRow {
  placement: number;
  gamePoints: number;
  bonus: number;
  /** In-game secondary stat for the standings tiebreaker (default 0). */
  tiebreakPoints: number;
}

type Draft = Record<string, Record<string, DraftRow>>; // pairingId → playerId → row

function buildDrafts(round: ApiRound): Draft {
  const drafts: Draft = {};
  for (const pairing of round.pairings) {
    if (pairing.tableNumber === 0) continue;
    const seated = pairing.playerIds;
    const existing = pairing.score?.placements ?? [];
    const rows: Record<string, DraftRow> = {};
    seated.forEach((pid, idx) => {
      const found = existing.find((pl) => pl.playerId === pid);
      rows[pid] = {
        placement: found?.placement ?? idx + 1,
        gamePoints: found?.gamePoints ?? 0,
        bonus: found?.bonus ?? 0,
        tiebreakPoints: found?.tiebreakPoints ?? 0,
      };
    });
    drafts[pairing.id] = rows;
  }
  return drafts;
}

/** Competition-ranking check over a table's draft placements.
 *  Returns the first violation as {place, next} for the honest error line. */
function firstRankingGap(rows: DraftRow[]): { place: number; next: number } | null {
  const sorted = rows.map((r) => r.placement).sort((a, b) => a - b);
  let placed = 0;
  let prev: number | null = null;
  for (const place of sorted) {
    if (place === prev) {
      placed += 1;
      continue;
    }
    const expected = placed + 1;
    if (place !== expected) return { place: prev ?? 1, next: expected };
    prev = place;
    placed += 1;
  }
  return null;
}

export function ScoringTab({
  event,
  scoringRole = "organizer",
  focusedPairingId,
  onConsumeFocus,
}: {
  event: ApiEventDetail;
  /** Who's looking: organizer (full control), score-runner staff (submit +
   * reset while pending) or viewer (read-only — organizer-only surface). */
  scoringRole?: "organizer" | "runner" | "viewer";
  focusedPairingId?: string;
  onConsumeFocus: () => void;
}) {
  const { t } = useI18n();
  const roundsWithTables = useMemo(
    () => [...event.rounds].reverse().filter((r) => r.pairings.some((p) => p.tableNumber !== 0)),
    [event.rounds]
  );
  const [roundNumber, setRoundNumber] = useState<number | undefined>(undefined);

  const selectedRound = useMemo(() => {
    if (roundNumber !== undefined) {
      const found = roundsWithTables.find((r) => r.number === roundNumber);
      if (found) return found;
    }
    return roundsWithTables[0];
  }, [roundNumber, roundsWithTables]);

  if (roundsWithTables.length === 0) {
    return (
      <Card className="border-dashed">
        <CardContent className="flex flex-col items-center gap-3 p-10 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-accent">
            <ClipboardList className="size-6 text-accent-foreground" aria-hidden />
          </div>
          <p className="font-semibold">{t("scoring.nothingYet")}</p>
          <p className="max-w-sm text-sm text-muted-foreground">{t("scoring.nothingHint")}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Label htmlFor="round-select" className="text-sm text-muted-foreground">
            {t("scoring.round")}
          </Label>
          <Select value={String(selectedRound?.number ?? "")} onValueChange={(v) => setRoundNumber(Number(v))}>
            <SelectTrigger id="round-select" className="min-h-11 w-56 sm:w-64" aria-label={t("scoring.roundAria")}>
              <SelectValue placeholder={t("scoring.pickRound")} />
            </SelectTrigger>
            <SelectContent>
              {roundsWithTables.map((r) => (
                <SelectItem key={r.id} value={String(r.number)}>
                  {r.isBonus
                    ? t("scoring.bonusOpen", {
                        label: r.label ?? t("scoring.bonusFallback"),
                        open: r.stats.total - r.stats.locked,
                      })
                    : t("scoring.roundOpen", { n: r.number, open: r.stats.total - r.stats.locked })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {selectedRound && (
          <p className="text-xs text-muted-foreground">
            {t("scoring.tablesConfirmed", { locked: selectedRound.stats.locked, total: selectedRound.stats.total })}
          </p>
        )}
      </div>

      {selectedRound && (
        <RoundScorer
          key={selectedRound.id}
          event={event}
          round={selectedRound}
          scoringRole={scoringRole}
          focusedPairingId={focusedPairingId}
          onConsumeFocus={onConsumeFocus}
        />
      )}
    </div>
  );
}

function RoundScorer({
  event,
  round,
  scoringRole,
  focusedPairingId,
  onConsumeFocus,
}: {
  event: ApiEventDetail;
  round: ApiRound;
  scoringRole: "organizer" | "runner" | "viewer";
  focusedPairingId?: string;
  onConsumeFocus: () => void;
}) {
  const { t } = useI18n();
  const actions = useEventActions(event.id);
  const [drafts, setDrafts] = useState<Draft>(() => buildDrafts(round));
  // The in-game tiebreak stat column only appears when the event actually
  // uses it as a standings tiebreaker — no noise otherwise.
  const showTiebreak = event.scoringRules.tiebreakers.includes("tiebreakPoints");
  // Non-default scoring formula: when a component doesn't count toward the
  // total, the entry sheet says so ONCE here instead of per-row noise.
  const comps = event.scoringRules.components;
  const formulaActive = !(comps.position && comps.game && comps.bonus);
  const formula = (
    [
      [comps.position, t("rules.partPosition")],
      [comps.game, t("rules.partGame")],
      [comps.bonus, t("rules.partBonus")],
    ] as Array<[boolean, string]>
  )
    .filter(([on]) => on)
    .map(([, label]) => label)
    .join(" + ");

  // Scroll to the table the user jumped here for (DOM sync only, no state churn).
  useEffect(() => {
    if (!focusedPairingId) return;
    const timer = setTimeout(() => {
      // R111 motion guide: programmatic scroll honors prefers-reduced-motion
      // (same idiom as the venue dot scroller in share-view).
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.getElementById(`score-${focusedPairingId}`)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
      onConsumeFocus();
    }, 250);
    return () => clearTimeout(timer);
  }, [focusedPairingId, onConsumeFocus]);

  return (
    <>
      {round.isBonus && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50/70 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          {round.countsTowardStandings === false ? (
            <EyeOff className="size-4 shrink-0" aria-hidden />
          ) : (
            <Sparkles className="size-4 shrink-0" aria-hidden />
          )}
          {round.countsTowardStandings === false
            ? t("scoring.exhibitionBanner", { label: round.label ?? t("rounds.bonusDefaultLabel", { n: round.number }) })
            : t("scoring.bonusBanner", { label: round.label ?? t("rounds.bonusDefaultLabel", { n: round.number }) })}
        </div>
      )}
      {formulaActive && (
        <p
          className="flex items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50/70 px-3 py-2 text-xs font-medium text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200"
        >
          <Sigma className="size-3.5 shrink-0" aria-hidden />
          {t("rules.formula", { parts: formula })}
          <span className="font-normal opacity-80">· {t("scoring.notCountedNote")}</span>
        </p>
      )}
      {round.pairings
        .filter((p) => p.tableNumber !== 0)
        .map((pairing) => (
          <TableScoreCard
            key={pairing.id}
            eventId={event.id}
            pairingId={pairing.id}
            tableNumber={pairing.tableNumber}
            scoringRole={scoringRole}
            state={(pairing.score?.state ?? "MISSING") as ScoreState}
            seated={pairing.playerIds.map((pid) => ({
              id: pid,
              name: event.players.find((p) => p.id === pid)?.name ?? t("rounds.unknownPlayer"),
            }))}
            draft={drafts[pairing.id] ?? {}}
            showTiebreak={showTiebreak}
            rules={event.scoringRules}
            onDraftChange={(playerId, row) =>
              setDrafts((prev) => ({
                ...prev,
                [pairing.id]: { ...prev[pairing.id], [playerId]: row },
              }))
            }
            onSubmit={(rows) =>
              actions.submitScore.mutate({
                pairingId: pairing.id,
                placements: Object.entries(rows).map(([playerId, row]) => ({
                  playerId,
                  placement: row.placement,
                  gamePoints: row.gamePoints,
                  bonus: row.bonus,
                  tiebreakPoints: row.tiebreakPoints,
                })),
              })
            }
            onConfirm={() => actions.confirmScore.mutate(pairing.id)}
            onReopen={() => actions.reopenScore.mutate(pairing.id)}
            onReset={() => actions.resetScore.mutate(pairing.id)}
            note={pairing.score?.note ?? null}
            enteredBy={pairing.score?.enteredBy ?? null}
            disputedPlacements={pairing.score?.disputedPlacements ?? null}
            focused={focusedPairingId === pairing.id}
          />
        ))}
    </>
  );
}

function TableScoreCard({
  eventId,
  pairingId,
  tableNumber,
  scoringRole,
  state,
  seated,
  draft,
  showTiebreak,
  rules,
  onDraftChange,
  onSubmit,
  onConfirm,
  onReopen,
  onReset,
  note,
  enteredBy,
  disputedPlacements,
  focused,
}: {
  eventId: string;
  pairingId: string;
  tableNumber: number;
  scoringRole: "organizer" | "runner" | "viewer";
  state: ScoreState;
  seated: Array<{ id: string; name: string }>;
  draft: Record<string, DraftRow>;
  showTiebreak: boolean;
  rules: ApiEventDetail["scoringRules"];
  onDraftChange: (playerId: string, row: DraftRow) => void;
  onSubmit: (rows: Record<string, DraftRow>) => void;
  onConfirm: () => void;
  onReopen: () => void;
  onReset: () => void;
  note: string | null;
  /** Verified staff member who last wrote this score (attribution). */
  enteredBy: string | null;
  /** R92: the challenged proposal under review — null unless DISPUTED. */
  disputedPlacements: ApiTableScore["disputedPlacements"];
  focused: boolean;
}) {
  const { t, ordinal } = useI18n();
  const actions = useEventActions(eventId);
  const n = seated.length;
  const allFilled = seated.every((p) => draft[p.id]?.placement !== undefined);
  const editable = state !== "LOCKED" && scoringRole !== "viewer";

  // Tie-aware validation: duplicate placements are ALLOWED (shared victory),
  // but they must follow competition ranking — [1,1,3,4] ✓, [1,1,2,4] ✗.
  const draftRows = seated.map((p) => draft[p.id]).filter((r): r is DraftRow => r !== undefined);
  const gap = allFilled && editable ? firstRankingGap(draftRows) : null;
  const tieGroups = new Map<number, number>();
  for (const r of draftRows) tieGroups.set(r.placement, (tieGroups.get(r.placement) ?? 0) + 1);
  const groupSize = (placement: number) => tieGroups.get(placement) ?? 1;
  // Shared-victory banner: a tie group at 1st (the headline case).
  const sharedFirst = (tieGroups.get(1) ?? 0) > 1;

  const submitPending = actions.submitScore.isPending && actions.submitScore.variables?.pairingId === pairingId;
  const confirmPending = actions.confirmScore.isPending && actions.confirmScore.variables === pairingId;
  const reopenPending = actions.reopenScore.isPending && actions.reopenScore.variables === pairingId;
  const resetPending = actions.resetScore.isPending && actions.resetScore.variables === pairingId;

  // Components that don't count toward the total: their inputs stay (data is
  // still recorded for exports + tiebreakers) but the column is visibly
  // muted and the live per-row total ignores them.
  const posOn = rules.components.position;
  const gameOn = rules.components.game;
  const bonusOn = rules.components.bonus;
  const mutedCol = "line-through opacity-50 decoration-1";

  return (
    <Card
      id={`score-${pairingId}`}
      className={cn(
        "transition-shadow",
        focused && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        state === "DISPUTED" && "border-rose-300 dark:border-rose-800"
      )}
    >
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 p-4 sm:p-6 sm:pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <span className="flex size-6 items-center justify-center rounded bg-primary/10 text-xs text-primary">
            {tableNumber}
          </span>
          {t("scoring.tableN", { n: tableNumber })}
          {enteredBy && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              <BadgeCheck className="size-3 text-emerald-600 dark:text-emerald-400" aria-hidden />
              {t("scoring.enteredBy", { name: enteredBy })}
            </span>
          )}
        </CardTitle>
        <ScoreStateBadge state={state} />
      </CardHeader>
      <CardContent className="space-y-3 p-4 sm:p-6 sm:pt-0">
        {scoringRole === "viewer" && (
          <div className="flex items-start gap-2 rounded-lg border border-dashed bg-muted/40 p-3 text-sm text-muted-foreground">
            <EyeOff className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{t("scoring.viewerBanner")}</span>
          </div>
        )}
        {scoringRole === "runner" && (
          <div className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm text-primary">
            <BadgeCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {t("scoring.runnerBanner")} {t("scoring.runnerConfirmNote")}
            </span>
          </div>
        )}
        {state === "DISPUTED" && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-100 p-3 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {t("scoring.disputedNotice", { note: note ? t("scoring.disputeNote", { note }) : "" })}
              {disputedPlacements && disputedPlacements.length > 0 && (
                <span className="mt-1 block font-medium">
                  {t("scoring.disputeProposal", {
                    list: [...disputedPlacements]
                      .sort((a, b) => a.placement - b.placement)
                      .map(
                        (pl) =>
                          `${seated.find((s) => s.id === pl.playerId)?.name ?? t("rounds.unknownPlayer")} ${ordinal(pl.placement)}`
                      )
                      .join(", "),
                  })}
                </span>
              )}
            </span>
          </div>
        )}

        <div
          className={cn(
            "hidden gap-2 px-1 text-xs text-muted-foreground sm:grid",
            showTiebreak ? "grid-cols-[1fr_104px_100px_84px_92px]" : "grid-cols-[1fr_120px_110px_90px]"
          )}
        >
          <span>{t("scoring.colPlayer")}</span>
          <span title={posOn ? undefined : t("scoring.notCounted")}>{t("scoring.colPlacement")}</span>
          <span className={cn(!gameOn && mutedCol)} title={gameOn ? undefined : t("scoring.notCounted")}>
            {t("scoring.colGamePoints")}
          </span>
          <span className={cn(!bonusOn && mutedCol)} title={bonusOn ? undefined : t("scoring.notCounted")}>
            {t("scoring.colBonus")}
          </span>
          {showTiebreak && <span>{t("scoring.colTiebreak")}</span>}
        </div>

        {sharedFirst && editable && (
          <p className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50/70 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <Users className="size-3.5 shrink-0" aria-hidden />
            {t("scoring.tieBanner", { count: tieGroups.get(1) ?? 0, place: ordinal(1) })}
          </p>
        )}

        <ul className="space-y-2">
          {seated.map((player) => {
            const row = draft[player.id] ?? { placement: 1, gamePoints: 0, bonus: 0, tiebreakPoints: 0 };
            const inTie = editable && (tieGroups.get(row.placement) ?? 0) > 1;
            const basePts = tiedBasePoints(row.placement, groupSize(row.placement), rules);
            // Live total under the event's formula — updates as the draft
            // changes, so scorers see exactly what standings will count.
            const counted = placementTotal(basePts, row.gamePoints, row.bonus, rules.components);
            return (
              <li
                key={player.id}
                className={cn(
                  "rounded-lg border p-2 sm:p-2.5",
                  inTie && "border-amber-300 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-950/20"
                )}
              >
                <div
                  className={cn(
                    "grid gap-2 sm:items-center",
                    showTiebreak
                      ? "sm:grid-cols-[1fr_104px_100px_84px_92px]"
                      : "sm:grid-cols-[1fr_120px_110px_90px]"
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <PlayerAvatar name={player.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{player.name}</span>
                      {inTie ? (
                        <span className="block text-xs font-medium text-amber-700 dark:text-amber-400">
                          {t("scoring.tieShared", { place: ordinal(row.placement) })} · +{counted} pts
                        </span>
                      ) : (
                        <span className="block text-xs tabular-nums text-muted-foreground" title={t("scoring.countedTotal")}>
                          +{counted} pts
                        </span>
                      )}
                    </span>
                  </div>
                  {/* sm:contents dissolves this wrapper on desktop so the
                      controls align into the parent grid columns */}
                  <div
                    className={cn(
                      "grid gap-2 sm:contents",
                      showTiebreak ? "grid-cols-4" : "grid-cols-3"
                    )}
                  >
                    <div className="space-y-0.5">
                      <Label htmlFor={`pl-${player.id}-${tableNumber}`} className="sr-only">
                        {t("scoring.placementFor", { name: player.name })}
                      </Label>
                      <Select
                        value={String(row.placement)}
                        disabled={!editable}
                        onValueChange={(v) => onDraftChange(player.id, { ...row, placement: Number(v) })}
                      >
                        <SelectTrigger
                          id={`pl-${player.id}-${tableNumber}`}
                          className="min-h-11"
                          aria-label={t("scoring.placementFor", { name: player.name })}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Array.from({ length: n }, (_, i) => i + 1).map((place) => (
                            <SelectItem key={place} value={String(place)}>
                              {ordinal(place)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor={`gp-${player.id}-${tableNumber}`} className="sr-only">
                        {t("scoring.gamePointsFor", { name: player.name })}
                      </Label>
                      <Input
                        id={`gp-${player.id}-${tableNumber}`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="any"
                        value={row.gamePoints}
                        disabled={!editable}
                        onChange={(e) => onDraftChange(player.id, { ...row, gamePoints: Math.max(0, Number(e.target.value) || 0) })}
                        className={cn("min-h-11 text-end tabular-nums", !gameOn && "opacity-60")}
                        aria-label={t("scoring.gamePointsFor", { name: player.name })}
                      />
                    </div>
                    <div>
                      <Label htmlFor={`bonus-${player.id}-${tableNumber}`} className="sr-only">
                        {t("scoring.bonusFor", { name: player.name })}
                      </Label>
                      <Input
                        id={`bonus-${player.id}-${tableNumber}`}
                        type="number"
                        inputMode="numeric"
                        step="any"
                        value={row.bonus}
                        disabled={!editable}
                        onChange={(e) => onDraftChange(player.id, { ...row, bonus: Number(e.target.value) || 0 })}
                        className={cn("min-h-11 text-end tabular-nums", !bonusOn && "opacity-60")}
                        aria-label={t("scoring.bonusAria", { name: player.name })}
                      />
                    </div>
                    {showTiebreak && (
                      <div>
                        <Label htmlFor={`tb-${player.id}-${tableNumber}`} className="sr-only">
                          {t("scoring.tiebreakFor", { name: player.name })}
                        </Label>
                        <Input
                          id={`tb-${player.id}-${tableNumber}`}
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          value={row.tiebreakPoints}
                          disabled={!editable}
                          onChange={(e) =>
                            onDraftChange(player.id, { ...row, tiebreakPoints: Math.max(0, Number(e.target.value) || 0) })
                          }
                          className="min-h-11 text-end tabular-nums"
                          aria-label={t("scoring.tiebreakFor", { name: player.name })}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>

        {showTiebreak && editable && (
          <p className="text-xs text-muted-foreground">{t("scoring.tiebreakHint")}</p>
        )}

        {gap && editable && (
          <p className="flex items-center gap-1.5 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="size-3.5" aria-hidden />
            {t("scoring.tieGap", { place: ordinal(gap.place), next: ordinal(gap.next) })}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {scoringRole !== "viewer" && (
            <Button
              className="min-h-11 gap-2"
              onClick={() => onSubmit(draft)}
              disabled={!editable || !allFilled || gap !== null || submitPending}
            >
              {submitPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
              {state === "MISSING" ? t("scoring.submit") : t("scoring.updateSubmission")}
            </Button>
          )}
          {scoringRole === "organizer" && (state === "PENDING_CONFIRM" || state === "DISPUTED") && (
            <Button variant="secondary" className="min-h-11 gap-2" onClick={onConfirm} disabled={confirmPending}>
              {confirmPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCheck className="size-4" aria-hidden />}
              {t("scoring.confirmLock")}
            </Button>
          )}
          {scoringRole === "organizer" && state === "LOCKED" && (
            <Button variant="outline" className="min-h-11 gap-2" onClick={onReopen} disabled={reopenPending}>
              {reopenPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <LockOpen className="size-4" aria-hidden />}
              {t("scoring.reopen")}
            </Button>
          )}
          {scoringRole !== "viewer" && state === "PENDING_CONFIRM" && (
            <Button
              variant="ghost"
              className="min-h-11 gap-2 text-muted-foreground hover:text-rose-700 dark:hover:text-rose-300"
              onClick={onReset}
              disabled={resetPending}
            >
              {resetPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Undo2 className="size-4" aria-hidden />}
              {t("scoring.reset")}
            </Button>
          )}
          {state === "PENDING_CONFIRM" && (
            <span className="text-xs text-muted-foreground">{t("scoring.pendingHint")}</span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
