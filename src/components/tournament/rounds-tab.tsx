"use client";

// Rounds tab: pair the next round (Swiss / round-robin) with an optional
// per-round table-size override, create labeled bonus rounds (counting or
// exhibition) for a player subset, browse every round's tables, fix seatings
// with tap/touch-drag swaps (works on phones, not just with a mouse), and
// unpair/remove behind confirmations.

import { useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  ChevronsUpDown,
  ClipboardList,
  Dices,
  EyeOff,
  GripVertical,
  Loader2,
  Lock,
  Printer,
  QrCode,
  RefreshCcw,
  Search,
  Repeat2,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trophy,
  Undo2,
  UserPlus,
  UserRoundX,
  Users,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollRegion } from "@/components/ui/scroll-region";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ScoreStateBadge, ByeBadge } from "@/components/tournament/status-badges";
import { PlayerAvatar } from "@/components/tournament/player-avatar";
import dynamic from "next/dynamic";
// R76 perf: the print dialogs are conditionally mounted (`{open && ...}`), so
// next/dynamic defers their chunks (and the qrcode dependency they drag in)
// until the organizer actually opens one — the everyday pairing path never
// downloads printing code.
const PrintSlipsDialog = dynamic(
  () => import("@/components/tournament/print-sheets").then((m) => m.PrintSlipsDialog),
  { ssr: false }
);
const PrintPostersDialog = dynamic(
  () => import("@/components/tournament/print-posters").then((m) => m.PrintPostersDialog),
  { ssr: false }
);
// R82: the bracket sheet (print-bracket) — same conditional-mount pattern,
// so only bracket events ever download it.
const PrintBracketDialog = dynamic(
  () => import("@/components/tournament/print-bracket").then((m) => m.PrintBracketDialog),
  { ssr: false }
);
import { useEventActions, useStandings } from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail, ApiRound } from "@/lib/tournament/client";
import { pairKey } from "@/lib/tournament/engine";
import type { ByeAwardMode } from "@/lib/tournament/types";
import { normName } from "@/lib/norm";
import { cn } from "@/lib/utils";

const SIZE_OPTIONS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

// (normName moved to @/lib/norm — the venue view shares it.)

/** Search row shared by the long player pickers (manual-BYE list, bonus
 *  roster). Hidden for tiny rosters — searching 6 rows is chrome, not help. */
function PlayerSearchRow({
  value,
  onChange,
  count,
}: {
  value: string;
  onChange: (v: string) => void;
  count: number;
}) {
  const { t } = useI18n();
  if (count <= 8) return null;
  return (
    <div className="relative">
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("rounds.playerSearchPh")}
        aria-label={t("rounds.playerSearchPh")}
        className="h-9 ps-8"
      />
    </div>
  );
}

type PickerOption = {
  id: string;
  name: string;
  /** Extra match tokens (table number, group label) beyond the name. */
  terms?: string[];
  /** Small tag rendered before the name (BYE / Table N). */
  badge?: ReactNode;
};

/* UX audit R90: the replace-a-no-show dialog used to render two plain
   Selects with 30–64 options each — no search, Radix first-letter typeahead
   only, the same failure the manual-BYE list had but under mid-round time
   pressure. Both are searchable comboboxes now: type part of a name or a
   table number, arrow/enter to pick. */
function SearchablePlayerSelect({
  id,
  ariaLabel,
  placeholder,
  searchPlaceholder,
  options,
  disabledIds,
  value,
  onChange,
}: {
  id: string;
  ariaLabel: string;
  placeholder: string;
  searchPlaceholder: string;
  options: PickerOption[];
  disabledIds: ReadonlySet<string>;
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = options.find((o) => o.id === value);
  const q = normName(query.trim());
  const filtered = q
    ? options.filter(
        (o) =>
          normName(o.name).includes(q) ||
          (o.terms ?? []).some((term) => term.toLowerCase().includes(q))
      )
    : options;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          className="min-h-11 w-full justify-between px-3 font-normal"
        >
          <span className="flex min-w-0 items-center gap-2 text-sm">
            {selected ? (
              <>
                {selected.badge}
                <span className="truncate">{selected.name}</span>
              </>
            ) : (
              <span className="truncate text-muted-foreground">{placeholder}</span>
            )}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </Button>
      </PopoverTrigger>
      {/* UI-002: the trigger is the CSS anchor — anchor-size(width) matches
          its width the way --radix-popover-trigger-width used to. */}
      <PopoverContent className="w-[anchor-size(width)] min-w-56 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
          />
          <CommandList className="max-h-56">
            <CommandEmpty>{t("rounds.playerNoMatch", { q: query.trim() })}</CommandEmpty>
            {filtered.map((o) => (
              <CommandItem
                key={o.id}
                value={o.id}
                disabled={disabledIds.has(o.id)}
                onSelect={() => {
                  onChange(o.id);
                  setOpen(false);
                  setQuery("");
                }}
                className="min-h-11"
              >
                <Check
                  className={cn("shrink-0", value === o.id ? "opacity-100" : "opacity-0")}
                  aria-hidden
                />
                <span className="flex min-w-0 items-center gap-2">
                  {o.badge}
                  <span className="truncate">{o.name}</span>
                </span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** How many times each player pair shared a table in rounds BEFORE `below`
 *  — the exact history window the pairing engine uses (round.number < next),
 *  so the swap warning never contradicts what the server just avoided.
 *  Counts (not a Set) let the chip badge say "×2" when a trio has met twice.
 *  Score state is irrelevant: the seating itself is the social history. */
function buildPairCounts(rounds: ApiRound[], below: number): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of rounds) {
    if (r.number >= below) continue;
    for (const pairing of r.pairings) {
      const ids = pairing.playerIds;
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const key = pairKey(ids[i], ids[j]);
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
    }
  }
  return counts;
}

/** Rematches a seat swap would create: after trading a↔b, `a` meets everyone
 *  else at b's old table and `b` meets everyone else at a's old table. A
 *  same-table "swap" changes nothing. Advisory only — the organizer decides. */
function prospectiveRematches(
  round: ApiRound,
  counts: Map<string, number>,
  a: string,
  b: string
): number {
  const pa = round.pairings.find((p) => p.playerIds.includes(a));
  const pb = round.pairings.find((p) => p.playerIds.includes(b));
  if (!pa || !pb || pa.id === pb.id) return 0;
  let n = 0;
  for (const pid of pb.playerIds) if (pid !== b && pid !== a) n += counts.get(pairKey(a, pid)) ?? 0;
  for (const pid of pa.playerIds) if (pid !== a && pid !== b) n += counts.get(pairKey(b, pid)) ?? 0;
  return n;
}

export function RoundsTab({
  event,
  onScoreTable,
  staffMode = false,
}: {
  event: ApiEventDetail;
  onScoreTable: (pairingId: string) => void;
  /** Staff sign-in: rounds/seatings are read-only — pairing, seat swaps and
   *  round removal are organizer actions (the server 401s them anyway; this
   *  mirrors ScoringTab's role model so the UI never offers a doomed button). */
  staffMode?: boolean;
}) {
  const { t } = useI18n();
  const actions = useEventActions(event.id);
  const [format, setFormat] = useState<"SWISS" | "ROUND_ROBIN" | "SINGLE_ELIM">("SWISS");
  // R80 bracket: the cut for the first elim round ("Top 8"), or everyone.
  const [cutPick, setCutPick] = useState<"all" | 4 | 8 | 16>("all");
  // Swiss pairing method: "adjacent" = classic walk (default), "sequential"
  // = top-fill + swap search (the pre-R53 shape, kept as an explicit choice).
  const [method, setMethod] = useState<"adjacent" | "sequential">("adjacent");
  const [overrideOn, setOverrideOn] = useState(false);
  const [minSize, setMinSize] = useState(event.minPlayersPerTable);
  const [maxSize, setMaxSize] = useState(event.maxPlayersPerTable);
  const [byePointsStr, setByePointsStr] = useState("");
  // Per-round BYE award mode: "default" follows the event's scoring rules;
  // "fixed"/"average" override it for this round only.
  const [byeModePick, setByeModePick] = useState<"default" | ByeAwardMode>("default");
  // R85: players the organizer names to sit this round out (manual BYEs).
  // Cleared after a successful pairing so round N+1 never inherits round N's
  // absentees by accident.
  const [manualByeIds, setManualByeIds] = useState<string[]>([]);
  // UX audit R90: name search for the manual-BYE list — scrolling 32–64 rows
  // to find one absentee is the exact pain the picker had at scale.
  const [byeSearch, setByeSearch] = useState("");
  const [bonusOpen, setBonusOpen] = useState(false);
  // Event-level table posters (round 38): one big scan-to-view sheet per
  // physical table. Read-only paper, so staff devices can print it too.
  const [postersOpen, setPostersOpen] = useState(false);
  // R82: the bracket sheet — available as soon as the event has any
  // single-elimination round (the sheet prints every elim round so far).
  const [bracketOpen, setBracketOpen] = useState(false);
  const hasBracket = event.rounds.some((r) => r.format === "SINGLE_ELIM");

  const nextRound = event.currentRound + 1;
  const allPaired = event.currentRound >= event.totalRounds;
  const previousUnresolved = event.rounds
    .filter((r) => r.number <= event.currentRound && !r.isBonus)
    .reduce((sum, r) => sum + r.stats.total - r.stats.locked, 0);
  const availablePlayers = event.players.filter((p) => p.checkedIn && !p.dropped).length;
  // R85: the seatable roster for the manual-BYE picker, sorted for a stable
  // scan (group label groups together, then name).
  const seatablePlayers = useMemo(
    () =>
      event.players
        .filter((p) => p.checkedIn && !p.dropped)
        .sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.name.localeCompare(b.name)),
    [event.players]
  );
  // Search view of the same roster — matches names AND group labels, ignoring
  // case and accents ("angel" finds Ángel).
  const byesVisible = useMemo(() => {
    const q = normName(byeSearch.trim());
    if (!q) return seatablePlayers;
    return seatablePlayers.filter(
      (p) => normName(p.name).includes(q) || (p.group ? normName(p.group).includes(q) : false)
    );
  }, [seatablePlayers, byeSearch]);
  const bonusCount = event.rounds.filter((r) => r.isBonus).length;
  const sizes = overrideOn ? { min: minSize, max: maxSize } : undefined;
  const sizesInvalid = overrideOn && minSize > maxSize;
  const effectiveMin = overrideOn ? minSize : event.minPlayersPerTable;
  const effectiveMax = overrideOn ? maxSize : event.maxPlayersPerTable;
  // Highest table number ever paired — the posters dialog's honest default:
  // cover the tables the event has actually used, not a guess.
  const maxTableEver = useMemo(
    () =>
      event.rounds.reduce(
        (max, r) => Math.max(max, ...r.pairings.map((p) => p.tableNumber)),
        0
      ),
    [event.rounds]
  );

  // Per-round BYE policy: empty string = use the event default; otherwise a
  // whole number 0–100 stored on the round and baked into its BYE seats.
  const byeParsed = byePointsStr.trim() === "" ? undefined : Number(byePointsStr);
  const byeInvalid =
    byeModePick === "fixed" &&
    byeParsed !== undefined &&
    (!Number.isInteger(byeParsed) || byeParsed < 0 || byeParsed > 100);
  // R85: honest guard — naming everyone leaves nobody to seat.
  const manualByesTooFew =
    format !== "SINGLE_ELIM" && manualByeIds.length > 0 && availablePlayers - manualByeIds.length < 2;

  // R85: ANY successful pairing — the form's button or the quick-pair
  // suggestion in the at-a-glance card — clears the named-BYE picks. Round
  // N+1 must never inherit round N's absentees by accident. Adjusted during
  // render (the React-endorsed "track a changed prop" pattern) so every
  // pairing path is covered without an effect.
  const [pairedRoundSeen, setPairedRoundSeen] = useState(event.currentRound);
  if (pairedRoundSeen !== event.currentRound) {
    setPairedRoundSeen(event.currentRound);
    setManualByeIds([]);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
      {/* Pairing controls — organizer only. Staff devices get an honest
          read-only note instead of a form that would 401 on submit. */}
      {staffMode ? (
        <Card className="h-fit border-dashed lg:sticky lg:top-24">
          <CardContent className="flex flex-col gap-2 p-4 sm:p-6">
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <EyeOff className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              {t("rounds.staffNote")}
            </p>
            {event.rounds.length === 0 && (
              <p className="text-xs text-muted-foreground">{t("rounds.staffNoRoundsHint")}</p>
            )}
          </CardContent>
        </Card>
      ) : (
      <Card className="h-fit lg:sticky lg:top-24">
        <CardHeader className="p-4 sm:p-6 sm:pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Dices className="size-4 text-primary" aria-hidden />
            {t("rounds.pairNext")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 p-4 sm:p-6">
          <RadioGroup
            value={format}
            onValueChange={(v) => setFormat(v as "SWISS" | "ROUND_ROBIN")}
            className="gap-2"
            aria-label={t("rounds.formatAria")}
          >
            <Label
              htmlFor="fmt-swiss"
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                format === "SWISS" ? "border-primary bg-accent/60" : "hover:bg-muted/50"
              )}
            >
              <RadioGroupItem value="SWISS" id="fmt-swiss" className="mt-0.5" />
              <span className="space-y-0.5">
                <span className="block text-sm font-medium">{t("rounds.swiss")}</span>
                <span className="block text-xs font-normal text-muted-foreground">{t("rounds.swissDesc")}</span>
              </span>
            </Label>
            <Label
              htmlFor="fmt-rr"
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                format === "ROUND_ROBIN" ? "border-primary bg-accent/60" : "hover:bg-muted/50"
              )}
            >
              <RadioGroupItem value="ROUND_ROBIN" id="fmt-rr" className="mt-0.5" />
              <span className="space-y-0.5">
                <span className="block text-sm font-medium">{t("rounds.rr")}</span>
                <span className="block text-xs font-normal text-muted-foreground">{t("rounds.rrDesc")}</span>
              </span>
            </Label>
            <Label
              htmlFor="fmt-elim"
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                format === "SINGLE_ELIM" ? "border-primary bg-accent/60" : "hover:bg-muted/50"
              )}
            >
              <RadioGroupItem value="SINGLE_ELIM" id="fmt-elim" className="mt-0.5" />
              <span className="space-y-0.5">
                <span className="block text-sm font-medium">{t("rounds.bracket")}</span>
                <span className="block text-xs font-normal text-muted-foreground">{t("rounds.bracketDesc")}</span>
              </span>
            </Label>
          </RadioGroup>

          {/* R80 bracket: the cut (per pool on grouped events) + the honest
              advance/eliminate story. Table sizes and the Swiss method don't
              apply to a bracket — hidden, not disabled. */}
          {format === "SINGLE_ELIM" && (
            <div className="space-y-2 rounded-lg border p-3">
              <span className="block text-sm font-medium">{t("rounds.cutLabel")}</span>
              <div className="flex flex-wrap gap-1.5">
                {(["all", 16, 8, 4] as const).map((c) => (
                  <Button
                    key={String(c)}
                    type="button"
                    variant={cutPick === c ? "default" : "outline"}
                    size="sm"
                    className="min-h-9 rounded-full px-3.5"
                    onClick={() => setCutPick(c)}
                    aria-pressed={cutPick === c}
                  >
                    {c === "all" ? t("rounds.cutAll") : t("rounds.cutTop", { n: c })}
                  </Button>
                ))}
              </div>
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <Trophy className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {t("rounds.bracketNote")}
              </p>
            </div>
          )}

          {/* Swiss pairing method — only meaningful for SWISS rounds. */}
          {format === "SWISS" && (
            <div className="space-y-2">
              <span className="block text-sm font-medium" id="method-label">
                {t("rounds.methodLabel")}
              </span>
              <RadioGroup
                value={method}
                onValueChange={(v) => setMethod(v as "adjacent" | "sequential")}
                className="gap-2"
                aria-labelledby="method-label"
                aria-label={t("rounds.methodAria")}
              >
              <Label
                htmlFor="method-adjacent"
                className={cn(
                  "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                  method === "adjacent" ? "border-primary bg-accent/60" : "hover:bg-muted/50"
                )}
              >
                <RadioGroupItem value="adjacent" id="method-adjacent" className="mt-0.5" />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">{t("rounds.methodAdjacent")}</span>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {t("rounds.methodAdjacentDesc")}
                  </span>
                </span>
              </Label>
              <Label
                htmlFor="method-sequential"
                className={cn(
                  "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                  method === "sequential" ? "border-primary bg-accent/60" : "hover:bg-muted/50"
                )}
              >
                <RadioGroupItem value="sequential" id="method-sequential" className="mt-0.5" />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">{t("rounds.methodSequential")}</span>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {t("rounds.methodSequentialDesc")}
                  </span>
                </span>
              </Label>
              </RadioGroup>
            </div>
          )}

          {/* Per-round table-size override — not applicable to a bracket
              (every match is exactly 2 players, seeded by the standings). */}
          {format !== "SINGLE_ELIM" && (
          <div className="rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="size-override" className="flex items-center gap-2 text-sm font-medium">
                <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
                {t("rounds.tableSizes")}
              </Label>
              <Switch
                id="size-override"
                checked={overrideOn}
                onCheckedChange={setOverrideOn}
                aria-label={t("rounds.overrideAria")}
              />
            </div>
            {overrideOn ? (
              <div className="mt-3 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="size-min" className="text-xs text-muted-foreground">
                      {t("rounds.minPerTable")}
                    </Label>
                    <Select
                      value={String(minSize)}
                      onValueChange={(v) => setMinSize(Number(v))}
                    >
                      <SelectTrigger id="size-min" className="min-h-11" aria-label={t("rounds.minAria")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SIZE_OPTIONS.map((n) => (
                          <SelectItem key={n} value={String(n)}>
                            {t("common.playersN", { n })}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="size-max" className="text-xs text-muted-foreground">
                      {t("rounds.maxPerTable")}
                    </Label>
                    <Select
                      value={String(maxSize)}
                      onValueChange={(v) => setMaxSize(Number(v))}
                    >
                      <SelectTrigger id="size-max" className="min-h-11" aria-label={t("rounds.maxAria")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SIZE_OPTIONS.map((n) => (
                          <SelectItem key={n} value={String(n)} disabled={n < minSize}>
                            {t("common.playersN", { n })}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {sizesInvalid ? (
                  <p className="flex items-center gap-1.5 text-xs text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="size-3.5" aria-hidden />
                    {t("rounds.errMaxMin")}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {t("rounds.overrideHint", {
                      min: minSize,
                      max: maxSize,
                      defMin: event.minPlayersPerTable,
                      defMax: event.maxPlayersPerTable,
                    })}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-muted-foreground">
                {t("rounds.defaultHint", { min: event.minPlayersPerTable, max: event.maxPlayersPerTable })}
              </p>
            )}
          </div>
          )}

          {/* Per-round BYE award: mode (event default / fixed / average) +
              the fixed consolation points when they apply. */}
          <div className="rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <Label className="flex items-center gap-2 text-sm font-medium">
                <UserRoundX className="size-4 text-muted-foreground" aria-hidden />
                {t("rounds.byeAwardLabel")}
              </Label>
              <Select
                value={byeModePick}
                onValueChange={(v) => setByeModePick(v as "default" | ByeAwardMode)}
              >
                <SelectTrigger className="h-9 w-[9.5rem]" aria-label={t("rounds.byeModeAria")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">{t("rounds.byeModeDefault")}</SelectItem>
                  <SelectItem value="fixed">{t("rounds.byeModeFixed")}</SelectItem>
                  <SelectItem value="average">{t("rounds.byeModeAverage")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {byeModePick === "fixed" ? (
              <div className="mt-2">
                <Input
                  id="bye-points"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  step={1}
                  value={byePointsStr}
                  onChange={(e) => setByePointsStr(e.target.value)}
                  placeholder={t("rounds.byeDefault", { n: event.scoringRules.byePoints })}
                  aria-label={t("rounds.byeAria")}
                  className="h-9 w-24 text-end tabular-nums"
                />
                <p className="mt-1.5 text-xs text-muted-foreground">{t("rounds.byeHint", { n: event.scoringRules.byePoints })}</p>
              </div>
            ) : byeModePick === "average" ? (
              <p className="mt-1.5 text-xs text-muted-foreground">{t("rounds.byeAvgHint")}</p>
            ) : event.scoringRules.byeAwardMode === "average" ? (
              <p className="mt-1.5 text-xs text-muted-foreground">{t("rounds.byeAvgEventHint", { n: event.scoringRules.byePoints })}</p>
            ) : (
              <p className="mt-1.5 text-xs text-muted-foreground">{t("rounds.byeHint", { n: event.scoringRules.byePoints })}</p>
            )}
          </div>

          {/* R85: manual BYEs — name the players who can't make this round.
              They sit out with the same consolation an odd-count bye gets;
              the engine seats everyone else. Bracket rounds decide their own
              byes, so the picker only shows for SWISS / round-robin. */}
          {format !== "SINGLE_ELIM" && seatablePlayers.length > 0 && (
            <div className="rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <Label className="flex items-center gap-2 text-sm font-medium">
                  <UserRoundX className="size-4 text-muted-foreground" aria-hidden />
                  {t("rounds.byeManualLabel")}
                </Label>
                {manualByeIds.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 min-h-0 px-2 text-xs text-muted-foreground"
                    onClick={() => setManualByeIds([])}
                  >
                    <X className="size-3.5" aria-hidden />
                    {t("rounds.byeManualClear")}
                  </Button>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{t("rounds.byeManualHint")}</p>
              <div className="mt-2 space-y-1.5">
                <PlayerSearchRow value={byeSearch} onChange={setByeSearch} count={seatablePlayers.length} />
                <div
                  // R107: focusable group — the manual BYE picker scrolls and
                  // keyboard users must be able to reach that scrolling.
                  className="max-h-44 space-y-0.5 overflow-y-auto scroll-slim rounded-md border bg-muted/20 p-1.5 outline-none focus-visible:border-ring focus-visible:ring-ring focus-visible:ring-[3px]"
                  tabIndex={0}
                  role="group"
                  aria-label={t("rounds.byeManualAria")}
                >
                  {byesVisible.length === 0 ? (
                    <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                      {t("rounds.playerNoMatch", { q: byeSearch.trim() })}
                    </p>
                  ) : (
                    byesVisible.map((p) => {
                      const picked = manualByeIds.includes(p.id);
                      return (
                        <label
                          key={p.id}
                          className={cn(
                            "flex min-h-9 cursor-pointer items-center gap-2.5 rounded px-2 text-sm transition-colors hover:bg-muted/60",
                            picked && "bg-accent/60"
                          )}
                        >
                          <Checkbox
                            checked={picked}
                            onCheckedChange={(v) =>
                              setManualByeIds((prev) => (v ? [...prev, p.id] : prev.filter((x) => x !== p.id)))
                            }
                            aria-label={t("rounds.byeManualPickAria", { name: p.name })}
                          />
                          <span className="truncate">{p.name}</span>
                          {p.group && (
                            <span className="ms-auto shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {p.group}
                            </span>
                          )}
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
              {manualByeIds.length > 0 && (
                <p className="mt-1.5 text-xs font-medium text-primary">{t("rounds.byeManualSelected", { count: manualByeIds.length })}</p>
              )}
            </div>
          )}
          {manualByesTooFew && (
            <p className="flex items-center gap-1.5 text-xs text-rose-700 dark:text-rose-300">
              <AlertTriangle className="size-3.5" aria-hidden />
              {t("rounds.byeManualTooFew")}
            </p>
          )}

          {allPaired ? (
            <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
              <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t("rounds.allPaired", { total: event.totalRounds })}
            </div>
          ) : (
            <>
              {byeInvalid && (
                <p className="flex items-center gap-1.5 text-xs text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="size-3.5" aria-hidden />
                  {t("rounds.byeErr")}
                </p>
              )}
              <Button
                className="min-h-12 w-full gap-2"
                onClick={() =>
                  actions.generateRound.mutate({
                    format,
                    sizes: sizesInvalid ? undefined : sizes,
                    ...(format === "SWISS" && { pairingMethod: method }),
                    ...(format === "SINGLE_ELIM" && cutPick !== "all" && { cut: cutPick }),
                    ...(byeModePick === "fixed" && { byePoints: byeParsed }),
                    ...(byeModePick !== "default" && { byeAwardMode: byeModePick }),
                    ...(format !== "SINGLE_ELIM" && manualByeIds.length > 0 && { byePlayerIds: manualByeIds }),
                  })
                }
                disabled={
                  actions.generateRound.isPending ||
                  previousUnresolved > 0 ||
                  availablePlayers < 2 ||
                  event.status === "DRAFT" ||
                  sizesInvalid ||
                  byeInvalid ||
                  manualByesTooFew
                }
              >
                {actions.generateRound.isPending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Sparkles className="size-4" aria-hidden />
                )}
                {t("rounds.pairRound", { n: nextRound })}
              </Button>
            </>
          )}

          {/* Bonus round creator */}
          <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50/50 p-3 dark:border-amber-800 dark:bg-amber-950/20">
            <p className="flex items-center gap-2 text-sm font-medium">
              <Sparkles className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />
              {t("rounds.bonus")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("rounds.bonusHint", { n: Math.min(availablePlayers, 5) })}
            </p>
            <Button
              variant="outline"
              className="mt-2.5 min-h-11 w-full gap-2 border-amber-300 hover:bg-amber-100 dark:border-amber-800 dark:hover:bg-amber-950/60"
              onClick={() => setBonusOpen(true)}
              disabled={availablePlayers < 2 || event.status === "DRAFT" || event.status === "FINISHED"}
            >
              <Sparkles className="size-4" aria-hidden />
              {t("rounds.createBonus")}
            </Button>
          </div>

          {event.status === "DRAFT" && (
            <p className="text-xs text-muted-foreground">{t("rounds.draftHint")}</p>
          )}
          {previousUnresolved > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-100 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              {previousUnresolved === 1
                ? t("rounds.previousUnresolvedOne", { next: nextRound })
                : t("rounds.previousUnresolvedMany", { count: previousUnresolved, next: nextRound })}
            </div>
          )}
          {availablePlayers < 2 && event.status !== "DRAFT" && (
            <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t("rounds.needPlayers")}
            </div>
          )}
          {availablePlayers >= 2 && (
            <p className="text-xs text-muted-foreground">
              {t("rounds.available", { count: availablePlayers, min: effectiveMin, max: effectiveMax })}
              {((availablePlayers % effectiveMax !== 0) && availablePlayers > effectiveMax) ||
              (availablePlayers < effectiveMin && availablePlayers >= 2)
                ? t("rounds.byeMay")
                : ""}
            </p>
          )}
        </CardContent>
      </Card>
      )}

      {/* Rounds list */}
      <div className="space-y-4">
        {/* Event-level print artifacts: the posters stay on the tables all
            event (round 38); slips are per-round handouts; the bracket sheet
            (R82) posts the whole playoff by the bracket area. */}
        {(maxTableEver > 0 || hasBracket) && (
          <div className="flex flex-wrap justify-end gap-2">
            {hasBracket && (
              <Button
                variant="outline"
                className="min-h-11 gap-2 px-3 sm:px-4"
                onClick={() => setBracketOpen(true)}
                aria-label={t("rounds.printBracketAria")}
              >
                <Trophy className="size-4" aria-hidden />
                {t("rounds.printBracket")}
              </Button>
            )}
            {maxTableEver > 0 && (
              <Button
                variant="outline"
                className="min-h-11 gap-2 px-3 sm:px-4"
                onClick={() => setPostersOpen(true)}
                aria-label={t("rounds.printPostersAria")}
              >
                <QrCode className="size-4" aria-hidden />
                {t("rounds.printPosters")}
              </Button>
            )}
          </div>
        )}
        {event.rounds.length === 0 && (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center gap-3 p-10 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-accent">
                <Dices className="size-6 text-accent-foreground" aria-hidden />
              </div>
              <p className="font-semibold">{t("rounds.noRoundsYet")}</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                {staffMode
                  ? t("rounds.staffNoRoundsHint")
                  : t("rounds.noRoundsHint", { min: event.minPlayersPerTable, max: event.maxPlayersPerTable })}
              </p>
            </CardContent>
          </Card>
        )}

        {event.rounds.toReversed().map((round) => (
          <RoundCard
            key={round.id}
            round={round}
            isLatest={round.number === event.currentRound}
            staffMode={staffMode}
            canEditSeats={
              // "Tip of its sequence" rule (mirrors the server): the current
              // regular round, or any bonus round. The synthetic BYE row
              // (auto-LOCKED at pairing time) is exempt from the all-MISSING
              // check — only real, unscored tables keep the round editable.
              // Staff sign-ins never edit seats.
              !staffMode &&
              event.status !== "FINISHED" &&
              round.stats.total > 0 &&
              round.pairings
                .filter((p) => p.tableNumber !== 0)
                .every((p) => (p.score?.state ?? "MISSING") === "MISSING") &&
              (round.isBonus || round.number === event.currentRound)
            }
            event={event}
            onScoreTable={onScoreTable}
          />
        ))}
      </div>

      {/* Keyed remount: dialog state resets fresh each open (no sync effects). */}
      {bonusOpen && (
        <BonusRoundDialog
          event={event}
          defaultLabel={t("rounds.bonusDefaultLabel", { n: event.totalRounds + bonusCount + 1 })}
          onClose={() => setBonusOpen(false)}
        />
      )}
      {postersOpen && (
        <PrintPostersDialog
          event={event}
          defaultTables={maxTableEver}
          onClose={() => setPostersOpen(false)}
        />
      )}
      {bracketOpen && <PrintBracketDialog event={event} onClose={() => setBracketOpen(false)} />}
    </div>
  );
}

/* ---------------- Round card ---------------- */

function RoundCard({
  round,
  isLatest,
  canEditSeats,
  event,
  onScoreTable,
  staffMode = false,
}: {
  round: ApiRound;
  isLatest: boolean;
  canEditSeats: boolean;
  event: ApiEventDetail;
  onScoreTable: (pairingId: string) => void;
  staffMode?: boolean;
}) {
  const { t } = useI18n();
  const actions = useEventActions(event.id);
  const { stats } = round;
  const complete = stats.locked === stats.total && stats.total > 0;
  const isBonus = round.isBonus;
  const exhibition = isBonus && !round.countsTowardStandings;
  const removePending =
    (isBonus && actions.deleteBonusRound.isPending) || (!isBonus && actions.unpairRound.isPending);

  // Seat-editing mode: tap two players to swap tables, or DRAG one onto
  // another. "Replace a no-show" handles BYE seats and late arrivals via a
  // dialog.
  const [swapMode, setSwapMode] = useState(false);
  const editing = swapMode && canEditSeats;
  const [selectedPid, setSelectedPid] = useState<string | null>(null);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const swapPending = actions.swapSeats.isPending;
  const replacePending = actions.replaceSeat.isPending;
  // Synchronous guard for the Undo action: the isPending state the buttons
  // use lags one render behind the toast callback's closure.
  const swapPendingRef = useRef(false);

  // Rematch warnings: past pair-counts plus a per-chip map of what swapping
  // the tap-selected player into each seat would repeat. Recomputed only when
  // the selection, the round or the event history actually changes.
  const pairCounts = useMemo(() => buildPairCounts(event.rounds, round.number), [event.rounds, round.number]);
  // Seating fairness (round 35): how many past matchups this round's seating
  // repeats, summed with the same counting scheme the swap warnings and the
  // completion toast use — chip, badges and toast always agree. Pure seating
  // math: score state and score composition are irrelevant here.
  const seatRematches = useMemo(() => {
    let n = 0;
    for (const pairing of round.pairings) {
      const ids = pairing.playerIds;
      for (let i = 0; i < ids.length; i++)
        for (let j = i + 1; j < ids.length; j++) n += pairCounts.get(pairKey(ids[i], ids[j])) ?? 0;
    }
    return n;
  }, [round.pairings, pairCounts]);
  const rematchIfSelected = useMemo(() => {
    const map = new Map<string, number>();
    if (selectedPid === null) return map;
    for (const pairing of round.pairings)
      for (const pid of pairing.playerIds)
        if (pid !== selectedPid)
          map.set(pid, prospectiveRematches(round, pairCounts, selectedPid, pid));
    return map;
  }, [selectedPid, round, pairCounts]);

  // Pointer-based seat dragging (replaces HTML5 drag-and-drop, which is
  // mouse-only on most mobile browsers — dead on the phones and tablets
  // organizers actually carry). Pointer events cover mouse, touch and pen;
  // a 6px threshold keeps taps working as taps. While a drag is live the
  // page auto-scrolls when the pointer nears the viewport's top/bottom edge
  // (otherwise a phone could never reach tables below the fold), the ghost
  // chip flips between valid/invalid drop styling, and short haptic ticks
  // mark pickup and target changes where the device supports them.
  const [dragPid, setDragPid] = useState<string | null>(null);
  const [ghostPos, setGhostPos] = useState<{ x: number; y: number } | null>(null);
  const [dragOverPid, setDragOverPid] = useState<string | null>(null);
  const justDraggedRef = useRef(false); // suppress the click that follows a drag's pointerup
  const pointerDragRef = useRef(false); // one drag at a time — ignore second fingers
  const lastPointRef = useRef({ x: 0, y: 0 });
  const scrollRafRef = useRef<number | null>(null);

  /** Drop-target lookup: whatever seat chip is under the pointer, if any. */
  function seatPidAt(x: number, y: number): string | null {
    const el = document.elementFromPoint(x, y);
    return (el?.closest("[data-seat-pid]") as HTMLElement | null)?.dataset.seatPid ?? null;
  }

  function stopDragScroll() {
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
  }

  /**
   * rAF loop for the drag lifetime. Nudges the window when the pointer
   * enters a 32px edge band (speed ramps with depth), and re-evaluates the
   * drop target — with the pointer stationary, scrolling alone changes what
   * is under it, and pointermove never fires to do that for us.
   */
  function startDragScroll(pid: string) {
    stopDragScroll();
    const EDGE = 32; // px dead zone from the viewport edge
    const SPEED = 16; // max px per frame
    const step = () => {
      const { x, y } = lastPointRef.current;
      const vh = window.innerHeight;
      let dy = 0;
      if (y < EDGE) dy = -Math.ceil(((EDGE - y) / EDGE) * SPEED);
      else if (y > vh - EDGE) dy = Math.ceil(((y - (vh - EDGE)) / EDGE) * SPEED);
      if (dy !== 0) {
        window.scrollBy(0, dy);
        const target = seatPidAt(x, y);
        setDragOverPid(target && target !== pid ? target : null);
      }
      scrollRafRef.current = requestAnimationFrame(step);
    };
    scrollRafRef.current = requestAnimationFrame(step);
  }

  function beginSeatDrag(e: React.PointerEvent<HTMLButtonElement>, pid: string) {
    if (!editing || swapPending || e.button !== 0 || !e.isPrimary) return;
    if (pointerDragRef.current) return; // already mid-drag (second finger, pen+touch…)
    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;
    let lastTarget: string | null = null;
    pointerDragRef.current = true;
    lastPointRef.current = { x: e.clientX, y: e.clientY };

    const clearDrag = () => {
      setDragPid(null);
      setGhostPos(null);
      setDragOverPid(null);
      stopDragScroll();
      // Clear the click-suppressor / drag-lock after the click event has
      // been dispatched (it fires synchronously after pointerup).
      setTimeout(() => {
        pointerDragRef.current = false;
        justDraggedRef.current = false;
      }, 0);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
    const onMove = (ev: PointerEvent) => {
      lastPointRef.current = { x: ev.clientX, y: ev.clientY };
      if (!started) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        started = true;
        setDragPid(pid);
        justDraggedRef.current = true;
        if ("vibrate" in navigator) navigator.vibrate(10);
        startDragScroll(pid);
      }
      setGhostPos({ x: ev.clientX, y: ev.clientY });
      const target = seatPidAt(ev.clientX, ev.clientY);
      const next = target && target !== pid ? target : null;
      if (next !== lastTarget) {
        lastTarget = next;
        if (next && "vibrate" in navigator) {
          // A rematch-shaped drop gets a distinct double-tick so the warning
          // reads through the hand, not just the eyes.
          const rem = prospectiveRematches(round, pairCounts, pid, next);
          navigator.vibrate(rem > 0 ? [8, 40, 8] : 8);
        }
      }
      setDragOverPid(next);
    };
    const onUp = (ev: PointerEvent) => {
      cleanup();
      if (started) {
        const target = seatPidAt(ev.clientX, ev.clientY);
        if (target && target !== pid) requestSwap(pid, target);
      }
      clearDrag();
    };
    const onCancel = () => {
      cleanup();
      clearDrag();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  // Floating ghost chip that follows the pointer while dragging — portaled
  // to <body> so tab-panel transforms can't re-anchor its fixed positioning.
  const ghostPlayer = dragPid ? event.players.find((p) => p.id === dragPid) : null;
  // What the CURRENT drag hover would repeat (0 = clean) — drives the rose
  // warning styling on the ghost and the hovered target chip.
  const hoverRematch =
    dragPid && dragOverPid ? prospectiveRematches(round, pairCounts, dragPid, dragOverPid) : 0;

  function requestSwap(a: string, b: string) {
    if (a === b || swapPendingRef.current) return;
    // Names + rematch count resolved BEFORE the swap: the invalidation races
    // the toast, and after it lands the history map would count the new
    // seating as fact, not warning.
    const nameOf = (pid: string) =>
      event.players.find((p) => p.id === pid)?.name ?? t("rounds.unknownPlayer");
    const aName = nameOf(a);
    const bName = nameOf(b);
    const rematches = prospectiveRematches(round, pairCounts, a, b);
    setSelectedPid(null);
    setDragPid(null);
    setDragOverPid(null);
    swapPendingRef.current = true;
    actions.swapSeats.mutate(
      { round: round.number, a, b },
      {
        onSuccess: () => {
          setSelectedPid(null);
          // A seat swap is one tap gone wrong away from being a mistake;
          // a swapping the same two players back restores the original.
          toast.success(t("toasts.seatsSwapped", { a: aName, b: bName }), {
            duration: 8000,
            description:
              rematches > 0
                ? t(rematches === 1 ? "toasts.swapRematchOne" : "toasts.swapRematchMany", { count: rematches })
                : undefined,
            action: {
              label: t("toasts.undo"),
              onClick: () => requestSwap(b, a),
            },
          });
        },
        onSettled: () => {
          swapPendingRef.current = false;
        },
      }
    );
  }

  function tapPlayer(pid: string) {
    if (!editing || swapPending || justDraggedRef.current) return;
    if (selectedPid === null) setSelectedPid(pid);
    else if (selectedPid === pid) setSelectedPid(null);
    else requestSwap(selectedPid, pid);
  }

  return (
    <Card
      className={cn(
        isBonus && "border-amber-300 bg-gradient-to-b from-amber-50/60 to-card dark:border-amber-800 dark:from-amber-950/25 dark:to-card"
      )}
    >
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 p-4 sm:p-6 sm:pb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {isBonus ? (
            <>
              <Sparkles className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
              <CardTitle className="truncate text-base">{round.label ?? t("rounds.bonus")}</CardTitle>
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                {t("rounds.bonusChip", { n: round.number })}
              </span>
            </>
          ) : (
            <>
              <CardTitle className="text-base">{t("rounds.roundN", { n: round.number })}</CardTitle>
              <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                {round.format === "SWISS" ? t("rounds.swissChip") : round.format === "SINGLE_ELIM" ? t("rounds.badgeBracket") : t("rounds.rrChip")}
              </span>
              {round.format === "SINGLE_ELIM" && round.cutSize !== null && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border border-sky-300 bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200"
                  title={t("rounds.badgeCut", { n: round.cutSize })}
                >
                  <Trophy className="size-3" aria-hidden />
                  {t("rounds.badgeCut", { n: round.cutSize })}
                </span>
              )}
              {round.format === "SWISS" && round.pairingMethod === "adjacent" && (
                <span
                  className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
                  title={t("rounds.adjacentChipTitle")}
                >
                  {t("rounds.adjacentChip")}
                </span>
              )}
              {round.format === "SWISS" && round.pairingMethod === "sequential" && (
                <span
                  className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
                  title={t("rounds.sequentialChipTitle")}
                >
                  {t("rounds.sequentialChip")}
                </span>
              )}
              {round.number === 1 && (
                <Repeat2 className="size-3.5 text-muted-foreground" aria-label={t("rounds.firstRoundAria")} />
              )}
            </>
          )}
          {/* Seating fairness (round 35): the round-level answer to "did the
              pairing engine do well?" — emerald when nobody meets twice,
              amber with the repeat count when history repeats. Round 1 has no
              history to summarize, so it keeps its existing icon. */}
          {round.number > 1 && round.pairings.length > 0 &&
            (seatRematches > 0 ? (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
                title={t("rounds.fairnessRematchTitle", { n: seatRematches })}
                aria-label={t("rounds.fairnessRematchTitle", { n: seatRematches })}
              >
                <Repeat2 className="size-3" aria-hidden />
                {t("rounds.fairnessRematchChip", { n: seatRematches })}
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                title={t("rounds.fairnessFreshTitle")}
                aria-label={t("rounds.fairnessFreshTitle")}
              >
                <Check className="size-3" aria-hidden />
                {t("rounds.fairnessFreshChip")}
              </span>
            ))}
          {exhibition && (
            <span
              className="inline-flex items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground"
              title={t("rounds.exhibitionTitle")}
            >
              <EyeOff className="size-3" aria-hidden />
              {t("rounds.exhibitionChip")}
            </span>
          )}
          {round.minPerTableOverride !== null && round.maxPerTableOverride !== null && (
            <span
              className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
              title={t("rounds.overrideTitle")}
            >
              <SlidersHorizontal className="size-3" aria-hidden />
              {t("rounds.tablesOf", { min: round.minPerTableOverride, max: round.maxPerTableOverride })}
            </span>
          )}
          {round.byeAwardModeOverride === "average" ? (
            <span
              className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
              title={t("rounds.byeAvgChipTitle")}
            >
              <UserRoundX className="size-3" aria-hidden />
              {t("rounds.byeAvgChip")}
            </span>
          ) : round.byePointsOverride !== null && (
            <span
              className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
              title={t("rounds.byeChipTitle", { n: round.byePointsOverride })}
            >
              <UserRoundX className="size-3" aria-hidden />
              {t("rounds.byeChip", { n: round.byePointsOverride })}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex">
            <ClipboardList className="size-3.5" aria-hidden />
            {t("rounds.confirmed", { locked: stats.locked, total: stats.total })}
          </span>
          {stats.total > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11 gap-1.5 px-3 text-muted-foreground hover:text-foreground"
              onClick={() => setPrintOpen(true)}
              aria-label={t("rounds.printSlipsAria", { n: round.number })}
            >
              <Printer className="size-4" aria-hidden />
              <span className="hidden md:inline">{t("rounds.printSlips")}</span>
            </Button>
          )}
          {/* Seat editing + round removal are organizer actions; staff
              devices keep the read-only helpers (print slips, score jump). */}
          {!staffMode && canEditSeats && (
            <Button
              variant={editing ? "default" : "ghost"}
              size="sm"
              className={cn(
                "min-h-11 gap-1.5 px-3",
                editing
                  ? "bg-amber-600 text-white hover:bg-amber-700 dark:bg-amber-500 dark:text-amber-950 dark:hover:bg-amber-400"
                  : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => {
                stopDragScroll();
                setSwapMode((v) => !v);
                setSelectedPid(null);
                setDragPid(null);
                setDragOverPid(null);
              }}
              aria-pressed={editing}
              aria-label={editing ? t("rounds.doneEditing") : t("rounds.editSeatsAria", { n: round.number })}
            >
              {editing ? <ClipboardList className="size-4" aria-hidden /> : <Users className="size-4" aria-hidden />}
              {editing ? t("rounds.doneEditing") : t("rounds.editSeats")}
            </Button>
          )}
          {!staffMode &&
            (isBonus ? (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11 gap-1.5 px-3 text-muted-foreground hover:text-rose-700 dark:hover:text-rose-300"
                  disabled={removePending}
                >
                  {removePending ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <X className="size-4" aria-hidden />
                  )}
                  {t("rounds.remove")}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t("rounds.removeBonusTitle", { label: round.label ?? t("rounds.bonusDefaultLabel", { n: round.number }) })}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {stats.pending > 0 ? t("rounds.removePendingDesc") : t("rounds.removeCleanDesc")}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel className="min-h-11">{t("rounds.keepIt")}</AlertDialogCancel>
                  <AlertDialogAction
                    className="min-h-11"
                    onClick={() => actions.deleteBonusRound.mutate(round.number)}
                  >
                    {t("rounds.removeBonusAction")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : (
            isLatest && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="ghost" size="sm" className="min-h-11 gap-1.5 px-3 text-muted-foreground" disabled={removePending}>
                    {removePending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <Undo2 className="size-4" aria-hidden />
                    )}
                    {t("rounds.unpair")}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t("rounds.unpairTitle", { n: round.number })}</AlertDialogTitle>
                    <AlertDialogDescription>
                      {stats.pending > 0 ? t("rounds.unpairPendingDesc") : t("rounds.unpairCleanDesc")}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel className="min-h-11">{t("rounds.keepRound")}</AlertDialogCancel>
                    <AlertDialogAction className="min-h-11" onClick={() => actions.unpairRound.mutate(round.number)}>
                      {t("rounds.unpairAction")}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )
          ))}
        </div>
      </CardHeader>

      <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
        {editing && (
          <div className="mb-3 rounded-lg border border-dashed border-amber-400 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-600 dark:bg-amber-950/50 dark:text-amber-200">
            <div className="flex items-start gap-2">
              <Users className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{t("rounds.swapModeHint")}</span>
              {(swapPending || replacePending) && (
                <Loader2 className="ms-auto size-4 shrink-0 animate-spin" aria-hidden />
              )}
            </div>
            <div className="mt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-9 gap-1.5 border-amber-400/70 bg-background/70 text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/70"
                onClick={() => setReplaceOpen(true)}
                disabled={swapPending || replacePending}
                aria-label={t("rounds.replaceSeatAria")}
              >
                <UserPlus className="size-4" aria-hidden />
                {t("rounds.replaceSeat")}
              </Button>
            </div>
          </div>
        )}
        <div className={cn("grid gap-3", stats.total > 4 ? "sm:grid-cols-2" : "sm:grid-cols-2 xl:grid-cols-3")}>
          {round.pairings.map((pairing) => {
            const state = pairing.score?.state ?? "MISSING";
            const isBye = pairing.tableNumber === 0;
            // R72 pool chip: when every seat shares one pool label, the card
            // wears it — at arm's length you can see tables 1–6 are Group A.
            // A MANUAL seat swap that mixes pools makes the chip vanish (the
            // groups differ), which is exactly the honest signal you want.
            const seatGroups = pairing.playerIds.map(
              (pid) => event.players.find((p) => p.id === pid)?.group ?? null
            );
            const pool =
              seatGroups.length > 0 && seatGroups.every((g) => g === seatGroups[0])
                ? seatGroups[0]
                : null;
            return (
              <div
                key={pairing.id}
                className={cn(
                  "flex flex-col gap-3 rounded-lg border p-3 transition-colors",
                  isBye && "border-dashed bg-muted/30",
                  !isBonus && state === "DISPUTED" && "border-rose-300 dark:border-rose-800",
                  isBonus && state === "DISPUTED" && "border-rose-300 dark:border-rose-800",
                  editing && "border-amber-300 dark:border-amber-700",
                  // Whole-table cue: the card containing the hovered seat
                  // lights up so the drop target is unmistakable mid-drag
                  // (chips are small; cards read at arm's length).
                  dragOverPid !== null &&
                    pairing.playerIds.includes(dragOverPid) &&
                    "ring-2 ring-amber-400 ring-offset-2 ring-offset-card dark:ring-amber-500"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  {isBye ? (
                    <ByeBadge />
                  ) : (
                    <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-sm font-semibold">
                      <span
                        className={cn(
                          "flex size-6 items-center justify-center rounded text-xs",
                          isBonus ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-primary/10 text-primary"
                        )}
                      >
                        {pairing.tableNumber}
                      </span>
                      {t("rounds.tableN", { n: pairing.tableNumber })}
                      {pool && (
                        <span
                          className="ms-0.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary"
                          title={t("groups.label")}
                        >
                          <Tag className="size-2.5" aria-hidden />
                          {pool}
                        </span>
                      )}
                    </span>
                  )}
                  <ScoreStateBadge state={state} />
                </div>
                {!isBye && (
                  <ul className="space-y-1.5" aria-label={t("rounds.playersAtAria", { n: pairing.tableNumber })}>
                    {pairing.playerIds.map((pid) => {
                      const player = event.players.find((p) => p.id === pid);
                      const placement = pairing.score?.placements.find((pl) => pl.playerId === pid);
                      const seed = pairing.seeds?.find((s) => s.playerId === pid)?.seed ?? null;
                      const isSelected = selectedPid === pid;
                      const isDragOver = dragOverPid === pid;
                      const isDragging = dragPid === pid;
                      // Tap mode: what swapping the selected player into THIS
                      // seat would repeat (0 = clean). Drag mode carries the
                      // warning on the ghost + hovered target instead.
                      const wouldRematch =
                        selectedPid !== null && selectedPid !== pid ? rematchIfSelected.get(pid) ?? 0 : 0;
                      if (editing) {
                        return (
                          <li key={pid}>
                            <button
                              type="button"
                              disabled={swapPending}
                              aria-pressed={isSelected}
                              aria-label={
                                t("rounds.seatChipAria", {
                                  name: player?.name ?? t("rounds.unknownPlayer"),
                                  table: pairing.tableNumber,
                                  state: isSelected ? t("rounds.seatSelected") : "",
                                }) +
                                (wouldRematch > 0
                                  ? " " +
                                    t(
                                      wouldRematch === 1 ? "rounds.seatRematchOne" : "rounds.seatRematchMany",
                                      { count: wouldRematch }
                                    )
                                  : "")
                              }
                              data-seat-pid={pid}
                              onPointerDown={(e) => beginSeatDrag(e, pid)}
                              onClick={() => tapPlayer(pid)}
                              className={cn(
                                "flex min-h-11 w-full cursor-grab touch-none select-none items-center gap-2 rounded-md border px-2 text-sm transition-[border-color,background-color,box-shadow,scale] active:cursor-grabbing",
                                isSelected
                                  ? "border-amber-500 bg-amber-100 shadow-sm ring-2 ring-amber-500/50 dark:bg-amber-950/70"
                                  : "border-dashed border-amber-400/70 bg-background/60 hover:bg-amber-100/70 dark:hover:bg-amber-950/40",
                                isDragOver && "scale-[1.02] border-solid border-amber-500 bg-amber-100 ring-2 ring-amber-400 dark:bg-amber-950/70",
                                // A drop that repeats a past matchup turns the
                                // target rose — still valid, just warned.
                                isDragOver && hoverRematch > 0 &&
                                  "border-rose-500 bg-rose-50 ring-2 ring-rose-400 dark:bg-rose-950/60",
                                isDragging && "opacity-30",
                                swapPending && "cursor-wait opacity-60"
                              )}
                            >
                              <GripVertical
                                className="size-3.5 shrink-0 text-amber-500/80"
                                aria-hidden
                              />
                              <PlayerAvatar name={player?.name ?? "?"} />
                              <span className="min-w-0 flex-1 truncate text-start">{player?.name ?? t("rounds.unknownPlayer")}</span>
                              {isSelected && (
                                <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white dark:bg-amber-500 dark:text-amber-950">
                                  1
                                </span>
                              )}
                              {wouldRematch > 0 && (
                                <span
                                  className="inline-flex shrink-0 items-center gap-0.5 rounded bg-rose-100 px-1 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-950/80 dark:text-rose-300"
                                  title={t(
                                    wouldRematch === 1 ? "rounds.rematchBadgeOne" : "rounds.rematchBadgeMany",
                                    { count: wouldRematch }
                                  )}
                                >
                                  <Repeat2 className="size-3" aria-hidden />×{wouldRematch}
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      }
                      return (
                        <li key={pid} className="flex items-center gap-2 text-sm">
                          {/* R80 bracket: the persisted seed rides the name —
                              "(1) Carla vs (8) Bruno" stays true forever. */}
                          {seed !== null && (
                            <span
                              className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-sky-100 text-[10px] font-bold tabular-nums text-sky-900 dark:bg-sky-950 dark:text-sky-200"
                              aria-label={t("rounds.seedAria", { n: seed })}
                              title={t("rounds.seedAria", { n: seed })}
                            >
                              {seed}
                            </span>
                          )}
                          <PlayerAvatar name={player?.name ?? "?"} />
                          <span className="min-w-0 flex-1 truncate">{player?.name ?? t("rounds.unknownPlayer")}</span>
                          {placement && (
                            <span className="tabular-nums text-xs text-muted-foreground" title={t("rounds.placementTitle")}>
                              #{placement.placement} · {placement.total} pts
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {isBye && (
                  // BYE seats show WHO is sitting out and their awarded
                  // points (the serialized total is the honest derived value —
                  // fixed consolation or the live per-player average).
                  <ul className="space-y-1.5" aria-label={t("rounds.byePlayersAria")}>
                    {pairing.playerIds.map((pid) => {
                      const player = event.players.find((p) => p.id === pid);
                      const placement = pairing.score?.placements.find((pl) => pl.playerId === pid);
                      return (
                        <li key={pid} className="flex items-center gap-2 text-sm">
                          <PlayerAvatar name={player?.name ?? "?"} />
                          <span className="min-w-0 flex-1 truncate">{player?.name ?? t("rounds.unknownPlayer")}</span>
                          {placement && (
                            <span
                              className="tabular-nums text-xs text-muted-foreground"
                              title={t("rounds.byeAwardPtsAria")}
                            >
                              +{placement.total} pts
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {!isBye && state !== "LOCKED" && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11 gap-1.5"
                    onClick={() => onScoreTable(pairing.id)}
                    disabled={editing}
                  >
                    <ClipboardList className="size-4" aria-hidden />
                    {state === "MISSING" ? t("rounds.scoreTable") : state === "DISPUTED" ? t("rounds.reviewDispute") : t("rounds.editScore")}
                  </Button>
                )}
                {state === "LOCKED" && (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Lock className="size-3.5" aria-hidden />
                    {t("rounds.confirmedHint")}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {complete && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-800 dark:text-emerald-300">
            <RefreshCcw className="size-3.5" aria-hidden /> {t("rounds.roundComplete")}
          </p>
        )}
        {/* Keyed remount (opened fresh each time) — no reset effects. */}
        {replaceOpen && (
          <ReplaceSeatDialog round={round} event={event} onClose={() => setReplaceOpen(false)} />
        )}
        {printOpen && <PrintSlipsDialog event={event} round={round} onClose={() => setPrintOpen(false)} />}
      </CardContent>

      {/* Drag ghost: a floating copy of the seat chip that follows the pointer.
          Rendered at body level so overflow/transform ancestors can't clip or
          re-anchor it; pointer-events-none so elementFromPoint sees through.
          State-styled: solid amber + swap icon over a valid seat, muted and
          dashed over nothing in particular (drop there does nothing). */}
      {dragPid && ghostPos && ghostPlayer && createPortal(
        <div
          className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2"
          style={{ left: ghostPos.x, top: ghostPos.y }}
          aria-hidden
        >
          <div
            className={cn(
              "flex min-h-11 -rotate-2 items-center gap-2 rounded-md border px-2 text-sm font-medium shadow-xl animate-in zoom-in-95 fade-in duration-150",
              dragOverPid
                ? "border-amber-500 bg-amber-100 text-zinc-900 shadow-amber-900/30 dark:bg-amber-950 dark:text-amber-50"
                : "border-dashed border-zinc-400/70 bg-background/90 text-muted-foreground shadow-zinc-900/10 dark:border-zinc-500"
            )}
          >
            <GripVertical
              className={cn(
                "size-3.5 shrink-0",
                dragOverPid ? "text-amber-500" : "text-muted-foreground/60"
              )}
              aria-hidden
            />
            <PlayerAvatar name={ghostPlayer.name} />
            <span className="max-w-36 truncate">{ghostPlayer.name}</span>
            {dragOverPid && <Repeat2 className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />}
            {dragOverPid && hoverRematch > 0 && (
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                <AlertTriangle className="size-3" aria-hidden />×{hoverRematch}
              </span>
            )}
          </div>
        </div>,
        document.body
      )}
    </Card>
  );
}

/* ---------------- Replace-a-no-show dialog ---------------- */

function ReplaceSeatDialog({
  round,
  event,
  onClose,
}: {
  round: ApiRound;
  event: ApiEventDetail;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const actions = useEventActions(event.id);

  // Seated roster: every player in this round's pairings, BYE table included.
  const seated = round.pairings.flatMap((pairing) =>
    pairing.playerIds.map((pid) => {
      const player = event.players.find((p) => p.id === pid);
      return {
        id: pid,
        name: player?.name ?? t("rounds.unknownPlayer"),
        tableNumber: pairing.tableNumber,
        isBye: pairing.tableNumber === 0,
      };
    })
  );
  // The server supports trading places with the BYE holder (remove a seated
  // player, add the BYE holder — they swap seats and the award follows), so
  // candidates exclude only REAL-table occupants, not the BYE.
  const realSeatedIds = new Set(seated.filter((s) => !s.isBye).map((s) => s.id));

  // Replacements: checked-in, not dropped, not at a real table this round —
  // late arrivals and BYE holders land here.
  const candidates = event.players
    .filter((p) => p.checkedIn && !p.dropped && !realSeatedIds.has(p.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  const [removeId, setRemoveId] = useState("");
  const [addId, setAddId] = useState("");
  const [alsoDrop, setAlsoDrop] = useState(false);
  // UX audit R90: searchable combobox options. The remove list keeps table
  // order (the organizer usually knows the table), and both lists match a
  // typed table number or the literal word "bye" as well as names.
  const removeOptions: PickerOption[] = seated.map((s) => ({
    id: s.id,
    name: s.name,
    terms: s.isBye ? ["bye", "0"] : [String(s.tableNumber)],
    badge: s.isBye ? (
      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-bold uppercase text-muted-foreground">
        {t("rounds.replaceByeTag")}
      </span>
    ) : (
      <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
        {t("rounds.replaceTableTag", { n: s.tableNumber })}
      </span>
    ),
  }));
  const addOptions: PickerOption[] = candidates.map((p) => ({ id: p.id, name: p.name }));
  const pending = actions.replaceSeat.isPending || (alsoDrop && actions.updatePlayer.isPending);
  const canReplace = removeId !== "" && addId !== "" && removeId !== addId && !pending;
  const removeName = seated.find((s) => s.id === removeId)?.name ?? "";

  function replace() {
    if (!canReplace) return;
    const dropIt = alsoDrop;
    actions.replaceSeat.mutate(
      { round: round.number, removePlayerId: removeId, addPlayerId: addId },
      {
        onSuccess: async () => {
          if (dropIt) {
            try {
              await actions.updatePlayer.mutateAsync({
                playerId: removeId,
                body: { dropped: true, checkedIn: false },
              });
              toast.success(t("toasts.playerDroppedAfterReplace", { name: removeName }));
            } catch {
              // The seat replacement succeeded; the drop's error toast is
              // already handled by the mutation hook. Keep the dialog open
              // so the organizer can retry the drop from the Players tab.
            }
          }
          onClose();
        },
      }
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto scroll-slim sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />
            {t("rounds.replaceTitle")}
          </DialogTitle>
          <DialogDescription>{t("rounds.replaceDesc")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="replace-remove">{t("rounds.replaceRemoveLabel")}</Label>
            <SearchablePlayerSelect
              id="replace-remove"
              ariaLabel={t("rounds.replaceRemoveAria")}
              placeholder={t("rounds.replaceRemovePh")}
              searchPlaceholder={t("rounds.replaceSearchPh")}
              options={removeOptions}
              disabledIds={new Set([addId].filter((x) => x !== ""))}
              value={removeId}
              onChange={setRemoveId}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="replace-add">{t("rounds.replaceAddLabel")}</Label>
            {candidates.length === 0 ? (
              <div className="rounded-lg border border-dashed p-4 text-center">
                <div className="mx-auto flex size-9 items-center justify-center rounded-full bg-accent">
                  <UserPlus className="size-4 text-accent-foreground" aria-hidden />
                </div>
                <p className="mt-2 text-sm font-medium">{t("rounds.replaceNoCandidates")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t("rounds.replaceNoCandidatesHint")}</p>
              </div>
            ) : (
              <SearchablePlayerSelect
                id="replace-add"
                ariaLabel={t("rounds.replaceAddAria")}
                placeholder={t("rounds.replaceAddPh")}
                searchPlaceholder={t("rounds.replaceSearchPh")}
                options={addOptions}
                disabledIds={new Set([removeId].filter((x) => x !== ""))}
                value={addId}
                onChange={setAddId}
              />
            )}
          </div>

          <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            {t("rounds.replaceHint")}
          </p>

          {removeId !== "" && (
            <label
              htmlFor="replace-also-drop"
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                alsoDrop ? "border-destructive/40 bg-destructive/5" : "bg-card hover:bg-accent/30"
              )}
            >
              <Checkbox
                id="replace-also-drop"
                checked={alsoDrop}
                onCheckedChange={(v) => setAlsoDrop(v === true)}
                className="mt-0.5 data-[state=checked]:border-destructive data-[state=checked]:bg-destructive data-[state=checked]:text-white"
                disabled={actions.updatePlayer.isPending}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{t("rounds.replaceAlsoDrop", { name: removeName })}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{t("rounds.replaceAlsoDropHint")}</span>
              </span>
            </label>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" className="min-h-11" onClick={onClose}>
            {t("rounds.replaceClose")}
          </Button>
          <Button
            className="min-h-11 gap-2 bg-amber-600 text-white hover:bg-amber-700 dark:bg-amber-500 dark:text-amber-950 dark:hover:bg-amber-400"
            onClick={replace}
            disabled={!canReplace}
          >
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <UserPlus className="size-4" aria-hidden />}
            {t("rounds.replaceConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------- Bonus round dialog ---------------- */

function BonusRoundDialog({
  event,
  defaultLabel,
  onClose,
}: {
  event: ApiEventDetail;
  defaultLabel: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const actions = useEventActions(event.id);
  const { data: standingsData } = useStandings(event.id);

  const available = event.players
    .filter((p) => p.checkedIn && !p.dropped)
    .sort((a, b) => a.name.localeCompare(b.name));
  const availableIds = new Set(available.map((p) => p.id));

  const rankedIds = (standingsData?.standings ?? [])
    .filter((s) => s.roundsPlayed > 0 && availableIds.has(s.playerId))
    .map((s) => s.playerId);

  const [label, setLabel] = useState(defaultLabel.slice(0, 48));
  // UX audit R90: name search over the bonus roster — same pattern as the
  // manual-BYE list, so both long pickers behave identically.
  const [bonusSearch, setBonusSearch] = useState("");
  const bonusVisible = useMemo(() => {
    const q = normName(bonusSearch.trim());
    if (!q) return available;
    return available.filter((p) => normName(p.name).includes(q));
  }, [available, bonusSearch]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [format, setFormat] = useState<"SWISS" | "ROUND_ROBIN">("SWISS");
  const [counts, setCounts] = useState(true);
  const [overrideOn, setOverrideOn] = useState(false);
  const [minSize, setMinSize] = useState(event.minPlayersPerTable);
  const [maxSize, setMaxSize] = useState(event.maxPlayersPerTable);
  // Per-round BYE policy — same model as the regular pair dialog: award mode
  // (event default / fixed / average) + fixed consolation points when fixed.
  const [byePointsStr, setByePointsStr] = useState("");
  const [byeModePick, setByeModePick] = useState<"default" | ByeAwardMode>("default");
  const byeParsed = byePointsStr.trim() === "" ? undefined : Number(byePointsStr);
  const byeInvalid =
    byeModePick === "fixed" &&
    byeParsed !== undefined &&
    (!Number.isInteger(byeParsed) || byeParsed < 0 || byeParsed > 100);

  const sizesInvalid = overrideOn && minSize > maxSize;
  const canCreate =
    label.trim().length > 0 && picked.size >= 2 && !sizesInvalid && !byeInvalid && !actions.createBonusRound.isPending;

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function pickTop(n: number) {
    setPicked(new Set(rankedIds.slice(0, n)));
  }

  function create() {
    if (!canCreate) return;
    actions.createBonusRound.mutate(
      {
        label: label.trim(),
        playerIds: [...picked],
        format,
        countsTowardStandings: counts,
        ...(overrideOn && !sizesInvalid && { minPerTable: minSize, maxPerTable: maxSize }),
        ...(byeModePick === "fixed" && byeParsed !== undefined && !byeInvalid && { byePoints: byeParsed }),
        ...(byeModePick !== "default" && { byeAwardMode: byeModePick }),
      },
      { onSuccess: onClose }
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto scroll-slim sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />
            {t("rounds.bonusDialogTitle")}
          </DialogTitle>
          <DialogDescription>{t("rounds.bonusDialogDesc")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="bonus-label">{t("rounds.bonusLabel")}</Label>
            <Input
              id="bonus-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={48}
              placeholder={t("rounds.bonusLabelPh")}
              aria-label={t("rounds.bonusLabelAria")}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>{t("rounds.playersPicked", { count: picked.size })}</Label>
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" variant="outline" size="sm" className="min-h-9 px-2.5 text-xs" onClick={() => setPicked(new Set(available.map((p) => p.id)))}>
                  {t("rounds.all")}
                </Button>
                <Button type="button" variant="outline" size="sm" className="min-h-9 px-2.5 text-xs" onClick={() => setPicked(new Set())}>
                  {t("rounds.none")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-9 px-2.5 text-xs"
                  onClick={() => pickTop(4)}
                  disabled={rankedIds.length === 0}
                  title={rankedIds.length === 0 ? t("rounds.topDisabledTitle") : t("rounds.top4Title")}
                >
                  {t("rounds.top4")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-9 px-2.5 text-xs"
                  onClick={() => pickTop(8)}
                  disabled={rankedIds.length === 0}
                  title={rankedIds.length === 0 ? t("rounds.topDisabledTitle") : t("rounds.top8Title")}
                >
                  {t("rounds.top8")}
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <PlayerSearchRow value={bonusSearch} onChange={setBonusSearch} count={available.length} />
              {/* R107: the bonus picker was an unnamed scroll area — now a focusable named region. */}
              <ScrollRegion className="max-h-56 overflow-y-auto scroll-slim rounded-lg border p-2" label={t("rounds.bonusPickerAria")}>
                {bonusVisible.length === 0 ? (
                  <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                    {t("rounds.playerNoMatch", { q: bonusSearch.trim() })}
                  </p>
                ) : (
                  bonusVisible.map((p) => (
                    <Label
                      key={p.id}
                      htmlFor={`bonus-p-${p.id}`}
                      className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 transition-colors hover:bg-muted/50"
                    >
                      <Checkbox
                        id={`bonus-p-${p.id}`}
                        checked={picked.has(p.id)}
                        onCheckedChange={() => toggle(p.id)}
                      />
                      <PlayerAvatar name={p.name} />
                      <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                    </Label>
                  ))
                )}
              </ScrollRegion>
            </div>
            {picked.size < 2 && (
              <p className="text-xs text-muted-foreground">{t("rounds.pickMore")}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label>{t("rounds.pairingFormat")}</Label>
            <RadioGroup
              value={format}
              onValueChange={(v) => setFormat(v as "SWISS" | "ROUND_ROBIN")}
              className="flex gap-2"
              aria-label={t("rounds.bonusFormatAria")}
            >
              <Label
                htmlFor="bonus-swiss"
                className={cn(
                  "flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm transition-colors",
                  format === "SWISS" ? "border-primary bg-accent/60" : "hover:bg-muted/50"
                )}
              >
                <RadioGroupItem value="SWISS" id="bonus-swiss" />
                {t("rounds.swissSeeding")}
              </Label>
              <Label
                htmlFor="bonus-rr"
                className={cn(
                  "flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm transition-colors",
                  format === "ROUND_ROBIN" ? "border-primary bg-accent/60" : "hover:bg-muted/50"
                )}
              >
                <RadioGroupItem value="ROUND_ROBIN" id="bonus-rr" />
                {t("rounds.randomMix")}
              </Label>
            </RadioGroup>
          </div>

          <div className="rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="bonus-counts" className="flex items-center gap-2 text-sm font-medium">
                <EyeOff
                  className={cn("size-4", counts ? "text-muted-foreground" : "text-amber-600 dark:text-amber-400")}
                  aria-hidden
                />
                {t("rounds.countsSwitch")}
              </Label>
              <Switch id="bonus-counts" checked={counts} onCheckedChange={setCounts} aria-label={t("rounds.countsAria")} />
            </div>
            {!counts && (
              <p className="mt-2 rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                {t("rounds.exhibitionHint")}
              </p>
            )}
          </div>

          <div className="rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="bonus-size-override" className="flex items-center gap-2 text-sm font-medium">
                <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
                {t("rounds.tableSizes")}
              </Label>
              <Switch
                id="bonus-size-override"
                checked={overrideOn}
                onCheckedChange={setOverrideOn}
                aria-label={t("rounds.bonusOverrideAria")}
              />
            </div>
            {overrideOn && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="bonus-size-min" className="text-xs text-muted-foreground">
                    {t("rounds.minPerTable")}
                  </Label>
                  <Select value={String(minSize)} onValueChange={(v) => setMinSize(Number(v))}>
                    <SelectTrigger id="bonus-size-min" className="min-h-11" aria-label={t("rounds.bonusMinAria")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SIZE_OPTIONS.map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {t("common.playersN", { n })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="bonus-size-max" className="text-xs text-muted-foreground">
                    {t("rounds.maxPerTable")}
                  </Label>
                  <Select value={String(maxSize)} onValueChange={(v) => setMaxSize(Number(v))}>
                    <SelectTrigger id="bonus-size-max" className="min-h-11" aria-label={t("rounds.bonusMaxAria")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SIZE_OPTIONS.map((n) => (
                        <SelectItem key={n} value={String(n)} disabled={n < minSize}>
                          {t("common.playersN", { n })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {sizesInvalid && (
                  <p className="col-span-2 flex items-center gap-1.5 text-xs text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="size-3.5" aria-hidden />
                    {t("rounds.errMaxMin")}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Per-round BYE award (subset leftovers): mode + fixed points */}
          <div className="rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <Label className="flex items-center gap-2 text-sm font-medium">
                <UserRoundX className="size-4 text-muted-foreground" aria-hidden />
                {t("rounds.byeAwardLabel")}
              </Label>
              <Select
                value={byeModePick}
                onValueChange={(v) => setByeModePick(v as "default" | ByeAwardMode)}
              >
                <SelectTrigger className="h-9 w-[9.5rem]" aria-label={t("rounds.byeModeAria")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">{t("rounds.byeModeDefault")}</SelectItem>
                  <SelectItem value="fixed">{t("rounds.byeModeFixed")}</SelectItem>
                  <SelectItem value="average">{t("rounds.byeModeAverage")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {byeModePick === "fixed" && (
              <div className="mt-2">
                <Input
                  id="bonus-bye"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  step={1}
                  value={byePointsStr}
                  onChange={(e) => setByePointsStr(e.target.value)}
                  placeholder={t("rounds.byeDefault", { n: event.scoringRules.byePoints })}
                  aria-label={t("rounds.byeAria")}
                  className="h-9 w-24 text-end tabular-nums"
                />
              </div>
            )}
            <p className="mt-1.5 text-xs text-muted-foreground">
              {byeModePick === "average"
                ? t("rounds.byeAvgHint")
                : byeModePick === "fixed"
                  ? t("rounds.byeBonusHint", { n: event.scoringRules.byePoints })
                  : event.scoringRules.byeAwardMode === "average"
                    ? t("rounds.byeAvgEventHint", { n: event.scoringRules.byePoints })
                    : t("rounds.byeBonusHint", { n: event.scoringRules.byePoints })}
            </p>
            {byeInvalid && (
              <p className="mt-1.5 flex items-center gap-1.5 text-xs text-rose-700 dark:text-rose-300">
                <AlertTriangle className="size-3.5" aria-hidden />
                {t("rounds.byeErr")}
              </p>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" className="min-h-11" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button className="min-h-11 gap-2" onClick={create} disabled={!canCreate}>
            {actions.createBonusRound.isPending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Sparkles className="size-4" aria-hidden />
            )}
            {t("rounds.createBonus")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
