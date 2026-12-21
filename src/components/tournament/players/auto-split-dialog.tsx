"use client";

// UX-003 (audit): extracted from players-tab.tsx — the R72 auto-split dialog.
// All pool/scope/label state is internal and reset on every open (the tab
// already enforced "fresh defaults every open"; that contract moves here
// verbatim). The honest preview keeps the exact snake walk the server runs.

import { useMemo, useState } from "react";
import { Check, Loader2, Split } from "lucide-react";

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
import { useEventActions } from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function AutoSplitDialog({
  eventId,
  activeCount,
  ungroupedCount,
}: {
  eventId: string;
  activeCount: number;
  ungroupedCount: number;
}) {
  const { t } = useI18n();
  const actions = useEventActions(eventId);
  const [open, setOpen] = useState(false);
  const [splitPools, setSplitPools] = useState(2);
  const [splitMode, setSplitMode] = useState<"snake" | "random">("snake");
  const [splitScope, setSplitScope] = useState<"ungrouped" | "all">("ungrouped");
  const [splitLabels, setSplitLabels] = useState("");

  const splitScopeCount = splitScope === "all" ? activeCount : ungroupedCount;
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

  // Reset only on the open transition (in the event handler, not an effect —
  // react-hooks/refs guidance: setState during events, not render cascades).
  // Mirrors the tab's old contract: a stale pool count from last night must
  // not silently re-tag tonight's roster. Both open paths (trigger click,
  // programmatic open) flow through onOpenChange, so every open starts fresh.
  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setSplitPools(2);
      setSplitMode("snake");
      setSplitScope("ungrouped");
      setSplitLabels("");
    }
  }

  function applyAutoSplit() {
    actions.assignGroups.mutate(
      {
        pools: splitPools,
        mode: splitMode,
        scope: splitScope,
        ...(splitLabelsFinal && { labels: splitLabelsFinal }),
      },
      {
        onSuccess: () => setOpen(false),
      }
    );
  }

  // R72 auto-split: the one-tap answer to "20 in A, 19 in B". The roster
  // count gate keeps it out of rosters where it has nothing to do.
  if (activeCount < 2) return null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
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
            { value: "ungrouped", label: t("groups.autoScopeUngrouped"), hint: t("groups.autoScopeUngroupedHint", { count: ungroupedCount }) },
            { value: "all", label: t("groups.autoScopeAll"), hint: t("groups.autoScopeAllHint", { count: activeCount }) },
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
          <Button variant="outline" className="min-h-11" onClick={() => setOpen(false)}>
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
  );
}
