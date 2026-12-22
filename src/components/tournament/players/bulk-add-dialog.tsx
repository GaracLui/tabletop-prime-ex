"use client";

// UX-003 (audit): extracted from players-tab.tsx — the bulk paste dialog is a
// self-contained unit: its own draft state, its own tier-mode ceiling logic
// and its own mutation. The draft survives close/cancel exactly as before
// (the state used to live in the tab; it now lives here and the native
// dialog keeps content mounted, so nothing resets behind the user's back).

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ListPlus, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useEventActions } from "@/hooks/use-tournament";
import { useTierMode } from "@/components/tournament/tier-mode";
import { useI18n } from "@/lib/i18n";
import { asEventTier, playerLimitFor, slotsLeftFor, type EventTier } from "@/lib/tiers";

export function BulkAddDialog({
  eventId,
  rosterCount,
  tier: tierRaw,
}: {
  eventId: string;
  rosterCount: number;
  /** The event's plan tier (PROD-001) — picks the roster ceiling this
   *  dialog counts down against. */
  tier: EventTier;
}) {
  const { t } = useI18n();
  const actions = useEventActions(eventId);
  const [open, setOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [bulkGroup, setBulkGroup] = useState("");

  // Monetization R102 — mode-aware free-plan ceiling. The SERVER decides the
  // mode (TIER_ENFORCEMENT via the layout context); this UI only mirrors it.
  const tierMode = useTierMode();
  const blockMode = tierMode === "block";
  // PROD-001: the ceiling is the event's own tier's (free 32 / Pro 128).
  const tier = asEventTier(tierRaw);
  const limit = playerLimitFor(tier);
  const left = slotsLeftFor(tier, rosterCount);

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
          setOpen(false);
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
  const bulkNames = useMemo(
    () => bulkText.split("\n").map((n) => n.trim()).filter(Boolean),
    [bulkText]
  );
  const bulkOverCap = bulkNames.length > left;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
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
          {/* Plan ceiling (R102 → PROD-001): block mode warns and disables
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
                {t(tier === "pro" ? "players.capBulkOverPro" : "players.capBulkOver", { left })}
              </p>
            ) : (
              <p
                className="rounded-md border border-amber-300 bg-amber-50/70 px-2.5 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                role="status"
                data-testid="bulk-cap-soft"
              >
                {t(tier === "pro" ? "players.capBulkOverSoftPro" : "players.capBulkOverSoft", { left: Math.max(left, 0) })}
              </p>
            )
          ) : (
            left < limit &&
            left > 0 && (
              <p className="text-xs text-muted-foreground">
                {t(tier === "pro" ? "players.capSlotsLeftPro" : "players.capSlotsLeft", { n: left, limit })}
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
          <Button variant="outline" className="min-h-11" onClick={() => setOpen(false)}>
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
  );
}
