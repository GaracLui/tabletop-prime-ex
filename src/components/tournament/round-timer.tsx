"use client";

// Round timer — one feature, two surfaces:
// - Workspace (RoundTimerControl): the organizer starts a per-round time limit
//   (presets or custom minutes) and can stop/restart it. Only meaningful for
//   ACTIVE events; the server enforces that too.
// - Venue screen (RoundTimerChip): a big countdown next to the event title,
//   ticking from server-stamped startedAt + durationMin (client-subtracted —
//   no per-second server work). Amber inside the last 5 minutes, red with a
//   "time's up" state once expired, so the room always sees the round clock.
//
// Clock-skew note: both surfaces derive remaining time from the ISO start
// stamp against the device clock. Organizer and venue are typically on the
// same LAN/machine; a skew would shift every view by the same constant.

import { useEffect, useMemo, useRef, useState } from "react";
import { AlarmClockOff, Hourglass, Loader2, Play, Square, Timer } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { playTimerUpChime } from "@/lib/sound";

export interface RoundTimerState {
  /** Milliseconds left (clamped at 0 once expired). */
  msLeft: number;
  expired: boolean;
  /** Last five minutes — the "hurry up" band. */
  urgent: boolean;
}

/** Pure countdown math shared by both surfaces. */
export function computeRoundTimerState(startedAt: string, durationMin: number, now: Date): RoundTimerState {
  const endsAt = new Date(startedAt).getTime() + durationMin * 60_000;
  const msLeft = Math.max(0, endsAt - now.getTime());
  return { msLeft, expired: msLeft <= 0, urgent: !Number.isNaN(endsAt) && msLeft <= 5 * 60_000 };
}

/** MM:SS under an hour, H:MM:SS beyond — monospace-friendly, tabular. */
export function formatCountdown(msLeft: number): string {
  const totalSec = Math.floor(msLeft / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Spoken form for aria labels ("42 minutes, 17 seconds" / "12 seconds"). */
type TFunc = ReturnType<typeof useI18n>["t"];
function speakMsLeft(msLeft: number, t: TFunc): string {
  const totalSec = Math.floor(msLeft / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return t("venue.timerAriaHMS", { h, m, s });
  if (m > 0) return t("venue.timerAriaMS", { m, s });
  return t("venue.timerAriaS", { s });
}

/* ---------------- Venue chip ---------------- */

export function RoundTimerChip({
  startedAt,
  durationMin,
  now,
  round,
  large = false,
}: {
  startedAt: string;
  durationMin: number;
  /** The venue header's shared 1-second tick (null until mounted — SSR-safe). */
  now: Date | null;
  /** Current round number, for the spoken label. */
  round: number;
  /** TV mode scales the countdown up. */
  large?: boolean;
}) {
  const { t } = useI18n();
  const state = now ? computeRoundTimerState(startedAt, durationMin, now) : null;
  // PROD-003 — sound alert: one descending chime the moment the countdown
  // crosses zero, so the room hears the round end without watching the
  // screen. Keyed to THIS timer session (startedAt + duration) via a ref: a
  // re-render, tab switch or clock tick never replays it, and a restart
  // (new startedAt) rearms it. Best-effort like every chime here — gesture-
  // gated browsers stay silent and the red pulse carries the announcement.
  const chimedFor = useRef<string | null>(null);
  const timerKey = `${startedAt}:${durationMin}`;
  useEffect(() => {
    if (!state?.expired) return;
    if (chimedFor.current === timerKey) return;
    chimedFor.current = timerKey;
    playTimerUpChime();
  }, [state?.expired, timerKey]);
  if (!state) {
    // Placeholder keeps layout stable before the first client tick.
    return (
      <span
        className={cn(
          "inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/5 px-3 font-mono font-semibold tabular-nums text-primary",
          large ? "py-1.5 text-2xl" : "py-1 text-sm"
        )}
      >
        <Timer className={cn("animate-pulse", large ? "size-6" : "size-4")} aria-hidden />
        --:--
      </span>
    );
  }

  const label = state.expired
    ? t("venue.timerExpiredTitle")
    : t("venue.timerAria", { round, time: speakMsLeft(state.msLeft, t) });

  return (
    <span
      role="timer"
      aria-label={label}
      title={t("venue.timerTitle", { minutes: durationMin })}
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3 font-mono font-bold tabular-nums transition-colors",
        large ? "py-1.5 text-3xl" : "py-1 text-sm",
        state.expired
          ? "border-red-600/60 bg-red-100 text-red-800 dark:border-red-500/60 dark:bg-red-950/60 dark:text-red-300"
          : state.urgent
            ? "border-amber-500/60 bg-amber-100 text-amber-900 dark:border-amber-500/50 dark:bg-amber-950/60 dark:text-amber-200"
            : "border-emerald-600/40 bg-emerald-100 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950/50 dark:text-emerald-200"
      )}
    >
      {state.expired ? (
        <AlarmClockOff className={cn("animate-pulse", large ? "size-8" : "size-4")} aria-hidden />
      ) : state.urgent ? (
        <Hourglass className={cn(large ? "size-7" : "size-4")} aria-hidden />
      ) : (
        <Timer className={cn(large ? "size-7" : "size-4")} aria-hidden />
      )}
      {state.expired ? (
        <span className="font-sans font-semibold tracking-wide">{t("venue.timerExpired")}</span>
      ) : (
        formatCountdown(state.msLeft)
      )}
    </span>
  );
}

/* ---------------- Workspace control ---------------- */

const PRESETS = [45, 60, 75, 90] as const;

// R70 UX sweep — the organizer's last-used minutes (preset or custom) persist
// on the device, same key family as the venue prefs (ttprime:venue-*), so a
// weekend of 60-minute rounds never silently re-defaults to 75.
const TIMER_MINUTES_KEY = "ttprime:timer-minutes";

function loadSavedTimerMinutes(): number | null {
  try {
    const raw = window.localStorage.getItem(TIMER_MINUTES_KEY);
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    return Number.isInteger(n) && n >= 5 && n <= 240 ? n : null;
  } catch {
    return null;
  }
}

function saveTimerMinutes(minutes: number): void {
  try {
    window.localStorage.setItem(TIMER_MINUTES_KEY, String(minutes));
  } catch {
    /* storage unavailable (private mode) — the timer works, it just re-asks */
  }
}

export function RoundTimerControl({
  startedAt,
  durationMin,
  onStart,
  onStop,
  pending = false,
}: {
  startedAt: string | null;
  durationMin: number | null;
  onStart: (minutes: number) => void;
  onStop: () => void;
  pending?: boolean;
}) {
  const { t } = useI18n();
  const running = !!startedAt && !!durationMin;
  // Local 1s tick — only while a timer is running (idle control never re-renders).
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    if (!running) return;
    const tick = setTimeout(() => setNow(new Date()), 0);
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => {
      clearTimeout(tick);
      clearInterval(id);
    };
  }, [running]);

  const [selected, setSelected] = useState<number>(() => {
    // Restore the device's last-used minutes at first render — the control
    // only ever mounts inside the client workspace (never SSR), so the lazy
    // initializer is hydration-safe (same pattern as the workspace's stored
    // passcode/identity state).
    if (typeof window === "undefined") return 75;
    return loadSavedTimerMinutes() ?? 75;
  });
  const [custom, setCustom] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    const saved = loadSavedTimerMinutes();
    // A saved value outside the preset chips comes back as a custom entry so
    // the “what will start if I press Start” answer stays exactly honest.
    return saved !== null && !(PRESETS as readonly number[]).includes(saved) ? String(saved) : "";
  });
  const parsedCustom = Number.parseInt(custom, 10);
  const customValid = custom.trim() !== "" && Number.isInteger(parsedCustom) && parsedCustom >= 5 && parsedCustom <= 240;
  const minutes = customValid ? parsedCustom : selected;

  // Persist every change — presets and valid custom values alike (writing to
  // localStorage IS the external-system sync; nothing cascades).
  useEffect(() => {
    saveTimerMinutes(minutes);
  }, [minutes]);

  const state = useMemo(
    () => (running && now ? computeRoundTimerState(startedAt!, durationMin!, now) : null),
    [running, now, startedAt, durationMin]
  );

  return (
    <section
      aria-label={t("workspace.timer.title")}
      className={cn(
        "rounded-xl border bg-card p-4 sm:p-5",
        state?.expired && "border-red-600/50 dark:border-red-500/50",
        state?.urgent && !state.expired && "border-amber-500/60 dark:border-amber-500/50"
      )}
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-lg",
              state?.expired
                ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
                : state?.urgent
                  ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                  : "bg-primary/10 text-primary"
            )}
          >
            {state?.expired ? <AlarmClockOff className="size-5" aria-hidden /> : <Timer className="size-5" aria-hidden />}
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{t("workspace.timer.title")}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {running ? t("workspace.timer.runningDesc") : t("workspace.timer.desc")}
            </p>
          </div>
        </div>

        {running && state ? (
          <div className="flex flex-wrap items-center gap-3">
            <span
              role="timer"
              aria-label={
                state.expired
                  ? t("venue.timerExpiredTitle")
                  : t("workspace.timer.runningAria", { time: speakMsLeft(state.msLeft, t) })
              }
              className={cn(
                "inline-flex items-center gap-2 rounded-lg border px-4 py-2 font-mono text-3xl font-bold tabular-nums sm:text-4xl",
                state.expired
                  ? "border-red-600/60 bg-red-100 text-red-800 dark:border-red-500/60 dark:bg-red-950/60 dark:text-red-300"
                  : state.urgent
                    ? "border-amber-500/60 bg-amber-100 text-amber-900 dark:border-amber-500/50 dark:bg-amber-950/60 dark:text-amber-200"
                    : "border-emerald-600/40 bg-emerald-100 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950/50 dark:text-emerald-200"
              )}
            >
              {state.expired ? (
                <>
                  <AlarmClockOff className="size-7 animate-pulse" aria-hidden />
                  <span className="font-sans text-lg font-semibold tracking-wide sm:text-xl">
                    {t("workspace.timer.expired")}
                  </span>
                </>
              ) : (
                formatCountdown(state.msLeft)
              )}
            </span>
            <Button
              variant="outline"
              className="min-h-11 gap-2"
              onClick={onStop}
              disabled={pending}
              aria-label={t("workspace.timer.stop")}
            >
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Square className="size-4" aria-hidden />}
              {t("workspace.timer.stop")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label={t("workspace.timer.presetsAria")}
              className="flex flex-wrap items-center gap-1.5"
            >
              {PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setSelected(p);
                    setCustom("");
                  }}
                  aria-pressed={!customValid && selected === p}
                  className={cn(
                    "min-h-9 rounded-full border px-3 text-sm font-medium tabular-nums transition-colors",
                    !customValid && selected === p
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border bg-secondary text-secondary-foreground hover:bg-secondary/70"
                  )}
                >
                  {p}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                inputMode="numeric"
                min={5}
                max={240}
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                placeholder={t("workspace.timer.customPlaceholder")}
                aria-label={t("workspace.timer.customAria")}
                className="h-9 w-24 tabular-nums"
              />
              <Button className="min-h-9 gap-1.5 px-3" onClick={() => onStart(minutes)} disabled={pending || !minutes}>
                {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Play className="size-4" aria-hidden />}
                {t("workspace.timer.start")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
