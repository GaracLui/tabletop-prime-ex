"use client";

// TanStack Query hooks for the tournament domain.
// Mutations return honest toasts via onSuccess/onError (never fire-and-forget).
// Server error messages pass through as-is (they come from the API envelope);
// every client-composed success toast is localized via useI18n().

import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import * as api from "@/lib/tournament/client";
import { useI18n } from "@/lib/i18n";
import type { ApiError, ApiEventDetail, GenerateRoundOptions } from "@/lib/tournament/client";

const useQC = useQueryClient;

/** Stable server error codes → i18n keys. Known failures get localized
 * messages; unknown codes keep passing the server text through as-is. */
const ERROR_CODE_KEYS: Record<string, string> = {
  ORGANIZER_AUTH_REQUIRED: "auth.errors.required",
  ORGANIZER_AUTH_INVALID: "auth.errors.invalid",
  ORGANIZER_RATE_LIMITED: "auth.errors.rateLimited",
  SEAT_ROUND_NOT_EDITABLE: "errors.seats.roundNotEditable",
  SEAT_LOCKED_SCORES: "errors.seats.lockedScores",
  SEAT_PLAYER_NOT_SEATED: "errors.seats.notSeated",
  SEAT_PLAYER_ALREADY_SEATED: "errors.seats.alreadySeated",
  SEAT_PLAYER_INVALID: "errors.seats.invalidPlayer",
  SEAT_SAME_PLAYER: "errors.seats.samePlayer",
  SEAT_SAME_TABLE: "errors.seats.sameTable",
  SEAT_SAME_SEAT: "errors.seats.sameSeat",
  SEAT_BYE_LOCKED: "errors.seats.byeLocked",
  // Event settings guards
  TABLE_SIZES_LOCKED: "errors.settings.tableSizesLocked",
  ROUNDS_BELOW_CURRENT: "errors.settings.roundsBelowCurrent",
  ROUNDS_BELOW_BONUS: "errors.settings.roundsBelowBonus",
  RULES_LOCKED: "errors.settings.rulesLocked",
  // Lifecycle guards
  LIFECYCLE_INVALID_TRANSITION: "errors.lifecycle.invalidTransition",
  CHECKIN_TOO_FEW: "errors.lifecycle.checkinTooFew",
  FINISH_UNRESOLVED_SCORES: "errors.lifecycle.finishUnresolved",
  // Player guards
  ROSTER_CLOSED: "errors.players.rosterClosed",
  PLAYER_NAME_TAKEN: "errors.players.nameTaken",
  PLAYER_SEATED_DELETE_BLOCKED: "errors.players.seatedDeleteBlocked",
  // Pairing guards
  PAIRING_NEEDS_ACTIVE: "errors.pairing.needsActive",
  EVENT_FINISHED: "errors.pairing.eventFinished",
  ALL_ROUNDS_PAIRED: "errors.pairing.allRoundsPaired",
  PAIRING_BLOCKED_SCORES: "errors.pairing.blockedByScores",
  PAIRING_NEEDS_PLAYERS: "errors.pairing.needsPlayers",
  TABLE_OVERRIDE_INCOMPLETE: "errors.pairing.overrideIncomplete",
  // Seat-edit base guards
  SEAT_NEEDS_PAIRED: "errors.seats.needsPaired",
  SEAT_EVENT_FINISHED: "errors.seats.eventFinished",
  // Score guards
  SCORES_FROZEN: "errors.scores.frozen",
  BYE_AUTO_SCORED: "errors.scores.byeAuto",
  SCORE_VALIDATION: "errors.scores.validation",
  NOTHING_TO_CONFIRM: "errors.scores.nothingToConfirm",
  NOTHING_TO_REOPEN: "errors.scores.nothingToReopen",
  RESET_NEEDS_REOPEN: "errors.scores.resetNeedsReopen",
  RESET_NEEDS_RESOLVE: "errors.scores.resetNeedsResolve",
  // Judge-call guards
  CALLS_CLOSED: "errors.calls.closed",
  CALL_ALREADY_OPEN: "errors.calls.alreadyOpen",
  CALL_ALREADY_RESOLVED: "errors.calls.alreadyResolved",
  CALL_NOT_OPEN: "errors.calls.notOpen",
  TABLE_NOT_SEATED: "errors.calls.tableNotSeated",
  CALL_RATE_LIMITED: "errors.calls.rateLimited",
  CODE_NOT_FOUND: "errors.calls.codeNotFound",
  NOTE_NOT_FOUND: "errors.calls.noteNotFound",
  NOTE_RATE_LIMITED: "errors.calls.noteRateLimited",
  // Staff account guards
  STAFF_AUTH_INVALID: "errors.staff.invalid",
  STAFF_RATE_LIMITED: "errors.staff.rateLimited",
  STAFF_NAME_TAKEN: "errors.staff.nameTaken",
  STAFF_NOT_FOUND: "errors.staff.notFound",
  STAFF_NOT_SCORER: "errors.staff.notScorer",
  SCORER_ORGANIZER_ONLY_ACTION: "errors.staff.scorerOrganizerOnly",
  // Ownership guards (account layer)
  EVENT_NOT_OWNER: "errors.owner.notOwner",
  EVENT_ALREADY_CLAIMED: "errors.owner.alreadyClaimed",
  OWNER_KEY_REQUIRED: "errors.owner.keyRequired",
  // Bonus-round guards
  BONUS_NEEDS_ACTIVE: "errors.bonus.needsActive",
  BONUS_EVENT_FINISHED: "errors.bonus.eventFinished",
  BONUS_PLAYERS_INVALID: "errors.bonus.playersInvalid",
  BONUS_PAIRING_CONFLICT: "errors.bonus.pairingConflict",
  BONUS_NOT_BONUS: "errors.bonus.notBonus",
  BONUS_HAS_LOCKED_SCORES: "errors.bonus.hasLockedScores",
  // Round timer guards
  TIMER_NOT_ACTIVE: "errors.timer.notActive",
  // Self check-in guards (venue kiosk)
  CHECKIN_NOT_OPEN: "errors.checkin.notOpen",
  CHECKIN_PLAYER_DROPPED: "errors.checkin.dropped",
  CHECKIN_PLAYER_NOT_FOUND: "errors.checkin.notFound",
  CHECKIN_RATE_LIMITED: "errors.generic.rateLimited",
  // Generic
  RATE_LIMITED: "errors.generic.rateLimited",
  VALIDATION: "errors.generic.validation",
};

export function useEvents() {
  return useQuery({
    queryKey: ["events"],
    queryFn: api.listEvents,
  });
}

export function useEvent(eventId: string | null) {
  return useQuery({
    queryKey: ["event", eventId],
    queryFn: () => api.getEvent(eventId!),
    enabled: !!eventId,
    // Multi-screen venues (judge phone + organizer laptop + public screen):
    // keep the workspace honest with light polling.
    refetchInterval: 30_000,
  });
}

export function useStandings(eventId: string | null) {
  return useQuery({
    queryKey: ["standings", eventId],
    queryFn: () => api.getStandings(eventId!),
    enabled: !!eventId,
    refetchInterval: 30_000,
  });
}

export function useShareView(code: string | null) {
  return useQuery({
    queryKey: ["share", code],
    queryFn: () => api.getShareView(code!),
    enabled: !!code,
    // Venue screen: brisk polling so results appear as tables lock.
    refetchInterval: 15_000,
    retry: (failureCount, error) => {
      // A 404 for the code is a final answer — don't hammer the server.
      if (error instanceof Error && "status" in error && (error as ApiError).status === 404) return false;
      return failureCount < 2;
    },
  });
}

/** R75 — one player's public journey for the venue stats dialog. Mounted only
 *  while the dialog is open; keeps the venue's 15 s heartbeat so a table that
 *  locks while the visitor is reading shows up without a manual refresh.
 *  A 404 is final (hidden standings or unknown player) — no retry storm. */
export function usePublicPlayerJourney(code: string | null, playerId: string | null) {
  return useQuery({
    queryKey: ["share-journey", code, playerId],
    queryFn: () => api.getPublicPlayerJourney(code!, playerId!),
    enabled: !!code && !!playerId,
    refetchInterval: 15_000,
    retry: (failureCount, error) => {
      if (error instanceof Error && "status" in error && (error as ApiError).status === 404) return false;
      return failureCount < 2;
    },
  });
}

export function useJudgeCalls(eventId: string | null) {
  return useQuery({
    queryKey: ["judge-calls", eventId],
    queryFn: () => api.getJudgeCalls(eventId!),
    enabled: !!eventId,
    // Queue freshness: an open call should surface fast on staff screens.
    refetchInterval: 10_000,
  });
}

/** Notes thread of one judge call — fetched only while the thread is expanded. */
export function useJudgeNotes(callId: string | null) {
  return useQuery({
    queryKey: ["judge-notes", callId],
    queryFn: () => api.getJudgeNotes(callId!),
    enabled: !!callId,
  });
}

function useInvalidateEvent() {
  const qc = useQueryClient();
  return (eventId: string) => {
    qc.invalidateQueries({ queryKey: ["event", eventId] });
    qc.invalidateQueries({ queryKey: ["standings", eventId] });
    qc.invalidateQueries({ queryKey: ["events"] });
    qc.invalidateQueries({ queryKey: ["judge-calls", eventId] });
  };
}

export function useToMessage() {
  const { t } = useI18n();
  return (err: unknown): string => {
    const e = err as ApiError;
    // Localized mapping first (error-code i18n); fall back to server text.
    const mapped = e?.code && ERROR_CODE_KEYS[e.code] ? t(ERROR_CODE_KEYS[e.code] as never) : null;
    let msg = mapped || e?.message || t("toasts.somethingWrong");
    if (e?.details && e.details.length > 0) {
      msg += ` — ${e.details.slice(0, 3).join("; ")}`;
    }
    return msg;
  };
}

const STATUS_TOAST_KEY = {
  DRAFT: "toasts.statusDraft",
  CHECK_IN: "toasts.statusCheckIn",
  ACTIVE: "toasts.statusActive",
  FINISHED: "toasts.statusFinished",
} as const;

export function useCreateEvent(onCreated: (id: string) => void) {
  const qc = useQC();
  const { t } = useI18n();
  const toMessage = useToMessage();
  return useMutation({
    mutationFn: api.createEvent,
    onSuccess: (event) => {
      toast.success(t("toasts.eventCreated", { name: event.name }));
      qc.invalidateQueries({ queryKey: ["events"] });
      onCreated(event.id);
    },
    onError: (err) => toast.error(toMessage(err)),
  });
}

export function useDeleteEvent(onDone?: () => void) {
  const qc = useQC();
  const { t } = useI18n();
  const toMessage = useToMessage();
  return useMutation({
    mutationFn: ({ eventId, passcode }: { eventId: string; passcode?: string }) =>
      api.deleteEvent(eventId, passcode ? { passcode } : undefined),
    onSuccess: () => {
      toast.success(t("toasts.eventDeleted"));
      qc.invalidateQueries({ queryKey: ["events"] });
      onDone?.();
    },
    onError: (err) => toast.error(toMessage(err)),
  });
}

/** Adopt an event onto this device (ownership layer): stops being listed on
 *  every browser, deletion becomes owner-key/passcode gated. `onClaimed`
 *  (R104) lets the workspace open the recovery-key save ritual the moment
 *  the claim lands — one device, one key, saved once. */
export function useClaimEvent(eventId: string, opts: { onClaimed?: () => void } = {}) {
  const qc = useQC();
  const { t } = useI18n();
  const toMessage = useToMessage();
  return useMutation({
    mutationFn: () => api.claimEvent(eventId),
    onSuccess: () => {
      toast.success(t("toasts.eventClaimed"));
      qc.invalidateQueries({ queryKey: ["event", eventId] });
      qc.invalidateQueries({ queryKey: ["events"] });
      opts.onClaimed?.();
    },
    onError: (err) => toast.error(toMessage(err)),
  });
}

export function useEventActions(eventId: string) {
  const { t } = useI18n();
  const toMessage = useToMessage();
  const invalidate = useInvalidateEvent();
  const qc = useQC();

  const setStatus = useMutation({
    mutationFn: (status: string) => api.setStatus(eventId, status),
    onSuccess: ({ status }) => {
      const key = STATUS_TOAST_KEY[status as keyof typeof STATUS_TOAST_KEY] ?? "toasts.statusActive";
      toast.success(t("toasts.statusNow", { status: t(key) }));
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const setRoundTimer = useMutation({
    mutationFn: ({ action, durationMin }: { action: "start" | "stop"; durationMin?: number }) =>
      api.setRoundTimer(eventId, action, durationMin),
    onSuccess: (data, vars) => {
      if (vars.action === "start") {
        toast.success(t("toasts.timerStarted", { minutes: data.roundTimer?.durationMin ?? vars.durationMin ?? 0 }));
      } else {
        toast.success(t("toasts.timerStopped"));
      }
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const updateEvent = useMutation({
    mutationFn: (body: Parameters<typeof api.updateEvent>[1]) => api.updateEvent(eventId, body),
    onSuccess: () => {
      toast.success(t("toasts.eventUpdated"));
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const addPlayers = useMutation({
    mutationFn: (body: Parameters<typeof api.addPlayers>[1]) => api.addPlayers(eventId, body),
    onSuccess: (players) => {
      toast.success(
        players.length === 1
          ? t("toasts.addedOne", { name: players[0].name })
          : t("toasts.addedMany", { count: players.length })
      );
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const updatePlayer = useMutation({
    mutationFn: ({ playerId, body }: { playerId: string; body: Parameters<typeof api.updatePlayer>[2] }) =>
      api.updatePlayer(eventId, playerId, body),
    onSuccess: () => invalidate(eventId),
    onError: (err) => toast.error(toMessage(err)),
  });

  // R72 auto-split: one POST re-tags the roster into pools; the dialog shows
  // the resulting split from the response, the caches refresh around it.
  const assignGroups = useMutation({
    mutationFn: (body: Parameters<typeof api.assignGroups>[1]) => api.assignGroups(eventId, body),
    onSuccess: (res) => {
      toast.success(
        t("toasts.groupsAssigned", {
          count: res.updated,
          pools: res.pools.map((p) => `${p.label} (${p.count})`).join(" · "),
        }),
        { duration: 7000 }
      );
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const deletePlayer = useMutation({
    mutationFn: (playerId: string) => api.deletePlayer(eventId, playerId),
    onSuccess: () => {
      toast.success(t("toasts.playerRemoved"));
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const checkInAll = useMutation({
    mutationFn: async (checkedIn: boolean) => {
      // Batch check-OUT wipes everyone's status at once — capture exactly who
      // was present BEFORE, so the toast's Undo restores that same set
      // instead of the dishonest "check everyone back in".
      const prevCheckedIds = checkedIn
        ? null
        : (qc.getQueryData<ApiEventDetail>(["event", eventId])?.players ?? [])
            .filter((p) => !p.dropped && p.checkedIn)
            .map((p) => p.id);
      const result = await api.checkInAllPlayers(eventId, checkedIn);
      return { ...result, prevCheckedIds };
    },
    onSuccess: ({ updated, checkedIn, prevCheckedIds }) => {
      toast.success(
        checkedIn
          ? t("toasts.batchCheckedIn", { count: updated })
          : t("toasts.batchUnchecked", { count: updated }),
        !checkedIn && prevCheckedIds && prevCheckedIds.length > 0
          ? {
              duration: 9000,
              action: {
                label: t("toasts.undo"),
                onClick: () => {
                  // Sequential restores — one PATCH per player keeps the
                  // SQLite writer happy even for a full 40-table roster.
                  void (async () => {
                    const loadingId = toast.loading(t("toasts.checkinRestoring"));
                    let ok = 0;
                    for (const id of prevCheckedIds) {
                      try {
                        await api.updatePlayer(eventId, id, { checkedIn: true });
                        ok += 1;
                      } catch {
                        // Keep going; the final toast reports the honest tally.
                      }
                    }
                    qc.invalidateQueries({ queryKey: ["event", eventId] });
                    qc.invalidateQueries({ queryKey: ["events"] });
                    if (ok === prevCheckedIds.length) {
                      toast.success(t("toasts.checkinRestored", { count: ok }), { id: loadingId });
                    } else {
                      toast.warning(
                        t("toasts.checkinRestoredPartial", { ok, total: prevCheckedIds.length }),
                        { id: loadingId }
                      );
                    }
                  })();
                },
              },
            }
          : undefined
      );
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const generateRound = useMutation({
    mutationFn: (opts: GenerateRoundOptions) => api.generateRound(eventId, opts),
    onSuccess: (result) => {
      const parts: string[] = [t("toasts.roundPaired", { n: result.roundNumber })];
      // R80 bracket: pools too small for a bracket sat this round out — say
      // so honestly instead of letting the organizer wonder where they went.
      if (result.skippedPools?.length) {
        parts.push(t("rounds.bracketSkipped", { count: result.skippedPools.length }));
      }
      if (result.rematchCount === 0) parts.push(t("toasts.noRematch"));
      else if (result.rematchCount === 1) parts.push(t("toasts.rematchOne"));
      else parts.push(t("toasts.rematchMany", { count: result.rematchCount }));
      // R85: named BYEs get their own mention so the organizer can tell
      // their hand-picks from the engine's odd-count byes at a glance.
      if (result.manualByes === 1) parts.push(t("toasts.manualByesOne"));
      else if (result.manualByes > 1) parts.push(t("toasts.manualByesMany", { count: result.manualByes }));
      if (result.byes > 0) {
        if (result.byeAwardMode === "average") {
          parts.push(
            result.byes === 1 ? t("toasts.byeAvgOne") : t("toasts.byeAvgMany", { count: result.byes })
          );
        } else {
          const n = result.byePoints ?? 0;
          parts.push(
            result.byes === 1
              ? t("toasts.byesOne", { n })
              : t("toasts.byesMany", { count: result.byes, n })
          );
        }
      }
      toast.success(parts.join(" "), { duration: 6000 });
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err), { duration: 7000 }),
  });

  const createBonusRound = useMutation({
    mutationFn: (body: Parameters<typeof api.createBonusRound>[1]) => api.createBonusRound(eventId, body),
    onSuccess: (result) => {
      const exhibition = result.countsTowardStandings === false;
      const first = exhibition
        ? result.tables === 1
          ? t("toasts.bonusCreatedExhibitionOne", { label: result.label })
          : t("toasts.bonusCreatedExhibitionMany", { label: result.label, count: result.tables })
        : result.tables === 1
          ? t("toasts.bonusCreatedOne", { label: result.label })
          : t("toasts.bonusCreatedMany", { label: result.label, count: result.tables });
      const parts: string[] = [first];
      if (result.byes > 0) {
        if (result.byeAwardMode === "average") {
          parts.push(
            result.byes === 1 ? t("toasts.byeAvgOne") : t("toasts.byeAvgMany", { count: result.byes })
          );
        } else {
          const n = result.byePoints ?? 0;
          parts.push(
            result.byes === 1
              ? t("toasts.byesOne", { n })
              : t("toasts.byesMany", { count: result.byes, n })
          );
        }
      }
      toast.success(parts.join(" "), { duration: 6000 });
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err), { duration: 7000 }),
  });

  const deleteBonusRound = useMutation({
    mutationFn: (round: number) => api.deleteBonusRound(eventId, round),
    onSuccess: (r) => {
      toast.success(r.label ? t("toasts.bonusRemoved", { label: `“${r.label}”` }) : t("toasts.bonusRemovedNoLabel"));
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const unpairRound = useMutation({
    mutationFn: (round: number) => api.unpairRound(eventId, round),
    onSuccess: (r) => {
      toast.success(t("toasts.roundUnpaired", { n: r.unpaired }));
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const swapSeats = useMutation({
    mutationFn: ({ round, a, b }: { round: number; a: string; b: string }) =>
      api.swapSeats(eventId, round, [a, b]),
    // Success toast lives with the only caller (Rounds tab seat editing), so
    // it can resolve player names AND carry the one-click Undo action.
    onSuccess: () => invalidate(eventId),
    onError: (err) => toast.error(toMessage(err), { duration: 7000 }),
  });

  const replaceSeat = useMutation({
    mutationFn: ({ round, removePlayerId, addPlayerId }: { round: number; removePlayerId: string; addPlayerId: string }) =>
      api.replaceSeat(eventId, round, removePlayerId, addPlayerId),
    onSuccess: (r) => {
      const nameOf = (id: string) =>
        qc.getQueryData<ApiEventDetail>(["event", eventId])?.players.find((p) => p.id === id)?.name ?? "?";
      const remove = nameOf(r.removePlayerId);
      const add = nameOf(r.addPlayerId);
      if (r.tableNumber === 0) {
        toast.success(t("toasts.seatReplacedBye", { remove, add }));
      } else if (r.displacedToBye) {
        toast.success(t("toasts.seatReplacedTrade", { remove, add, n: r.tableNumber }));
      } else {
        toast.success(t("toasts.seatReplaced", { remove, add, n: r.tableNumber }));
      }
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err), { duration: 7000 }),
  });

  const submitScore = useMutation({
    mutationFn: (payload: api.ScoreSubmitPayload) => api.submitScore(eventId, payload),
    onSuccess: (score) => {
      if (score.state === "DISPUTED") {
        toast.warning(t("toasts.disputed"), { duration: 7000 });
      } else {
        toast.success(t("toasts.submitted", { n: score.tableNumber }));
      }
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err), { duration: 7000 }),
  });

  const confirmScore = useMutation({
    mutationFn: (pairingId: string) => api.confirmScore(eventId, pairingId),
    onSuccess: (score) => {
      toast.success(t("toasts.confirmed", { n: score.tableNumber }));
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const reopenScore = useMutation({
    mutationFn: (pairingId: string) => api.reopenScore(eventId, pairingId),
    onSuccess: (score) => {
      toast.success(t("toasts.reopened", { n: score.tableNumber }));
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const resetScore = useMutation({
    mutationFn: (pairingId: string) => api.resetScore(eventId, pairingId),
    onSuccess: (score) => {
      toast.success(t("toasts.scoreReset", { n: score.tableNumber }));
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  return {
    setStatus,
    setRoundTimer,
    updateEvent,
    addPlayers,
    updatePlayer,
    assignGroups,
    deletePlayer,
    checkInAll,
    generateRound,
    unpairRound,
    swapSeats,
    replaceSeat,
    createBonusRound,
    deleteBonusRound,
    submitScore,
    confirmScore,
    reopenScore,
    resetScore,
  };
}

export function useJudgeCallActions(eventId: string) {
  const qc = useQC();
  const { t } = useI18n();
  const toMessage = useToMessage();
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["judge-calls", eventId] });
    qc.invalidateQueries({ queryKey: ["share"] });
  };

  const resolve = useMutation({
    mutationFn: api.resolveJudgeCall,
    onSuccess: (call) => {
      toast.success(t("toasts.callResolved", { n: call.tableNumber }));
      invalidate();
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const reopen = useMutation({
    mutationFn: api.reopenJudgeCall,
    onSuccess: (call) => {
      toast.success(t("toasts.callReopened", { n: call.tableNumber }));
      invalidate();
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const dismiss = useMutation({
    mutationFn: api.dismissJudgeCall,
    onSuccess: () => {
      toast.success(t("toasts.callDismissed"));
      invalidate();
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const assign = useMutation({
    mutationFn: ({ callId, assignee }: { callId: string; assignee: string | null }) =>
      api.assignJudgeCall(callId, assignee),
    onSuccess: (call) => {
      toast.success(
        call.assignee
          ? t("toasts.callClaimed", { n: call.tableNumber, name: call.assignee })
          : t("toasts.callReleased", { n: call.tableNumber })
      );
      invalidate();
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  return { resolve, reopen, dismiss, assign };
}

/** Staff notes for one call: add / delete, keyed to the call's thread. */
export function useJudgeNoteActions(callId: string) {
  const qc = useQC();
  const { t } = useI18n();
  const toMessage = useToMessage();
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["judge-notes", callId] });
    qc.invalidateQueries({ queryKey: ["judge-calls"] });
  };

  const add = useMutation({
    mutationFn: ({ author, text }: { author: string; text: string }) => api.addJudgeNote(callId, author, text),
    onSuccess: () => {
      toast.success(t("toasts.noteAdded"));
      invalidate();
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const remove = useMutation({
    mutationFn: (noteId: string) => api.deleteJudgeNote(callId, noteId),
    onSuccess: () => {
      toast.success(t("toasts.noteDeleted"));
      invalidate();
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  return { add, remove };
}

const STAFF_NAME_KEY = "tt-staff-name";

/** The staff member's typed-in name for claims & note authors (per browser).
 * Fallback for events without staff accounts — when an account is signed in,
 * the verified identity takes over (see useStaffIdentity). */
export function useStaffName(): [string, (name: string) => void] {
  const [name, setName] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    try {
      return window.localStorage.getItem(STAFF_NAME_KEY) ?? "";
    } catch {
      return "";
    }
  });

  const save = useCallback((next: string) => {
    const trimmed = next.trim().slice(0, 40);
    setName(trimmed);
    try {
      if (trimmed) window.localStorage.setItem(STAFF_NAME_KEY, trimmed);
      else window.localStorage.removeItem(STAFF_NAME_KEY);
    } catch {
      // Storage unavailable (private mode) — the name just won't persist.
    }
  }, []);

  return [name, save];
}

// ---------- Staff accounts (the real account layer) ----------

/** Organizer-only roster of named staff accounts. */
export function useStaffList(eventId: string | null) {
  return useQuery({
    queryKey: ["staff", eventId],
    queryFn: () => api.listStaff(eventId!),
    enabled: !!eventId,
  });
}

/** Public names of active staff — the sign-in picker on judge devices. */
export function useStaffNames(eventId: string | null) {
  return useQuery({
    queryKey: ["staff-names", eventId],
    queryFn: () => api.listStaffNames(eventId!),
    enabled: !!eventId,
    staleTime: 60_000,
  });
}

/** Staff CRUD with honest toasts (organizer-gated server-side). */
export function useStaffActions(eventId: string) {
  const qc = useQC();
  const { t } = useI18n();
  const toMessage = useToMessage();
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["staff", eventId] });
    qc.invalidateQueries({ queryKey: ["staff-names", eventId] });
  };

  const add = useMutation({
    mutationFn: (body: { name: string; role: "JUDGE" | "ORGANIZER"; canEnterScores?: boolean }) =>
      api.addStaff(eventId, body),
    onSuccess: (member) => {
      toast.success(t("toasts.staffAdded", { name: member.name }));
      invalidate();
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const update = useMutation({
    mutationFn: ({ staffId, body }: { staffId: string; body: Parameters<typeof api.updateStaff>[2] }) =>
      api.updateStaff(eventId, staffId, body),
    onSuccess: (member, vars) => {
      if (vars.body.resetCode && member.code) {
        toast.success(t("toasts.staffCodeReset", { name: member.name }));
      } else if (vars.body.canEnterScores !== undefined) {
        // Specific toast for the score-runner toggle — the generic "updated"
        // would leave the organizer guessing what changed.
        toast.success(
          member.canEnterScores
            ? t("toasts.staffScorerOn", { name: member.name })
            : t("toasts.staffScorerOff", { name: member.name })
        );
      } else {
        toast.success(t("toasts.staffUpdated", { name: member.name }));
      }
      invalidate();
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const remove = useMutation({
    mutationFn: (staffId: string) => api.deleteStaff(eventId, staffId),
    onSuccess: () => {
      toast.success(t("toasts.staffRemoved"));
      invalidate();
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  return { add, update, remove };
}

export interface StaffSignInResult {
  identity: api.StaffIdentity;
  role: string;
}

/**
 * Sign-in / sign-out of a named staff account for one event.
 * The identity lives in sessionStorage (same trust level as the passcode):
 * verified once by the server, then carried on every request for
 * authoritative attribution and judge-call authority.
 */
export function useStaffIdentity(eventId: string) {
  const { t } = useI18n();
  const toMessage = useToMessage();

  const signIn = useMutation({
    mutationFn: async ({ staffId, code }: { staffId: string; code: string }) => {
      const result = await api.verifyStaffCode(eventId, staffId, code);
      const identity: api.StaffIdentity = {
        id: staffId,
        name: result.name,
        role: result.role,
        canEnterScores: result.canEnterScores,
        code,
      };
      return { identity, role: result.role } satisfies StaffSignInResult;
    },
    onSuccess: ({ identity }) => {
      api.storeStaffIdentity(eventId, identity);
      toast.success(t("toasts.staffSignedIn", { name: identity.name }));
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  const signOut = useMutation({
    mutationFn: async () => {
      api.clearStaffIdentity(eventId);
      return true;
    },
    onSuccess: () => toast.success(t("toasts.staffSignedOut")),
  });

  return { signIn, signOut };
}

export function useSetPublished(eventId: string) {
  const invalidate = useInvalidateEvent();
  const { t } = useI18n();
  const toMessage = useToMessage();
  return useMutation({
    mutationFn: (published: boolean) => api.updateEvent(eventId, { published }),
    onSuccess: (_data, published) => {
      toast.success(published ? t("toasts.publishedVisible") : t("toasts.publishedHidden"));
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err)),
  });
}

/** Generic event-settings patch with cache invalidation — used by dialogs
 * that own their success/error messaging (e.g. the share dialog's public
 * address editor). */
export function useUpdateEvent(eventId: string) {
  const invalidate = useInvalidateEvent();
  return useMutation({
    mutationFn: (body: Parameters<typeof api.updateEvent>[1]) => api.updateEvent(eventId, body),
    onSuccess: () => invalidate(eventId),
  });
}

export function useOrganizerAuth(eventId: string) {
  const qc = useQC();
  const { t } = useI18n();
  const toMessage = useToMessage();
  const invalidate = useInvalidateEvent();

  /** Lock-screen check: verify with the server, then keep the passcode for
   * this tab's session. Stored only after an explicit server success. */
  const verify = useMutation({
    mutationFn: (passcode: string) => api.verifyOrganizerPasscode(eventId, passcode),
    onSuccess: (result, passcode) => {
      if (result.valid) {
        api.storePasscode(eventId, passcode);
        toast.success(t("auth.toasts.unlocked"));
      }
    },
    onError: (err) => toast.error(toMessage(err)),
  });

  /** Set (string) or remove (null). The header passcode comes from the
   * session store, so removing/changing requires being unlocked. */
  const setPasscode = useMutation({
    mutationFn: (passcode: string | null) => api.updateEvent(eventId, { organizerPasscode: passcode }),
    onSuccess: (_data, passcode) => {
      if (passcode === null) {
        api.clearStoredPasscode(eventId);
        toast.success(t("auth.toasts.removed"));
      } else {
        api.storePasscode(eventId, passcode);
        toast.success(t("auth.toasts.added"));
      }
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err), { duration: 7000 }),
  });

  /** Change when a code already exists: verify old first, then store new.
   * Both calls carry the explicitly typed current passcode — a wrong
   * "current" is an inline dialog error, never an auto-lock of the workspace. */
  const changePasscode = useMutation({
    mutationFn: ({ current, next }: { current: string; next: string }) =>
      api.verifyOrganizerPasscode(eventId, current).then((r) => {
        if (!r.valid) {
          const err = new Error("current passcode check failed") as ApiError;
          err.code = "ORGANIZER_AUTH_INVALID";
          throw err;
        }
        return api.updateEvent(eventId, { organizerPasscode: next }, { passcode: current });
      }),
    onSuccess: (_data, vars) => {
      api.storePasscode(eventId, vars.next);
      toast.success(t("auth.toasts.changed"));
      invalidate(eventId);
    },
    onError: (err) => toast.error(toMessage(err), { duration: 7000 }),
  });

  return { verify, setPasscode, changePasscode };
}

export function useJudgeCallFromShare(code: string) {
  const qc = useQC();
  return useMutation({
    mutationFn: (body: { tableNumber: number; message?: string | null }) => api.createJudgeCall(code, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["share", code] });
    },
    // Toasts are handled at the call site (share view) for custom wording.
    onError: () => {},
  });
}

export function useSelfCheckIn(code: string) {
  const qc = useQC();
  return useMutation({
    mutationFn: (playerId: string) => api.selfCheckIn(code, playerId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["share", code] });
    },
    // Toasts are handled at the call site (kiosk card) for custom wording.
    onError: () => {},
  });
}

// ---------- Organizer accounts (PROD-002 — the optional durable identity) ----------

/** The signed-in organizer account ({ account: null } = anonymous). Lightly
 *  cached; register/login/logout invalidate it plus the events list (the
 *  list merges account-owned events once signed in). */
export function useAccount() {
  return useQuery({
    queryKey: ["auth", "me"],
    queryFn: api.getAccount,
    staleTime: 60_000,
  });
}

/** Account mutations. Form-level messaging lives in the account dialog (it
 *  maps the stable server codes to localized copy); these mutations only
 *  keep the caches honest after an auth flip. */
export function useAccountActions() {
  const qc = useQC();
  const invalidate = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["auth", "me"] });
    void qc.invalidateQueries({ queryKey: ["events"] });
  }, [qc]);
  const register = useMutation({ mutationFn: api.registerAccount, onSuccess: invalidate });
  const login = useMutation({ mutationFn: api.loginAccount, onSuccess: invalidate });
  const logout = useMutation({ mutationFn: api.logoutAccount, onSuccess: invalidate });
  const claimDeviceEvents = useMutation({ mutationFn: api.claimDeviceEvents, onSuccess: invalidate });
  return { register, login, logout, claimDeviceEvents };
}
