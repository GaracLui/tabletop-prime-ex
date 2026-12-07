"use client";

// Scoring rules editor: placement points per rank, BYE points, the
// tied-placement points policy, and an ordered standings-tiebreaker list.
// Server freezes rules once any table is confirmed — the dialog shows that
// state honestly instead of letting the user hit a dead-end save.

import { useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, BellRing, Loader2, Lock, Plus, Settings2, Sigma, Trash2 } from "lucide-react";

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useEventActions } from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail } from "@/lib/tournament/client";
import { TIEBREAKER_VALUES, type ByeAwardMode, type ScoreComponents, type ScoringRules, type TiedPlacementPolicy, type Tiebreaker } from "@/lib/tournament/types";
import { cn } from "@/lib/utils";

const MAX_TIEBREAKERS = 5;

export function ScoringRulesDialog({ event }: { event: ApiEventDetail }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="min-h-11 gap-2">
          <Settings2 className="size-4" aria-hidden />
          {t("standings.rulesBtn")}
        </Button>
      </DialogTrigger>
      {/* Radix unmounts content when closed, so RulesForm re-initializes
          from the latest event props on every open — no sync effect needed. */}
      {open && <RulesForm event={event} onClose={() => setOpen(false)} />}
    </Dialog>
  );
}

function RulesForm({ event, onClose }: { event: ApiEventDetail; onClose: () => void }) {
  const { t, ordinal } = useI18n();
  const actions = useEventActions(event.id);
  const [points, setPoints] = useState<number[]>(event.scoringRules.placementPoints);
  const [byePoints, setByePoints] = useState(event.scoringRules.byePoints);
  const [byeMode, setByeMode] = useState<ByeAwardMode>(event.scoringRules.byeAwardMode === "average" ? "average" : "fixed");
  const [policy, setPolicy] = useState<TiedPlacementPolicy>(
    event.scoringRules.tiedPlacementPolicy === "split" ? "split" : "each"
  );
  const [tiebreakers, setTiebreakers] = useState<Tiebreaker[]>(
    event.scoringRules.tiebreakers.filter((tb) => TIEBREAKER_VALUES.includes(tb))
  );
  const [components, setComponents] = useState<ScoreComponents>(
    event.scoringRules.components ?? { position: true, game: true, bonus: true }
  );
  const [slaWarn, setSlaWarn] = useState(event.scoringRules.judgeSla.warnMinutes);
  const [slaUrgent, setSlaUrgent] = useState(event.scoringRules.judgeSla.urgentMinutes);
  const [addPick, setAddPick] = useState<string>("");

  const lockedTables = event.rounds.reduce(
    (sum, r) => sum + r.stats.locked - (r.pairings.some((p) => p.tableNumber === 0) ? 1 : 0),
    0
  );
  // Carve-out: point VALUES freeze once tables are confirmed, but the
  // component toggles, the tiebreaker chain and the tie policy stay editable —
  // the chain only re-orders standings equals (never a recorded point), the
  // policy shapes how future tables translate placements into points, and the
  // toggles re-derive every locked total at read time so history stays
  // coherent (see rescorePlacements).
  const frozen = lockedTables > 0;

  // Live formula preview: the enabled components joined as "Total = a + b".
  const formulaParts = (
    [
      [components.position, t("rules.partPosition")],
      [components.game, t("rules.partGame")],
      [components.bonus, t("rules.partBonus")],
    ] as Array<[boolean, string]>
  )
    .filter(([on]) => on)
    .map(([, label]) => label);

  const COMP_META = [
    { key: "position", label: t("rules.compPosition"), hint: t("rules.compPositionHint") },
    { key: "game", label: t("rules.compGame"), hint: t("rules.compGameHint") },
    { key: "bonus", label: t("rules.compBonus"), hint: t("rules.compBonusHint") },
  ] as const;

  const compValid = components.position || components.game || components.bonus;
  // Judge-call escalation (round 37): minutes a call may sit before the queue
  // flags it amber, then rose. Cosmetic pacing — saved with the same PATCH
  // but never frozen, never scoring. Urgent must sit strictly above warn.
  const slaValid =
    Number.isInteger(slaWarn) && slaWarn >= 1 && slaWarn <= 240 &&
    Number.isInteger(slaUrgent) && slaUrgent >= 2 && slaUrgent <= 240 &&
    slaUrgent > slaWarn;
  const valid =
    points.length >= 2 &&
    points.every((p) => Number.isInteger(p) && p >= 0 && p <= 100) &&
    Number.isInteger(byePoints) &&
    byePoints >= 0 &&
    byePoints <= 50 &&
    compValid &&
    slaValid;

  function addTiebreaker(tb: Tiebreaker) {
    setTiebreakers((prev) =>
      prev.includes(tb) || prev.length >= MAX_TIEBREAKERS ? prev : [...prev, tb]
    );
  }

  function moveTiebreaker(index: number, dir: -1 | 1) {
    setTiebreakers((prev) => {
      const next = [...prev];
      const j = index + dir;
      if (j < 0 || j >= next.length) return prev;
      [next[index], next[j]] = [next[j], next[index]];
      return next;
    });
  }

  function save() {
    if (!valid) return;
    const rules: ScoringRules = {
      placementPoints: points,
      byePoints,
      byeAwardMode: byeMode,
      tiebreakers,
      tiedPlacementPolicy: policy,
      components,
      judgeSla: { warnMinutes: slaWarn, urgentMinutes: slaUrgent },
    };
    actions.updateEvent.mutate(
      { scoringRules: rules },
      {
        onSuccess: () => {
          toast.success(t("rules.saved"));
          onClose();
        },
      }
    );
  }

  const remaining = TIEBREAKER_VALUES.filter((tb) => !tiebreakers.includes(tb));
  // Explicit key maps — the t() signature needs literal key types.
  const TB_LABEL: Record<Tiebreaker, "rules.tbWins" | "rules.tbGamePoints" | "rules.tbTablePoints" | "rules.tbTiebreakPoints" | "rules.tbVpPct" | "rules.tbHeadToHead" | "rules.tbMargin" | "rules.tbBuchholz" | "rules.tbTableStrength" | "rules.tbBestPlacement" | "rules.tbDropWorst"> = {
    wins: "rules.tbWins",
    gamePoints: "rules.tbGamePoints",
    tablePoints: "rules.tbTablePoints",
    tiebreakPoints: "rules.tbTiebreakPoints",
    vpPercentage: "rules.tbVpPct",
    headToHead: "rules.tbHeadToHead",
    margin: "rules.tbMargin",
    buchholz: "rules.tbBuchholz",
    tableStrength: "rules.tbTableStrength",
    bestPlacement: "rules.tbBestPlacement",
    dropWorstRound: "rules.tbDropWorst",
  };
  const TB_HINT: Record<Tiebreaker, "rules.tbWinsHint" | "rules.tbGamePointsHint" | "rules.tbTablePointsHint" | "rules.tbTiebreakPointsHint" | "rules.tbVpPctHint" | "rules.tbHeadToHeadHint" | "rules.tbMarginHint" | "rules.tbBuchholzHint" | "rules.tbTableStrengthHint" | "rules.tbBestPlacementHint" | "rules.tbDropWorstHint"> = {
    wins: "rules.tbWinsHint",
    gamePoints: "rules.tbGamePointsHint",
    tablePoints: "rules.tbTablePointsHint",
    tiebreakPoints: "rules.tbTiebreakPointsHint",
    vpPercentage: "rules.tbVpPctHint",
    headToHead: "rules.tbHeadToHeadHint",
    margin: "rules.tbMarginHint",
    buchholz: "rules.tbBuchholzHint",
    tableStrength: "rules.tbTableStrengthHint",
    bestPlacement: "rules.tbBestPlacementHint",
    dropWorstRound: "rules.tbDropWorstHint",
  };
  const tbName = (tb: Tiebreaker) => t(TB_LABEL[tb]);
  const tbHint = (tb: Tiebreaker) => t(TB_HINT[tb]);

  return (
    /* Save action PINNED: the rules editor scrolls, Save/Close never leave
       the frame (no hunting for the bottom of the form). */
    <DialogContent
      className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-md"
      pinnedFooter={
        <DialogFooter>
          <Button variant="outline" className="min-h-11" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button className="min-h-11 gap-2" onClick={save} disabled={!valid || actions.updateEvent.isPending}>
            {actions.updateEvent.isPending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Settings2 className="size-4" aria-hidden />
            )}
            {t("rules.save")}
          </Button>
        </DialogFooter>
      }
    >
      <DialogHeader>
        <DialogTitle>{t("rules.title")}</DialogTitle>
        <DialogDescription>{t("rules.desc")}</DialogDescription>
      </DialogHeader>

      {frozen && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-100 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {lockedTables === 1 ? t("rules.frozenOne") : t("rules.frozenMany", { count: lockedTables })}
          </span>
        </div>
      )}

      <div className="space-y-5 py-1">
        <div className="space-y-2">
          <Label>{t("rules.placementPoints")}</Label>
          <ul className="space-y-1.5">
            {points.map((p, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className="w-12 text-sm font-medium text-muted-foreground">{ordinal(i + 1)}</span>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  value={p}
                  disabled={frozen}
                  aria-label={t("rules.pointsForAria", { ordinal: ordinal(i + 1) })}
                  className="min-h-11 w-24 text-end tabular-nums"
                  onChange={(e) => {
                    const v = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
                    setPoints((prev) => prev.map((x, j) => (j === i ? v : x)));
                  }}
                />
                {points.length > 2 && !frozen && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 text-muted-foreground"
                    aria-label={t("rules.removePlaceAria", { ordinal: ordinal(i + 1) })}
                    onClick={() => setPoints((prev) => prev.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {points.length < 12 && !frozen && (
            <Button
              variant="outline"
              size="sm"
              className="min-h-11 gap-1.5"
              onClick={() => setPoints((prev) => [...prev, 0])}
            >
              <Plus className="size-4" aria-hidden />
              {t("rules.addPlacement")}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">
            {t("rules.tableOf", {
              count: points.length,
              first: ordinal(1),
              last: ordinal(points.length),
            })}
          </p>
        </div>

        {/* Which components count toward the total. Not every event scores
            position + game + bonus: race events may count placements only,
            point-race games may count game points only. Disabled components
            stay recorded (exports, tiebreakers) — they just don't score. Like
            the tie policy this stays editable on frozen events: locked tables
            re-derive at read time. */}
        <div className="space-y-2">
          <Label>{t("rules.components")}</Label>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("rules.componentsHint")}</p>
          <div className="grid gap-2">
            {COMP_META.map((comp) => {
              const on = components[comp.key];
              return (
                <div
                  key={comp.key}
                  className={cn(
                    "flex items-center gap-3 rounded-xl border p-3 transition-[border-color,background-color]",
                    on ? "border-primary/40 bg-accent/40" : "bg-card"
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{comp.label}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{comp.hint}</p>
                  </div>
                  <Switch
                    checked={on}
                    aria-label={comp.label}
                    onCheckedChange={(v) =>
                      setComponents((prev) => ({ ...prev, [comp.key]: v }))
                    }
                  />
                </div>
              );
            })}
          </div>
          <p
            className={cn(
              "flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium tabular-nums",
              compValid
                ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
            )}
          >
            <Sigma className="size-3.5 shrink-0" aria-hidden />
            {compValid ? t("rules.formula", { parts: formulaParts.join(" + ") }) : t("rules.needOne")}
          </p>
          {frozen && compValid && (
            <p className="text-xs leading-relaxed text-muted-foreground">{t("rules.componentsFuture")}</p>
          )}
        </div>

        {/* BYE award: mode + (fixed mode) the consolation value. Like the tie
            policy, the MODE stays editable on frozen events — it is a scoring
            convention re-derived at read time, not a recorded point value. */}
        <div className="space-y-2">
          <Label>{t("rules.byeMode")}</Label>
          {frozen && (
            <p className="text-xs leading-relaxed text-muted-foreground">{t("rules.byeModeFuture")}</p>
          )}
          <div className="grid gap-2" role="radiogroup" aria-label={t("rules.byeMode")}>
            {(
              [
                { value: "fixed", label: t("rules.byeModeFixed"), hint: t("rules.byeModeFixedHint", { n: byePoints }) },
                { value: "average", label: t("rules.byeModeAverage"), hint: t("rules.byeModeAverageHint") },
              ] as const
            ).map((opt) => {
              const selected = byeMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setByeMode(opt.value)}
                  className={cn(
                    "min-h-11 rounded-xl border p-3 text-start transition-[border-color,background-color,box-shadow,opacity] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-60",
                    selected
                      ? "border-primary/60 bg-accent/60 shadow-sm ring-1 ring-primary"
                      : "bg-card hover:border-primary/40 hover:bg-accent/30"
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-full border-2",
                        selected ? "border-primary" : "border-muted-foreground/40"
                      )}
                      aria-hidden
                    >
                      {selected && <span className="size-2 rounded-full bg-primary" />}
                    </span>
                    <span className="text-sm font-semibold">{opt.label}</span>
                  </span>
                  <span className="mt-1 block ps-6 text-xs text-muted-foreground">{opt.hint}</span>
                </button>
              );
            })}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bye-points">{t("rules.byePoints")}</Label>
            <Input
              id="bye-points"
              type="number"
              inputMode="numeric"
              min={0}
              max={50}
              value={byePoints}
              disabled={frozen || byeMode === "average"}
              aria-label={t("rules.byePointsAria")}
              className="min-h-11 w-24 text-end tabular-nums"
              onChange={(e) => setByePoints(Math.max(0, Math.min(50, Math.round(Number(e.target.value) || 0))))}
            />
            {byeMode === "average" && (
              <p className="text-xs text-muted-foreground">{t("rules.byePointsAvgOnly")}</p>
            )}
          </div>
        </div>

        {/* Tied-placement points policy */}
        <div className="space-y-2">
          <Label>{t("rules.policy")}</Label>
          {frozen && (
            <p className="text-xs leading-relaxed text-muted-foreground">{t("rules.policyFuture")}</p>
          )}
          <div className="grid gap-2" role="radiogroup" aria-label={t("rules.policy")}>
            {(
              [
                { value: "each", label: t("rules.policyEach"), hint: t("rules.policyEachHint") },
                { value: "split", label: t("rules.policySplit"), hint: t("rules.policySplitHint") },
              ] as const
            ).map((opt) => {
              const selected = policy === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setPolicy(opt.value)}
                  className={cn(
                    "min-h-11 rounded-xl border p-3 text-start transition-[border-color,background-color,box-shadow,opacity] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-60",
                    selected
                      ? "border-primary/60 bg-accent/60 shadow-sm ring-1 ring-primary"
                      : "bg-card hover:border-primary/40 hover:bg-accent/30"
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-full border-2",
                        selected ? "border-primary" : "border-muted-foreground/40"
                      )}
                      aria-hidden
                    >
                      {selected && <span className="size-2 rounded-full bg-primary" />}
                    </span>
                    <span className="text-sm font-semibold">{opt.label}</span>
                  </span>
                  <span className="mt-1 block ps-6 text-xs text-muted-foreground">{opt.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Ordered standings tiebreakers */}
        <div className="space-y-2">
          <Label>{t("rules.tbTitle")}</Label>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("rules.tbDesc")}</p>

          {tiebreakers.length === 0 ? (
            <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
              {t("rules.tbEmpty")}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {tiebreakers.map((tb, i) => (
                <li
                  key={tb}
                  className="flex items-center gap-1.5 rounded-lg border bg-card p-2"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded bg-primary/10 text-xs font-semibold text-primary">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{tbName(tb)}</span>
                    <span className="block truncate text-xs text-muted-foreground">{tbHint(tb)}</span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-9 text-muted-foreground"
                    disabled={i === 0}
                    aria-label={t("rules.tbUp", { name: tbName(tb) })}
                    onClick={() => moveTiebreaker(i, -1)}
                  >
                    <ArrowUp className="size-4" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-9 text-muted-foreground"
                    disabled={i === tiebreakers.length - 1}
                    aria-label={t("rules.tbDown", { name: tbName(tb) })}
                    onClick={() => moveTiebreaker(i, 1)}
                  >
                    <ArrowDown className="size-4" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-9 text-muted-foreground hover:text-rose-700 dark:hover:text-rose-300"
                    aria-label={t("rules.tbRemove", { name: tbName(tb) })}
                    onClick={() => setTiebreakers((prev) => prev.filter((x) => x !== tb))}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {remaining.length > 0 && tiebreakers.length < MAX_TIEBREAKERS && (
            <Select
              value={addPick}
              onValueChange={(v) => {
                setAddPick("");
                if (v) addTiebreaker(v as Tiebreaker);
              }}
            >
              <SelectTrigger className="min-h-11" aria-label={t("rules.tbAddAria")}>
                <Plus className="size-4" aria-hidden />
                <SelectValue placeholder={t("rules.tbAdd")} />
              </SelectTrigger>
              <SelectContent>
                {remaining.map((tb) => (
                  <SelectItem key={tb} value={tb}>
                    {tbName(tb)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        {/* Judge-call escalation (round 37): how long a table may wait before
            the queue flags the call amber, then rose. Not scoring — editable
            at any time, frozen events included. */}
        <div className="space-y-2">
          <Label>{t("rules.slaTitle")}</Label>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("rules.slaDesc")}</p>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="sla-warn" className="text-xs text-muted-foreground">{t("rules.slaWarn")}</Label>
              <div className="flex items-center gap-1.5">
                <Input
                  id="sla-warn"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={240}
                  value={slaWarn}
                  aria-label={t("rules.slaWarnAria")}
                  className="min-h-11 text-end tabular-nums"
                  onChange={(e) => setSlaWarn(Math.max(1, Math.min(240, Math.round(Number(e.target.value) || 0))))}
                />
                <span className="text-xs text-muted-foreground">min</span>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sla-urgent" className="text-xs text-muted-foreground">{t("rules.slaUrgent")}</Label>
              <div className="flex items-center gap-1.5">
                <Input
                  id="sla-urgent"
                  type="number"
                  inputMode="numeric"
                  min={2}
                  max={240}
                  value={slaUrgent}
                  aria-label={t("rules.slaUrgentAria")}
                  className="min-h-11 text-end tabular-nums"
                  onChange={(e) => setSlaUrgent(Math.max(1, Math.min(240, Math.round(Number(e.target.value) || 0))))}
                />
                <span className="text-xs text-muted-foreground">min</span>
              </div>
            </div>
          </div>
          <p
            className={cn(
              "flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium tabular-nums",
              slaValid
                ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
            )}
          >
            <BellRing className="size-3.5 shrink-0" aria-hidden />
            {slaValid ? t("rules.slaPreview", { warn: slaWarn, urgent: slaUrgent }) : t("rules.slaInvalid")}
          </p>
        </div>
      </div>
    </DialogContent>
  );
}
