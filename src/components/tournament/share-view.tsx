"use client";

// Public venue screen: standings + current round tables + judge-call buttons.
// Reached via /#/share/<CODE> (hash-routed inside the single-route sandbox).
// Honesty rules apply here too: standings hidden when unpublished, honest
// 404 for unknown codes, judge calls only for seated tables of running events.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pingUsage } from "@/lib/usage-client";
import {
  BellRing,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock,
  Columns3,
  EyeOff,
  Focus,
  Loader2,
  Lock,
  Maximize,
  Minimize,
  MonitorSpeaker,
  Pause,
  Play,
  Printer,
  QrCode,
  Radio,
  ScrollText,
  Search,
  Send,
  Sigma,
  Sparkles,
  TrendingUp,
  Trophy,
  Tv,
  UserCheck,
  UserRoundX,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollRegion } from "@/components/ui/scroll-region";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { ErrorState } from "@/components/tournament/error-state";
import { PlayerAvatar } from "@/components/tournament/player-avatar";
import dynamic from "next/dynamic";
// R76 perf: the venue print sheet (with the whole qrcode dependency) loads
// only if someone actually presses “Print” on the big screen.
const VenuePrintDialog = dynamic(
  () => import("@/components/tournament/print-venue").then((m) => m.VenuePrintDialog),
  { ssr: false }
);
import { ScoreStateBadge } from "@/components/tournament/status-badges";
import { RoundTimerChip } from "@/components/tournament/round-timer";
import { TieDetailDialog } from "@/components/tournament/tie-detail-dialog";
import { Input } from "@/components/ui/input";
import { normName } from "@/lib/norm";
import { LanguageSwitcher, useI18n, type TKey } from "@/lib/i18n";
import { VenueShareButton } from "@/components/tournament/share-menu";
import { STANDINGS_COLS, DEFAULT_STANDINGS_COLS, type StandingsCol, type StandingsColsState } from "@/lib/tournament/standings-cols";
import { playResultChime } from "@/lib/sound";
import { useJudgeCallFromShare, useSelfCheckIn, useShareView } from "@/hooks/use-tournament";
import { useVenueLive } from "@/hooks/use-event-stream";
import { VenuePlayerJourneyDialog } from "@/components/tournament/venue-player-journey";
import { useDocumentTitle } from "@/hooks/use-document-title";
import type { ShareViewResponse } from "@/lib/tournament/client";
import { MovementBadge } from "@/components/tournament/movement-badge";
import type { MovementPayload } from "@/lib/tournament/movement";
import { cn } from "@/lib/utils";

const MEDALS = ["🥇", "🥈", "🥉"];

// Device-level venue preferences (rounds 33 + 39): one physical big screen,
// one preference each — TV rotation state/interval, table focus and the
// result chime.
const TV_KEY = "ttprime:venue-tv";
const TV_INTERVAL_KEY = "ttprime:venue-tv-interval";
const FOCUS_KEY = "ttprime:venue-focus";
const FOCUS_LIVE_KEY = "ttprime:venue-focus-live";
const CHIME_KEY = "ttprime:venue-chime";
const COLS_KEY = "ttprime:venue-cols";
const RECENT_ROUND_KEY = "ttprime:venue-recent-round";
type TvSlideKey = "standings" | "results" | "tables";
const EMPTY_RECENT: ShareViewResponse["recent"] = [];
const EMPTY_TABLES: ShareViewResponse["tables"] = [];
const EMPTY_BYES: ShareViewResponse["currentByes"] = [];

// Venue column customization (rounds 34 + 55): which extra numeric columns
// this DEVICE's big screen shows beside rank/player/points. Rank, player and
// points are the table itself — always on. Wins/Game/Placement are opt-in,
// and the game/placement toggles only exist when the event's scoring rules
// actually COUNT those components (a position-only event must not offer a
// column of misleading zeros). Round 55 adds every remaining tiebreaker
// basis the engine already computes (margin, Buchholz, table strength,
// best placement, drop-worst, tiebreak stat, per-round average).
interface VenueCols extends StandingsColsState {
  wins: boolean;
  game: boolean;
  table: boolean;
}
// R78: `game` defaults ON — the organizer table always shows accumulated game
// points, so the big screen should too (still gated by the scoring rules:
// a position-only event never gets a column of zeros).
const DEFAULT_VENUE_COLS: VenueCols = {
  wins: true,
  game: true,
  table: false,
  ...DEFAULT_STANDINGS_COLS,
};

// The round-55 columns, in render order (tablePoints keeps its own round-34
// toggle under the component gate).
type ExtraVenueCol = Exclude<StandingsCol, "tablePoints">;
const EXTRA_VENUE_COLS: ExtraVenueCol[] = STANDINGS_COLS.filter(
  (c): c is ExtraVenueCol => c !== "tablePoints"
);

const VENUE_EXTRA_LABEL: Record<ExtraVenueCol, TKey> = {
  tiebreakPoints: "venue.colTiebreak",
  vpPercentage: "venue.colVpPct",
  margin: "venue.colMargin",
  buchholz: "venue.colBuchholz",
  tableStrength: "venue.colStrength",
  bestPlacement: "venue.colBestPlace",
  dropWorstRound: "venue.colDropWorst",
  avgPoints: "venue.colAvg",
};

function sanitizeVenueCols(raw: string | null): VenueCols {
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<VenueCols>) : {};
    const out: VenueCols = { ...DEFAULT_VENUE_COLS };
    if (typeof parsed.wins === "boolean") out.wins = parsed.wins;
    if (typeof parsed.game === "boolean") out.game = parsed.game;
    if (typeof parsed.table === "boolean") out.table = parsed.table;
    for (const col of EXTRA_VENUE_COLS) {
      if (typeof parsed[col] === "boolean") out[col] = parsed[col] as boolean;
    }
    return out;
  } catch {
    return { ...DEFAULT_VENUE_COLS };
  }
}

// Tracks the device's network presence via the browser's own online/offline
// events. Covers the failure class react-query can't see: with
// networkMode "online" (v5 default) a dead Wi-Fi PAUSES polling silently —
// no fetch, no error — so the header badge needs this signal to stay honest.
function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);
  return online;
}

// Fresh-result detection (rounds 28 + 33): rows that APPEAR after the first
// paint (i.e. a table confirmed while the screen was already up) — or whose
// confirmation stamp CHANGED (a re-locked, revised result) — come back as a
// set of row keys. Lifted out of RecentResults so the chime fires even while
// the TV carousel is showing another slide. First paint and bulk (re)publish
// never flash — that would light up the whole list for nothing.
function useFreshResultKeys(published: boolean, results: ShareViewResponse["recent"]) {
  const seenRef = useRef<Map<string, string> | null>(null);
  const freshTimerRef = useRef<number | null>(null);
  const [freshKeys, setFreshKeys] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!published) {
      seenRef.current = null;
      return;
    }
    const stamps = new Map(results.map((r) => [`${r.round}-${r.table}`, r.at] as const));
    const prev = seenRef.current;
    seenRef.current = stamps;
    if (prev === null || prev.size === 0) return;
    const changed = [...stamps.entries()].filter(([k, at]) => prev.get(k) !== at).map(([k]) => k);
    if (changed.length === 0) return;
    setFreshKeys(new Set(changed));
    if (freshTimerRef.current !== null) window.clearTimeout(freshTimerRef.current);
    freshTimerRef.current = window.setTimeout(() => setFreshKeys(new Set()), FRESH_MS);
  }, [results, published]);
  useEffect(
    () => () => {
      if (freshTimerRef.current !== null) window.clearTimeout(freshTimerRef.current);
    },
    []
  );
  return freshKeys;
}

export function ShareView({
  code,
  onExit,
  highlightTable = null,
  roundParam = null,
  embed = false,
}: {
  code: string;
  onExit: () => void;
  /** Table number deep-linked from a table slip's QR (/?t=N) — that table's
   * card gets a "Your table" highlight. Null when opened without a target. */
  highlightTable?: number | null;
  /** Round number deep-linked from a share link (/?round=N) — the results
   * ticker opens pre-filtered to that round (an explicit link outranks the
   * device's stored round preference). Null when opened without one. */
  roundParam?: number | null;
  /** Embed mode (/?embed=1, round 37): the compact chrome-free variant for
   * <iframe> embedding on a club site. Same honest data, no device controls
   * (TV/print/manager) — a widget should never offer to drive the venue. */
  embed?: boolean;
}) {
  const { t } = useI18n();
  const { data, isLoading, error, refetch, isRefetching, dataUpdatedAt, isRefetchError } = useShareView(code);
  const online = useOnlineStatus();
  const [callTable, setCallTable] = useState<number | null>(null);
  // PROD-003 — the venue rides the SSE change feed (by-code stream): a score
  // confirming, a round pairing or a publish flip invalidates the share
  // payload instantly, instead of waiting out the 15 s polling heartbeat
  // (which stays as the fallback for environments where SSE can't run).
  useVenueLive(code);

  // R70 UX sweep — the tab follows the view: a venue screen announces the
  // event name in the browser tab (and the window title when cast to a TV
  // via a browser). Null while loading — never a placeholder title.
  useDocumentTitle(data ? `${data.event.name} — TableTop Prime` : null);

  // ---- TV / broadcast mode (round 33) -------------------------------------
  // Device-level preference, hydrated after mount (SSR-safe). While active,
  // the available panels rotate full-width instead of stacking in a grid.
  const [tvPref, setTvPref] = useState(false);
  const [tvInterval, setTvInterval] = useState<10 | 20 | 30>(20);
  // Table focus (round 39): a second broadcast mode — instead of rotating
  // panels, ONE table's card fills the screen and the rotation walks the
  // tables. Same device pref model as TV, and the two are mutually exclusive
  // (one screen, one broadcast). Hydrated in the same deferred effect.
  const [focusPref, setFocusPref] = useState(false);
  // Live-only rotation (round 43): when on, the focus carousel skips tables
  // whose results are already LOCKED — the big screen spends its airtime on
  // tables still waiting, not on re-announcing finished ones. Device pref
  // like TV/focus, hydrated in the same deferred effect, default OFF (an
  // existing venue setup keeps its current behavior until it opts in).
  const [focusLivePref, setFocusLivePref] = useState(false);
  useEffect(() => {
    try {
      setTvPref(localStorage.getItem(TV_KEY) === "on");
      const raw = Number(localStorage.getItem(TV_INTERVAL_KEY));
      if (raw === 10 || raw === 20 || raw === 30) setTvInterval(raw);
      setFocusPref(localStorage.getItem(FOCUS_KEY) === "on");
      setFocusLivePref(localStorage.getItem(FOCUS_LIVE_KEY) === "on");
    } catch {
      /* private mode — defaults */
    }
  }, []);

  // R87: usage heartbeat — while a broadcast mode (TV carousel or table
  // focus) is on screen, report +60s per minute so the operator's TV-minutes
  // metric reflects real airtime. Skipped while the tab is hidden, torn down
  // with the mode, fire-and-forget, magnitudes decided server-side.
  useEffect(() => {
    if (!tvPref && !focusPref) return;
    const tick = () => {
      if (document.hidden) return;
      pingUsage("tv_mode_seconds");
    };
    tick();
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, [tvPref, focusPref]);

  const toggleTv = () => {
    setTvPref((v) => {
      const next = !v;
      try {
        localStorage.setItem(TV_KEY, next ? "on" : "off");
        // Mutual exclusion: starting the TV broadcast retires table focus.
        if (next) localStorage.setItem(FOCUS_KEY, "off");
      } catch {
        /* ignore */
      }
      if (next) setFocusPref(false);
      return next;
    });
  };
  const toggleFocus = () => {
    setFocusPref((v) => {
      const next = !v;
      try {
        localStorage.setItem(FOCUS_KEY, next ? "on" : "off");
        // Mutual exclusion: starting table focus retires the TV broadcast.
        if (next) localStorage.setItem(TV_KEY, "off");
      } catch {
        /* ignore */
      }
      if (next) setTvPref(false);
      return next;
    });
  };
  const changeInterval = (sec: 10 | 20 | 30) => {
    setTvInterval(sec);
    try {
      localStorage.setItem(TV_INTERVAL_KEY, String(sec));
    } catch {
      /* ignore */
    }
  };
  const toggleFocusLive = () => {
    setFocusLivePref((v) => {
      const next = !v;
      try {
        localStorage.setItem(FOCUS_LIVE_KEY, next ? "on" : "off");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // ---- Result chime (round 33) --------------------------------------------
  const [chimeOn, setChimeOn] = useState(true);
  useEffect(() => {
    try {
      setChimeOn(localStorage.getItem(CHIME_KEY) !== "off");
    } catch {
      /* private mode — default on */
    }
  }, []);
  const toggleChime = () => {
    setChimeOn((v) => {
      const next = !v;
      try {
        localStorage.setItem(CHIME_KEY, next ? "on" : "off");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // Fresh locked results → soft arpeggio (muteable). Detection lives in a
  // hook so it keeps working while the carousel shows a different slide.
  const freshKeys = useFreshResultKeys(data?.published ?? false, data?.recent ?? EMPTY_RECENT);
  const prevFreshRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    const prev = prevFreshRef.current;
    prevFreshRef.current = freshKeys;
    if (prev === null) return; // first measurement after mount — never chime
    let landed = false;
    for (const k of freshKeys) {
      if (!prev.has(k)) {
        landed = true;
        break;
      }
    }
    if (landed && chimeOn) playResultChime();
  }, [freshKeys, chimeOn]);

  // ---- Carousel mechanics --------------------------------------------------
  // All timing lives in refs + one `elapsed` state so the rotation interval
  // never re-subscribes its ticker mid-slide.
  const [slideIdx, setSlideIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [controlsOn, setControlsOn] = useState(true);
  const [activity, setActivity] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const slideIdxRef = useRef(0);
  const pausedRef = useRef(false);
  const slideStartRef = useRef<number>(Date.now());
  const pausedElapsedRef = useRef(0);
  const elapsedRef = useRef(0);
  const slidesLenRef = useRef(1);
  const activityGateRef = useRef(0);

  // Available slides, in broadcast order. Standings/results need publication
  // (the carousel must never leak hidden scores); tables show whenever a
  // round exists — including the honest "no round seated yet" panel.
  const slides = useMemo<Array<{ key: TvSlideKey; label: string }>>(() => {
    if (!data) return [];
    const list: Array<{ key: TvSlideKey; label: string }> = [];
    if (data.published && (data.standings?.length ?? 0) > 0) {
      list.push({ key: "standings", label: t("venue.standings") });
    }
    if (data.published && data.recent.length > 0) {
      list.push({ key: "results", label: t("venue.results.title") });
    }
    if (data.hasCurrentRound || data.tables.length > 0) {
      list.push({ key: "tables", label: t("venue.tables") });
    }
    return list;
  }, [data, t]);
  useEffect(() => {
    slidesLenRef.current = Math.max(1, slides.length);
  }, [slides.length]);

  // A QR deep-link (/#/share/CODE?t=N) means "find my table NOW" — always
  // serve the classic layout where the highlighted card is guaranteed on
  // screen instead of rotating away from it.
  const tvOn = tvPref && !embed && highlightTable === null && slides.length > 0;
  const currentSlide = tvOn ? slides[slideIdx % slides.length] : null;

  // ---- Table focus (round 39) ----------------------------------------------
  // The second broadcast mode: ONE table's card fills the screen and the
  // rotation walks the tables at the same interval. Same gating as TV (no
  // embed, no QR deep-link — a scanned slip must land on the classic layout
  // with its card pinned). TV wins if both prefs somehow hydrate on.
  // Round 41: the rotation ALSO visits each BYE seat — sitting-out players
  // get their own announcement card so the big screen never silently skips
  // them (a roaming player checking "where am I?" sees the honest answer).
  const tables = data?.tables ?? EMPTY_TABLES;
  const currentByes = data?.currentByes ?? EMPTY_BYES;
  const focusOn = focusPref && !tvPref && !embed && highlightTable === null && tables.length > 0;
  // Live-only rotation (round 43): LOCKED tables leave the carousel so the
  // screen keeps announcing tables that still need results. BYE seats always
  // stay (they are announcements, not results). If EVERY table is already
  // locked, fall back to the FULL rotation — a venue screen must never go
  // blank — and say so with a small hint chip.
  const liveTables = focusLivePref ? tables.filter((tb) => tb.scoreState !== "LOCKED") : tables;
  const allTablesLocked = focusLivePref && tables.length > 0 && liveTables.length === 0;
  const focusRotTables = allTablesLocked ? tables : liveTables;
  const [focusIdx, setFocusIdx] = useState(0);
  const focusIdxRef = useRef(0);
  const tablesLenRef = useRef(1);
  const rotLen = focusRotTables.length + currentByes.length;
  useEffect(() => {
    tablesLenRef.current = Math.max(1, rotLen);
  }, [rotLen]);

  // Jump-dot strip refs (R70 UX sweep — see the OSD focus group below): with
  // 10+ tables, stepping one-by-one is the only way back to a table, so the
  // OSD gains a scrollable, snapping dot strip. This effect keeps the ACTIVE
  // dot centered as the rotation walks — declared here because every value
  // it needs lives above the loading early-return (hooks must be
  // unconditional); it's a no-op until the dots exist.
  const focusDotRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const focusIdxForDots = focusOn ? focusIdx % Math.max(rotLen, 1) : 0;
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    focusDotRefs.current[focusIdxForDots]?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      inline: "center",
      block: "nearest",
    });
  }, [focusIdxForDots]);

  const goToTable = useCallback((n: number) => {
    const len = Math.max(1, tablesLenRef.current);
    const next = ((n % len) + len) % len;
    focusIdxRef.current = next;
    setFocusIdx(next);
    slideStartRef.current = Date.now();
    pausedElapsedRef.current = 0;
    elapsedRef.current = 0;
    setElapsed(0);
  }, []);
  const advanceTable = useCallback(() => {
    goToTable(focusIdxRef.current + 1);
  }, [goToTable]);

  const goTo = useCallback((n: number) => {
    const len = Math.max(1, slidesLenRef.current);
    const next = ((n % len) + len) % len;
    slideIdxRef.current = next;
    setSlideIdx(next);
    slideStartRef.current = Date.now();
    pausedElapsedRef.current = 0;
    elapsedRef.current = 0;
    setElapsed(0);
  }, []);
  const togglePause = useCallback(() => {
    if (pausedRef.current) {
      pausedRef.current = false;
      slideStartRef.current = Date.now();
      setPaused(false);
    } else {
      pausedRef.current = true;
      pausedElapsedRef.current = elapsedRef.current; // freeze the bar where it is
      setPaused(true);
    }
  }, []);
  const advanceSlide = useCallback(() => {
    goTo(slideIdxRef.current + 1);
  }, [goTo]);
  const toggleFullscreen = useCallback(() => {
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen().catch(() => {});
    } catch {
      /* unsupported — the disabled state below keeps the button honest */
    }
  }, []);

  // Fullscreen support probe (R70 UX sweep): iOS Safari and sandboxed iframes
  // expose no usable Fullscreen API — the toggle now disables itself with a
  // spoken reason instead of silently doing nothing. `true` until mounted so
  // the first paint matches SSR, then the probe settles it.
  const [fsSupported, setFsSupported] = useState(true);
  useEffect(() => {
    setFsSupported(document.fullscreenEnabled === true);
  }, []);

  // Rotation ticker: drives the progress bar and auto-advances whichever
  // broadcast is on — TV slides or (round 39) the focused table card.
  useEffect(() => {
    if ((!tvOn && !focusOn) || paused) return;
    const len = tvOn ? slidesLenRef.current : tablesLenRef.current;
    if (len < 2) return; // a single panel/table never rotates
    const intervalMs = tvInterval * 1000;
    const id = window.setInterval(() => {
      const e = pausedElapsedRef.current + (Date.now() - slideStartRef.current);
      if (e >= intervalMs) {
        if (tvOn) advanceSlide();
        else advanceTable();
      } else {
        elapsedRef.current = e;
        setElapsed(e);
      }
    }, 400);
    return () => window.clearInterval(id);
  }, [tvOn, focusOn, paused, tvInterval, advanceSlide, advanceTable]);

  // Entering a broadcast mode starts a FRESH slide clock — slideStartRef is
  // initialized at component mount, so without this a screen that sat idle
  // before the mode was enabled would fast-forward straight past its first
  // slides.
  useEffect(() => {
    if (!tvOn && !focusOn) return;
    const id = window.setTimeout(() => {
      slideStartRef.current = Date.now();
      pausedElapsedRef.current = 0;
      elapsedRef.current = 0;
      setElapsed(0);
    }, 0);
    return () => window.clearTimeout(id);
  }, [tvOn]);

  // Fullscreen tracking (the toggle must reflect the browser's own exit paths).
  useEffect(() => {
    const onFs = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // Broadcast remote: ←/→ change slides (or tables in focus mode), Space
  // pauses — unless typing/focusing an interactive control (Space must keep
  // clicking the focused button).
  useEffect(() => {
    if (!tvOn && !focusOn) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        if (focusOn) goToTable(focusIdxRef.current + 1);
        else goTo(slideIdxRef.current + 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (focusOn) goToTable(focusIdxRef.current - 1);
        else goTo(slideIdxRef.current - 1);
      } else if (e.key === " ") {
        const el = e.target as HTMLElement | null;
        if (el && ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(el.tagName)) return;
        e.preventDefault();
        togglePause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tvOn, focusOn, goTo, goToTable, togglePause]);

  // Control strip auto-hide: any pointer/key activity shows it, 4.5s of calm
  // hides it (set through timeouts — deferred setState keeps the hook rule
  // happy and avoids a setState-in-effect loop).
  useEffect(() => {
    if (!tvOn && !focusOn) return;
    const show = window.setTimeout(() => setControlsOn(true), 0);
    const hide = window.setTimeout(() => setControlsOn(false), 4500);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
  }, [tvOn, focusOn, activity]);
  useEffect(() => {
    if (!tvOn && !focusOn) return;
    const bump = () => {
      const now = Date.now();
      if (now - activityGateRef.current < 400) return; // throttle pointermove spam
      activityGateRef.current = now;
      setActivity((v) => v + 1);
    };
    window.addEventListener("pointermove", bump);
    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    return () => {
      window.removeEventListener("pointermove", bump);
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
    };
  }, [tvOn]);

  if (isLoading) return <ShareSkeleton />;

  const errStatus = (error as { status?: number } | null)?.status;
  // Full error state when we have NOTHING to show, or when the event itself is
  // GONE (404 is a final answer — no data can make it honest again). A failed
  // background refetch keeps the last fetched data on screen (a venue big
  // screen should never go blank on a transient blip) — VenueHeader shows the
  // honest "Reconnecting" badge instead, and the 15s poll heals automatically.
  if (!data || errStatus === 404) {
    const notFound = errStatus === 404;
    return (
      <div className="mx-auto max-w-md py-16">
        <ErrorState
          title={notFound ? t("venue.notFoundTitle", { code }) : t("venue.connLost")}
          message={
            notFound
              ? t("venue.notFoundMsg")
              : error instanceof Error
                ? error.message
                : t("common.unknownError")
          }
          onRetry={() => refetch()}
          pending={isRefetching}
        />
        <div className="mt-4 flex justify-center">
          <Button variant="outline" className="min-h-11 gap-2" onClick={onExit}>
            <ChevronLeft className="size-4" aria-hidden />
            {t("venue.backToManager")}
          </Button>
        </div>
      </div>
    );
  }

  const progressPct = Math.min(100, (elapsed / (tvInterval * 1000)) * 100);

  const slideContent =
    currentSlide?.key === "standings" ? (
      <VenueStandings data={data} tv />
    ) : currentSlide?.key === "results" ? (
      <RecentResults data={data} dataUpdatedAt={dataUpdatedAt} freshKeys={freshKeys} roundParam={roundParam} tv />
    ) : currentSlide?.key === "tables" ? (
      <div className="space-y-6">
        <VenueTables data={data} tv highlightTable={highlightTable} onCallJudge={(table) => setCallTable(table)} />
        {data.bonusRounds.length > 0 && <VenueBonusRounds rounds={data.bonusRounds} />}
      </div>
    ) : null;

  // Table focus slide (round 39): the focused card plus the two bits of
  // round context a roaming player needs — who's sitting out and how far the
  // round's confirmations have come. Round 41: when the rotation index lands
  // past the real tables, the focused panel is a BYE seat's announcement card
  // instead — same screen presence, no call-judge button (nothing to call).
  const focusIdxSafe = focusOn ? focusIdx % Math.max(rotLen, 1) : 0;
  const focusTable =
    focusOn && focusIdxSafe < focusRotTables.length ? focusRotTables[focusIdxSafe] : null;
  const focusBye =
    focusOn && !focusTable ? (currentByes[focusIdxSafe - focusRotTables.length] ?? null) : null;
  const focusDone = tables.filter((tb) => tb.scoreState === "LOCKED").length;
  const focusContent = focusTable ? (
    <div className="space-y-6">
      <FocusTableCard table={focusTable} onCallJudge={(table) => setCallTable(table)} />
      {data.currentByes.length > 0 && (
        <p className="flex flex-wrap items-center justify-center gap-1.5 rounded-xl border border-dashed bg-muted/30 px-4 py-2.5 text-sm font-medium text-muted-foreground">
          <UserRoundX className="size-4 shrink-0" aria-hidden />
          <span>{t("venue.sittingOut")}</span>
          {data.currentByes.map((b) => (
            <span
              key={b.player}
              className="inline-flex items-center rounded-full bg-muted/70 px-2.5 py-0.5 font-semibold text-foreground"
              title={t(b.points === 1 ? "venue.byePtsOne" : "venue.byePtsTitle", { points: b.points })}
            >
              {b.player} · +{b.points}
            </span>
          ))}
        </p>
      )}
      <div className="mx-auto max-w-xl">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span
            className={cn(
              "inline-flex items-center gap-1 font-semibold",
              focusDone === tables.length ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"
            )}
          >
            {focusDone === tables.length && <CheckCircle2 className="size-4 shrink-0" aria-hidden />}
            {focusDone === tables.length
              ? t("venue.tablesAllConfirmed")
              : t("venue.tablesProgress", { done: focusDone, total: tables.length })}
          </span>
          <span className="tabular-nums text-muted-foreground" aria-hidden>
            {focusDone}/{tables.length}
          </span>
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={tables.length}
          aria-valuenow={focusDone}
          aria-label={t("venue.tablesProgressAria", { done: focusDone, total: tables.length })}
          className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn(
              "h-full w-full origin-left rounded-full transition-transform duration-700 ease-out",
              focusDone === tables.length ? "bg-emerald-500" : "bg-primary"
            )}
            style={{ transform: `scaleX(${tables.length > 0 ? focusDone / tables.length : 0})` }}
          />
        </div>
      </div>
    </div>
  ) : focusBye ? (
    // BYE seat's own announcement card (round 41) + the same confirmation
    // progress — the seat story without a call-judge button (nothing to call).
    <div className="space-y-6">
      <FocusByeCard bye={focusBye} />
      <div className="mx-auto max-w-xl">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span
            className={cn(
              "inline-flex items-center gap-1 font-semibold",
              focusDone === tables.length ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"
            )}
          >
            {focusDone === tables.length && <CheckCircle2 className="size-4 shrink-0" aria-hidden />}
            {focusDone === tables.length
              ? t("venue.tablesAllConfirmed")
              : t("venue.tablesProgress", { done: focusDone, total: tables.length })}
          </span>
          <span className="tabular-nums text-muted-foreground" aria-hidden>
            {focusDone}/{tables.length}
          </span>
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={tables.length}
          aria-valuenow={focusDone}
          aria-label={t("venue.tablesProgressAria", { done: focusDone, total: tables.length })}
          className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn(
              "h-full w-full origin-left rounded-full transition-transform duration-700 ease-out",
              focusDone === tables.length ? "bg-emerald-500" : "bg-primary"
            )}
            style={{ transform: `scaleX(${tables.length > 0 ? focusDone / tables.length : 0})` }}
          />
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div className={embed ? "space-y-5" : "space-y-8"}>
      <VenueHeader
        data={data}
        onExit={onExit}
        connError={isRefetchError || !online}
        tvOn={tvOn}
        onToggleTv={toggleTv}
        focusOn={focusOn}
        onToggleFocus={toggleFocus}
        chimeOn={chimeOn}
        onToggleChime={toggleChime}
        embed={embed}
      />

      {data.event.status === "FINISHED" && (
        <div className="flex items-center justify-center gap-2 rounded-xl border bg-secondary/60 px-4 py-3 text-sm font-medium text-secondary-foreground">
          <CheckCircle2 className="size-4 text-primary" aria-hidden />
          {t("venue.finished")}
        </div>
      )}

      {data.checkIn && <SelfCheckInCard data={data} />}

      {(tvOn && currentSlide) || focusOn ? (
        <section aria-label={tvOn ? t("venue.tvMode") : t("venue.focusMode")}>
          {/* Rotation progress — fixed to the viewport top edge like a TV OSD.
              Amber while paused (visible even when the controls hid away). */}
          <div className="fixed inset-x-0 top-0 z-50" aria-hidden>
            <div
              className={cn(
                "h-1 w-full origin-left transition-transform duration-300 ease-linear",
                paused ? "bg-amber-500" : "bg-primary"
              )}
              style={{ transform: `scaleX(${progressPct / 100})` }}
            />
          </div>

          {/* Free-tier attribution (monetization phase 1, R101): the brand
              stays on the big screen for the whole broadcast — that
              visibility is the free plan's price. Quiet pill, top-right
              under the progress bar, clear of the bottom OSD strip at every
              viewport width; survives fullscreen (the request targets
              documentElement, so fixed children keep rendering). */}
          <a
            href="https://www.tabletopprime.com"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="venue-powered-by"
            aria-label={t("venue.tvPoweredByAria")}
            className="fixed top-[max(0.75rem,env(safe-area-inset-top))] right-[max(0.75rem,env(safe-area-inset-right))] z-40 flex items-center gap-1.5 rounded-full border bg-card/70 px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-sm backdrop-blur transition-colors hover:bg-card hover:text-foreground"
          >
            <Tv className="size-3.5 text-primary" aria-hidden />
            TableTop Prime
          </a>

          {/* All tables finished (live-only rotation): never a blank screen —
              the rotation falls back to the full table list, announced here. */}
          {focusOn && allTablesLocked && (
            <p
              className="mx-auto -mt-2 mb-4 flex w-fit items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              role="status"
            >
              <Lock className="size-3.5 shrink-0" aria-hidden />
              {t("venue.focusAllDone")}
            </p>
          )}

          {/* Slide swap — re-keyed per slide/focus; the CSS entrance replays
              on the remount (the old AnimatePresence exit fade becomes an
              instant unmount, per the entry/exit guide's fallback stance). */}
          <div
            key={
              tvOn && currentSlide
                ? currentSlide.key
                : focusTable
                  ? `focus-t${focusTable.tableNumber}`
                  : `focus-bye-${focusBye?.player ?? "none"}`
            }
            data-slide={tvOn && currentSlide ? currentSlide.key : "focus"}
            className="motion-enter"
            style={{ "--motion-dur": "0.32s", "--motion-dy": "14px" } as React.CSSProperties}
          >
            {tvOn && currentSlide ? slideContent : focusContent}
          </div>

          {/* Floating control strip — auto-hides after 4.5s of calm so the
              broadcast stays chrome-free, wakes on any pointer/key activity.
              R108 form-factor guide — edge-anchored fixed UI pads by the
              safe-area insets (viewport-fit=cover since R108): identical 1rem
              offset in normal browsers, clears notches/home indicators in
              standalone and edge-to-edge contexts. */}
          <div
            className={cn(
              "fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-50 -translate-x-1/2 transition-opacity duration-500",
              controlsOn ? "opacity-100" : "pointer-events-none opacity-0"
            )}
          >
            <div className="flex w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-2xl border bg-card/95 p-1.5 shadow-lg backdrop-blur sm:w-auto sm:flex-row sm:items-center sm:rounded-full">
              {/* Row A — transport + navigation. On phones the OSD becomes a
                  two-row cluster (round 44): every control stays reachable
                  without the old horizontal swipe; rows wrap, never overflow. */}
              <div className="flex min-w-0 flex-wrap items-center justify-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                className="size-11 shrink-0 rounded-full"
                onClick={togglePause}
                aria-label={paused ? t("venue.tvPlay") : t("venue.tvPause")}
                title={paused ? t("venue.tvPlay") : t("venue.tvPause")}
              >
                {paused ? <Play className="size-5" aria-hidden /> : <Pause className="size-5" aria-hidden />}
              </Button>

              {paused && (
                <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-300">
                  {t("venue.tvPausedChip")}
                </span>
              )}

              {tvOn && currentSlide ? (
                <div role="group" className="flex min-w-0 items-center gap-0.5 overflow-x-auto scroll-slim">
                  {slides.map((s, i) => {
                    const active = i === slideIdx % slides.length;
                    return (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => goTo(i)}
                        aria-label={t("venue.tvDotAria", { n: i + 1, total: slides.length, label: s.label })}
                        aria-current={active || undefined}
                        className={cn(
                          "flex h-11 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm font-medium transition-colors sm:px-3",
                          active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                        )}
                      >
                        <span
                          className={cn("size-2 shrink-0 rounded-full", active ? "bg-primary" : "bg-muted-foreground/50")}
                          aria-hidden
                        />
                        <span className="hidden shrink-0 md:inline">{s.label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div role="group" aria-label={t("venue.focusNavAria")} className="flex min-w-0 shrink-0 items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0 rounded-full"
                    onClick={() => goToTable(focusIdxRef.current - 1)}
                    aria-label={t("venue.focusPrevAria")}
                    title={t("venue.focusPrevAria")}
                  >
                    <ChevronLeft className="size-5" aria-hidden />
                  </Button>
                  {/* Jump dots (R70 UX sweep): one per table in the rotation
                      (round dots) plus one per BYE seat (square dots). Scrolls
                      internally with snap; the active dot follows the rotate. */}
                  {rotLen > 1 && (
                    <div
                      role="group"
                      aria-label={t("venue.focusDotsAria")}
                      className="flex min-w-0 max-w-[36vw] items-center overflow-x-auto scroll-slim snap-x sm:max-w-56"
                    >
                      {Array.from({ length: rotLen }, (_, i) => {
                        const isTable = i < focusRotTables.length;
                        const label = isTable
                          ? t("venue.focusDotAria", { n: focusRotTables[i]?.tableNumber ?? i + 1 })
                          : t("venue.focusDotByeAria", { name: currentByes[i - focusRotTables.length]?.player ?? "" });
                        const active = i === focusIdxSafe;
                        return (
                          <button
                            key={i}
                            ref={(el) => {
                              focusDotRefs.current[i] = el;
                            }}
                            type="button"
                            onClick={() => goToTable(i)}
                            aria-label={label}
                            aria-current={active || undefined}
                            className="flex h-11 w-5 shrink-0 snap-center items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span
                              aria-hidden
                              className={cn(
                                "transition-[scale,background-color]",
                                isTable ? "size-2 rounded-full" : "size-2 rounded-[3px]",
                                active
                                  ? "scale-125 bg-primary"
                                  : "bg-muted-foreground/40 hover:bg-muted-foreground/70"
                              )}
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <span
                    className="min-w-14 text-center font-mono text-sm tabular-nums text-muted-foreground"
                    aria-hidden
                  >
                    {focusIdxSafe + 1} / {Math.max(rotLen, 1)}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0 rounded-full"
                    onClick={() => goToTable(focusIdxRef.current + 1)}
                    aria-label={t("venue.focusNextAria")}
                    title={t("venue.focusNextAria")}
                  >
                    <ChevronRight className="size-5" aria-hidden />
                  </Button>
                </div>
              )}

              {/* Live-only rotation toggle (focus mode only, round 43): the
                  carousel skips tables whose results are already locked. */}
              {focusOn && (
                <button
                  type="button"
                  onClick={toggleFocusLive}
                  aria-pressed={focusLivePref}
                  aria-label={t("venue.focusLiveOnlyAria")}
                  title={t("venue.focusLiveOnlyAria")}
                  className={cn(
                    "flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
                    focusLivePref
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  <Radio className="size-4 shrink-0" aria-hidden />
                  <span className="hidden md:inline">{t("venue.focusLiveOnly")}</span>
                  <span className="md:hidden">{t("venue.focusLiveOnlyShort")}</span>
                </button>
              )}
              </div>

              {/* Row B — broadcast settings: rotation interval, fullscreen, exit. */}
              <div className="flex flex-wrap items-center justify-center gap-0.5 sm:border-l sm:ps-1.5">
              <div role="group" aria-label={t("venue.tvIntervalAria")} className="flex shrink-0 items-center gap-0.5">
                {([10, 20, 30] as const).map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => changeInterval(sec)}
                    aria-pressed={tvInterval === sec}
                    aria-label={`${t("venue.tvIntervalAria")}: ${sec}`}
                    title={`${sec}s`}
                    className={cn(
                      "flex h-11 min-w-11 items-center justify-center rounded-full px-1 font-mono text-xs tabular-nums transition-colors",
                      tvInterval === sec
                        ? "bg-secondary font-semibold text-secondary-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    {sec}s
                  </button>
                ))}
              </div>

              <Button
                variant="ghost"
                size="icon"
                className="size-11 shrink-0 rounded-full"
                onClick={toggleFullscreen}
                disabled={!fsSupported}
                aria-label={
                  !fsSupported
                    ? t("venue.tvFullscreenUnsupported")
                    : isFullscreen
                      ? t("venue.tvExitFullscreen")
                      : t("venue.tvFullscreen")
                }
                title={
                  !fsSupported
                    ? t("venue.tvFullscreenUnsupported")
                    : isFullscreen
                      ? t("venue.tvExitFullscreen")
                      : t("venue.tvFullscreen")
                }
              >
                {isFullscreen ? <Minimize className="size-5" aria-hidden /> : <Maximize className="size-5" aria-hidden />}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-11 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                onClick={tvOn ? toggleTv : toggleFocus}
                aria-label={tvOn ? t("venue.tvExit") : t("venue.focusExit")}
                title={tvOn ? t("venue.tvExit") : t("venue.focusExit")}
              >
                <X className="size-5" aria-hidden />
              </Button>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <>
          <RecentResults data={data} dataUpdatedAt={dataUpdatedAt} freshKeys={freshKeys} roundParam={roundParam} />

          <div className="grid gap-6 lg:grid-cols-2">
            <VenueStandings data={data} embed={embed} />
            <VenueTables data={data} highlightTable={highlightTable} onCallJudge={(table) => setCallTable(table)} />
          </div>

          {data.bonusRounds.length > 0 && <VenueBonusRounds rounds={data.bonusRounds} />}
        </>
      )}

      <JudgeCallDialog
        code={code}
        tables={data.tables}
        tableNumber={callTable}
        open={callTable !== null}
        onOpenChange={(open) => !open && setCallTable(null)}
      />

      {/* Monetization phase 1 (R101): the standing attribution line is now
          a real link — the venue screen (phones + club laptops) is the
          free product's storefront. Embed mode gets it too: honest
          attribution for the iframe on a club site. */}
      <p className="pb-2 text-center text-xs text-muted-foreground" data-ttprime="powered-by">
        {t("venue.poweredByPrefix")}{" "}
        <a
          href="https://www.tabletopprime.com"
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium underline decoration-muted-foreground/40 underline-offset-2 transition-colors hover:text-foreground"
        >
          TableTop Prime
        </a>{" "}
        · {t("venue.poweredByCode", { code: data.event.eventCode })}
      </p>
    </div>
  );
}

/* ---------------- Header ---------------- */

function VenueHeader({
  data,
  onExit,
  connError,
  tvOn,
  onToggleTv,
  focusOn,
  onToggleFocus,
  chimeOn,
  onToggleChime,
  embed = false,
}: {
  data: ShareViewResponse;
  onExit: () => void;
  connError: boolean;
  tvOn: boolean;
  onToggleTv: () => void;
  /** Table focus broadcast actually running (round 39) — pressed state of
   *  the header toggle. Off when no round is seated, even if the pref is on. */
  focusOn: boolean;
  onToggleFocus: () => void;
  chimeOn: boolean;
  onToggleChime: () => void;
  /** Embed mode: the action cluster (chime/TV/focus/manager) disappears — a
   *  widget on someone else's site must not drive the venue. */
  embed?: boolean;
}) {
  const { t, lang } = useI18n();
  // Localized description (R69): Spanish viewers get the Spanish variant when
  // the organizer filled it; everyone else sees the default. Empty = nothing.
  const venueDescription =
    lang === "es" && data.event.descriptionEs?.trim()
      ? data.event.descriptionEs.trim()
      : data.event.description?.trim() || null;
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    // Deferred first tick: paints instantly without sync setState in the effect body.
    const immediate = setTimeout(() => setNow(new Date()), 0);
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => {
      clearTimeout(immediate);
      clearInterval(t);
    };
  }, []);

  return (
    <header className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className={cn(
            "flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium",
            connError
              ? "border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
              : "border bg-secondary text-secondary-foreground"
          )}
          title={connError ? t("venue.reconnecting") : undefined}
        >
          <MonitorSpeaker
            className={cn("size-3.5", connError ? "text-amber-600 dark:text-amber-400" : "text-primary")}
            aria-hidden
          />
          {t("venue.screen")}
          {connError ? (
            <>
              <WifiOff className="ms-1 size-3 animate-pulse" aria-hidden />
              <span className="sr-only">{t("venue.reconnecting")}</span>
            </>
          ) : (
            <>
              <span className="relative ms-1 flex size-2" aria-hidden>
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-emerald-600" />
              </span>
              <span className="sr-only">{t("venue.liveAria")}</span>
            </>
          )}
        </div>
        {/* Wrapping cluster (round 44): on phones the manager button wraps to
            its own right-aligned line instead of pushing the header 30px past
            the viewport (the old single-line cluster overflowed 375px). */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {now && (
            <span
              className="flex items-center gap-1.5 font-mono text-sm tabular-nums text-muted-foreground"
              aria-label={t("venue.clockAria", { time: now.toLocaleTimeString() })}
            >
              <Clock className="size-4" aria-hidden />
              {now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
          <LanguageSwitcher />
          {/* Embed mode keeps only the clock + language switcher: a widget on
              someone else's site shouldn't drive the venue (TV/print/manager
              all stay out); the chime would autoplay sound on third-party
              pages, which browsers — and visitors — hate. */}
          {!embed && (
            <>
              <VenueShareButton eventCode={data.event.eventCode} eventName={data.event.name} description={venueDescription} />
              <Button
                variant="ghost"
                size="icon"
                className="size-11"
                onClick={onToggleChime}
                aria-pressed={chimeOn}
                aria-label={chimeOn ? t("venue.chimeOn") : t("venue.chimeOff")}
                title={chimeOn ? t("venue.chimeOn") : t("venue.chimeOff")}
              >
                {chimeOn ? <Volume2 className="size-4" aria-hidden /> : <VolumeX className="size-4" aria-hidden />}
              </Button>
              <Button
                variant={focusOn ? "default" : "outline"}
                size="sm"
                className="min-h-11 gap-1.5 px-3"
                onClick={onToggleFocus}
                aria-pressed={focusOn}
                title={t("venue.focusModeTitle")}
              >
                <Focus className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t("venue.focusMode")}</span>
              </Button>
              <Button
                variant={tvOn ? "default" : "outline"}
                size="sm"
                className="min-h-11 gap-1.5 px-3"
                onClick={onToggleTv}
                aria-pressed={tvOn}
                title={t("venue.tvModeTitle")}
              >
                <Tv className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t("venue.tvMode")}</span>
              </Button>
              <Button variant="ghost" className="min-h-11 gap-1.5 px-3" onClick={onExit}>
                <ChevronLeft className="size-4" aria-hidden />
                {t("venue.manager")}
              </Button>
            </>
          )}
        </div>
      </div>

      <div>
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">{data.event.name}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground sm:text-base">
          {data.event.gameName}
          {data.event.currentRound > 0 ? (
            <>
              {" · "}
              {t("common.roundOf", { current: data.event.currentRound, total: data.event.totalRounds })}
            </>
          ) : (
            ` · ${t("venue.startingSoon")}`
          )}
          {" · "}
          {data.openJudgeCalls > 0 ? (
            <span className="font-semibold text-amber-700 dark:text-amber-400">
              {data.openJudgeCalls === 1
                ? t("venue.judgeCallsOpenOne")
                : t("venue.judgeCallsOpenMany", { count: data.openJudgeCalls })}
            </span>
          ) : (
            t("venue.allCalm")
          )}
        </p>
        {/* Event description (R69), localized with fallback — the room reads
            what the night is about without opening the manager. */}
        {venueDescription && (
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {venueDescription}
          </p>
        )}
      </div>

      {/* Round countdown — the organizer's clock, mirrored big for the room.
          Amber inside the last five minutes, red "time's up" once expired. */}
      {data.event.roundTimer && (
        <div>
          <RoundTimerChip
            startedAt={data.event.roundTimer.startedAt}
            durationMin={data.event.roundTimer.durationMin}
            now={now}
            round={data.event.currentRound}
          />
        </div>
      )}
    </header>
  );
}

/* ---------------- Standings ---------------- */

function VenueStandings({ data, tv = false, embed = false }: { data: ShareViewResponse; tv?: boolean; embed?: boolean }) {
  const { t, ordinal } = useI18n();
  // R71 groups/pools: the venue promises each pool its OWN podium (1st, 2nd,
  // 3rd within the label) — a mixed board would blur that promise, so when
  // the roster carries labels the screen shows one pool at a time, switched
  // by the tab pills (no "All" on the public screen). Ungrouped events keep
  // the classic single board, byte-for-byte.
  const groupKeys = data.groups ?? [];
  const grouped = groupKeys.length > 0;
  const [groupSel, setGroupSel] = useState<string | null>(null);
  const activeGroup = grouped ? (groupSel && groupKeys.includes(groupSel) ? groupSel : groupKeys[0]) : null;
  const standings = useMemo(() => {
    const base = data.standings ?? [];
    if (!grouped || !activeGroup) return base;
    return data.groupStandings?.[activeGroup] ?? [];
  }, [data, grouped, activeGroup]);
  // R78 — rank-movement chips, the organizer table's ▲/▼. Per-pool when a
  // pool board is showing (a chip must describe the ranks on THIS table,
  // never the mixed board); global movement for ungrouped events. Server-
  // computed over the same honest input set as the rows above.
  const movement: MovementPayload | null = grouped
    ? activeGroup
      ? (data.groupMovement?.[activeGroup] ?? null)
      : null
    : data.movement;
  const podium = standings.slice(0, 3).filter((s) => s.roundsPlayed > 0);
  // Venue print sheet (round 12): the public screen can print the live ranking.
  const [printOpen, setPrintOpen] = useState(false);
  // R75 — tap a player's name on the standings → their public statistics.
  // TV mode stays read-only (a carousel nobody can click); every interactive
  // surface gets the journey.
  const [journeyPlayer, setJourneyPlayer] = useState<{ id: string; name: string; rank: number } | null>(null);
  // "Why is rank N shared?" — same tie-explainer as the workspace, read-only
  // variant (players at the venue ask this constantly on the big screen).
  const [tieRank, setTieRank] = useState<number | null>(null);
  // UX audit R90: a player on a phone scans a 40–64-row board to find their
  // own rank — give them a find box. Interactive mode only (TV stays a
  // read-only carousel; embed stays chrome-free).
  const [nameQuery, setNameQuery] = useState("");
  const standingsVisible = useMemo(() => {
    const q = normName(nameQuery.trim());
    if (!q) return standings;
    return standings.filter((r) => normName(r.name).includes(q));
  }, [standings, nameQuery]);
  const showNameSearch = !tv && !embed && standings.length > 8;
  // Small arrays — a plain filter beats memoization here (React Compiler
  // flags prop-derived deps as mutable anyway).
  const tieGroup = tieRank === null ? [] : standings.filter((s) => s.rank === tieRank);

  // Column customization (round 34): device-level, hydrated from localStorage
  // after mount (deferred tick — same pattern as the TV/chime prefs, never a
  // sync setState in the effect body). Components gate the game/placement
  // toggles: a rules-off component gets an honest note, not a zero column.
  const [cols, setCols] = useState<VenueCols>(DEFAULT_VENUE_COLS);
  const [colsReady, setColsReady] = useState(false);
  useEffect(() => {
    const tick = setTimeout(() => {
      setCols(sanitizeVenueCols(localStorage.getItem(COLS_KEY)));
      setColsReady(true);
    }, 0);
    return () => clearTimeout(tick);
  }, []);
  function updateCols(next: VenueCols) {
    setCols(next);
    try {
      localStorage.setItem(COLS_KEY, JSON.stringify(next));
    } catch {
      /* private mode — the choice still applies for this session */
    }
  }
  const rulesComponents = data.scoringRules?.components;
  const gameAvailable = rulesComponents?.game === true;
  const tableAvailable = rulesComponents?.position === true;
  // Effective visibility: an opt-in column whose component no longer counts
  // (rules edited after the choice was made) collapses instead of lying.
  const showWins = colsReady && cols.wins;
  const showGame = colsReady && cols.game && gameAvailable;
  const showTable = colsReady && cols.table && tableAvailable;
  const showExtra = (col: ExtraVenueCol) => colsReady && cols[col];

  return (
    // min-w-0: this Card is a grid item (lg:grid-cols-2 layout + the TV
    // slides); without it, min-width:auto lets the standings table's
    // min-content width (8+ columns with the round-55 opt-ins) stretch the
    // card past the viewport instead of scrolling inside the table box.
    <Card className="h-fit min-w-0">
      <CardContent className="min-w-0 space-y-5 p-4 sm:p-6">
        <div className="flex items-center justify-between gap-2">
          <h2 className={cn("flex items-center gap-2 font-semibold", tv ? "text-2xl" : "text-lg")}>
            <Trophy className={cn("text-primary", tv ? "size-6" : "size-5")} aria-hidden />
            {t("venue.standings")}
          </h2>
          <div className="flex items-center gap-2">
            {!tv && !embed && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11 gap-1.5 px-3"
                    aria-label={t("venue.columns")}
                    title={t("venue.columns")}
                  >
                    <Columns3 className="size-4" aria-hidden />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="max-h-[70vh] w-72 space-y-3 overflow-y-auto scroll-slim">
                  <div>
                    <p className="text-sm font-semibold">{t("venue.columnsTitle")}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{t("venue.columnsDesc")}</p>
                  </div>
                  <div className="space-y-2">
                    <label className="flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 text-sm">
                      <span>{t("venue.colWins")}</span>
                      <Checkbox
                        checked={cols.wins}
                        onCheckedChange={(v) => updateCols({ ...cols, wins: v === true })}
                        aria-label={t("venue.colWins")}
                      />
                    </label>
                    {gameAvailable ? (
                      <label className="flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 text-sm">
                        <span>{t("venue.colGamePts")}</span>
                        <Checkbox
                          checked={cols.game}
                          onCheckedChange={(v) => updateCols({ ...cols, game: v === true })}
                          aria-label={t("venue.colGamePts")}
                        />
                      </label>
                    ) : (
                      <p className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
                        <EyeOff className="size-3.5 shrink-0" aria-hidden />
                        {t("venue.colGameUnavailable")}
                      </p>
                    )}
                    {tableAvailable ? (
                      <label className="flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 text-sm">
                        <span>{t("venue.colTablePts")}</span>
                        <Checkbox
                          checked={cols.table}
                          onCheckedChange={(v) => updateCols({ ...cols, table: v === true })}
                          aria-label={t("venue.colTablePts")}
                        />
                      </label>
                    ) : (
                      <p className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
                        <EyeOff className="size-3.5 shrink-0" aria-hidden />
                        {t("venue.colTableUnavailable")}
                      </p>
                    )}
                    {/* Round-55 tiebreaker columns — always computed by the
                        engine, so no gating; off by default. */}
                    {EXTRA_VENUE_COLS.map((col) => (
                      <label
                        key={col}
                        className="flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 text-sm"
                      >
                        <span>{t(VENUE_EXTRA_LABEL[col])}</span>
                        <Checkbox
                          checked={cols[col]}
                          onCheckedChange={(v) => updateCols({ ...cols, [col]: v === true } as VenueCols)}
                          aria-label={t(VENUE_EXTRA_LABEL[col])}
                        />
                      </label>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            )}
            {data.published && standings.length > 0 && !embed && (
              <Button
                variant="outline"
                size="sm"
                className="min-h-11 gap-1.5 px-3"
                onClick={() => setPrintOpen(true)}
                aria-label={t("printStandings.title")}
              >
                <Printer className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t("standings.printBtn")}</span>
              </Button>
            )}
            {!data.published && (
              <span className="inline-flex items-center gap-1.5 rounded-full border bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                <EyeOff className="size-3.5" aria-hidden />
                {t("venue.hiddenByOrganizer")}
              </span>
            )}
          </div>
        </div>

        {/* R71: pool switcher — the room reads one podium at a time, each
            ranked within its own label by the same honest engine. R72: the
            head-count rides the tab so the room can sanity-check its pool. */}
        {data.published && grouped && (
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t("groups.tabsAria")}>
            {groupKeys.map((key) => (
              <Button
                key={key || "open"}
                variant={activeGroup === key ? "default" : "outline"}
                size="sm"
                className="min-h-9 rounded-full px-3.5"
                onClick={() => setGroupSel(key)}
                aria-pressed={activeGroup === key}
              >
                {key || t("groups.ungrouped")}
                <span className="ms-1 text-[11px] font-normal tabular-nums opacity-70">
                  {data.groupStandings?.[key]?.length ?? 0}
                </span>
              </Button>
            ))}
          </div>
        )}

        {/* Non-default formula: the venue audience sees the Points column
            sum something else than the classic trio — say so right here.
            Hidden when the event scores position + game + bonus (no noise). */}
        {(() => {
          const c = data.scoringRules.components;
          if (!c || (c.position && c.game && c.bonus)) return null;
          const parts = (
            [
              [c.position, t("rules.partPosition")],
              [c.game, t("rules.partGame")],
              [c.bonus, t("rules.partBonus")],
            ] as Array<[boolean, string]>
          )
            .filter(([on]) => on)
            .map(([, label]) => label)
            .join(" + ");
          return (
            <p className="flex items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50/70 px-3 py-2 text-xs font-medium text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
              <Sigma className="size-3.5 shrink-0" aria-hidden />
              {t("rules.formula", { parts })}
            </p>
          );
        })()}

        {!data.published ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center">
            <Lock className="size-8 text-muted-foreground" aria-hidden />
            <p className="font-medium">{t("venue.notPublished")}</p>
            <p className="max-w-xs text-sm text-muted-foreground">{t("venue.notPublishedHint")}</p>
          </div>
        ) : standings.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center">
            <ScrollText className="size-8 text-muted-foreground" aria-hidden />
            <p className="font-medium">{t("venue.noResults")}</p>
            <p className="max-w-xs text-sm text-muted-foreground">{t("venue.noResultsHint")}</p>
          </div>
        ) : (
          <>
            {podium.length > 0 && (
              <div className="grid grid-cols-3 items-end gap-2" aria-label={t("standings.podiumAria")}>
                {[
                  ...podium.filter((r) => r.rank === 2),
                  ...podium.filter((r) => r.rank === 1),
                  ...podium.filter((r) => r.rank === 3),
                ].map((row, i) => {
                  const place = row.rank;
                  return (
                    <div
                      key={row.playerId}
                      className={cn(
                        "motion-enter flex flex-col items-center gap-1 rounded-xl border bg-gradient-to-b text-center",
                        tv ? "p-4" : "p-3",
                        place === 1
                          ? "from-amber-100 to-card border-amber-300 dark:from-amber-950/40 dark:to-card dark:border-amber-800"
                          : place === 2
                            ? "from-zinc-100 to-card dark:from-zinc-900 dark:to-card"
                            : "from-orange-50 to-card dark:from-orange-950/30 dark:to-card"
                      )}
                      style={{
                        "--motion-dur": "0.3s",
                        "--motion-dy": "10px",
                        animationDelay: `${i * 80}ms`,
                      } as React.CSSProperties}
                    >
                      <span className={tv ? "text-3xl" : "text-2xl"} aria-hidden>{MEDALS[place - 1]}</span>
                      <span className="sr-only">{t("standings.place", { n: place })}</span>
                      <PlayerAvatar name={row.name} />
                      <p className={cn("mt-1 w-full truncate font-semibold", tv ? "text-base" : "text-sm")}>{row.name}</p>
                      {row.tied && (
                        <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                          {t("standings.sharedPlace", { place: ordinal(place) })}
                        </p>
                      )}
                      <p className={cn("tabular-nums", tv ? "text-sm" : "text-xs", "text-muted-foreground")}>{row.points} pts</p>
                    </div>
                  );
                })}
              </div>
            )}

            {showNameSearch && (
              <div className="space-y-1.5">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    type="search"
                    value={nameQuery}
                    onChange={(e) => setNameQuery(e.target.value)}
                    placeholder={t("venue.searchPh")}
                    aria-label={t("venue.searchPh")}
                    className="h-11 ps-8"
                  />
                </div>
                {nameQuery.trim() !== "" && standingsVisible.length === 0 && (
                  <p className="rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-center text-xs font-medium text-muted-foreground" role="status">
                    {t("venue.noNameMatch", { q: nameQuery.trim() })}
                  </p>
                )}
              </div>
            )}

            {/* R107: focusable named region — the venue standings scroll on every device. */}
            <ScrollRegion
              className={cn("overflow-auto scroll-slim rounded-lg border", tv ? "max-h-[68vh]" : "max-h-80", showNameSearch && standingsVisible.length === 0 && "hidden")}
              label={t("venue.standingsAria")}
            >
              <table className={cn("w-full", tv ? "text-base" : "text-sm")}>
                <thead className="sticky top-0 bg-card">
                  <tr className={cn("border-b text-start text-muted-foreground", tv ? "text-sm" : "text-xs")}>
                    <th scope="col" className="py-2.5 ps-3 font-medium">#</th>
                    <th scope="col" className="py-2.5 font-medium">{t("standings.colPlayer")}</th>
                    {showWins && <th scope="col" className="py-2.5 text-center font-medium">{t("standings.colWins")}</th>}
                    {showGame && <th scope="col" className="py-2.5 text-center font-medium">{t("standings.colGamePts")}</th>}
                    {showTable && <th scope="col" className="py-2.5 text-center font-medium">{t("standings.tieColTablePoints")}</th>}
                    {EXTRA_VENUE_COLS.map(
                      (col) =>
                        showExtra(col) && (
                          <th key={col} scope="col" className="py-2.5 text-center font-medium">
                            {t(VENUE_EXTRA_LABEL[col])}
                          </th>
                        )
                    )}
                    <th scope="col" className="py-2.5 pe-3 text-end font-medium">{t("standings.colPoints")}</th>
                  </tr>
                </thead>
                <tbody>
                  {standingsVisible.map((row) => (
                    <tr key={row.playerId} className={cn("border-b last:border-0 hover:bg-muted/40", tv && "text-base")}>
                      <td className={cn("ps-3 tabular-nums text-muted-foreground", tv ? "py-3.5" : "py-2.5")}>
                        <div className="flex flex-col items-start">
                          <span className="flex items-center gap-1">
                            {row.rank <= 3 && row.roundsPlayed > 0 ? (
                              <span aria-hidden>{MEDALS[row.rank - 1]}</span>
                            ) : row.tied ? `T-${row.rank}` : row.rank}
                            <span className="sr-only">
                              {row.tied ? t("standings.tiedRankAria", { rank: row.rank }) : t("standings.rankAria", { rank: row.rank })}
                            </span>
                            {row.tied && row.roundsPlayed > 0 && (
                              <button
                                type="button"
                                onClick={() => setTieRank(row.rank)}
                                className="-m-1 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                aria-label={t("standings.whyAria", { rank: row.rank })}
                                title={t("standings.whyTitle", { rank: row.rank, count: standings.filter((s) => s.rank === row.rank).length })}
                              >
                                <CircleHelp className="size-4" aria-hidden />
                              </button>
                            )}
                          </span>
                          {/* R78 — the organizer's movement chip, same shared
                              component so the two surfaces can never drift. */}
                          {(() => {
                            if (!movement) return null;
                            const m = movement.map[row.playerId];
                            return m ? (
                              <MovementBadge
                                m={m}
                                snapshotRound={movement.snapshotRound}
                                latestRound={movement.latestRound}
                                name={row.name}
                                tv={tv}
                              />
                            ) : null;
                          })()}
                        </div>
                      </td>
                      <td className={cn(tv ? "py-3.5" : "py-2.5")}>
                        {tv ? (
                          <span className="flex items-center gap-2">
                            <PlayerAvatar name={row.name} />
                            <span className="truncate font-medium">{row.name}</span>
                          </span>
                        ) : (
                          /* R75 — the name is the door to the player's public
                             stats. Full-cell button keeps the 44px touch
                             target; the podium it opens always agrees with
                             these very rows (same standings feed). */
                          <button
                            type="button"
                            onClick={() => setJourneyPlayer({ id: row.playerId, name: row.name, rank: row.rank })}
                            aria-label={t("history.viewAria", { name: row.name })}
                            className="group -my-1.5 flex min-h-11 w-full items-center gap-2 rounded-md px-1.5 text-start transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          >
                            <PlayerAvatar name={row.name} />
                            <span className="truncate font-medium underline-offset-4 group-hover:underline">{row.name}</span>
                          </button>
                        )}
                      </td>
                      {showWins && (
                        <td className={cn(tv ? "py-3.5" : "py-2.5", "text-center tabular-nums text-muted-foreground")}>{row.wins}</td>
                      )}
                      {showGame && (
                        <td className={cn(tv ? "py-3.5" : "py-2.5", "text-center tabular-nums text-muted-foreground")}>{row.gamePoints}</td>
                      )}
                      {showTable && (
                        <td className={cn(tv ? "py-3.5" : "py-2.5", "text-center tabular-nums text-muted-foreground")}>{row.tablePoints}</td>
                      )}
                      {EXTRA_VENUE_COLS.map(
                        (col) =>
                          showExtra(col) && (
                            <td
                              key={col}
                              className={cn(tv ? "py-3.5" : "py-2.5", "text-center tabular-nums text-muted-foreground")}
                            >
                              {col === "bestPlacement" && row.bestPlacement === 0 ? (
                                <span aria-hidden>—</span>
                              ) : col === "avgPoints" || col === "margin" ? (
                                row[col].toFixed(1)
                              ) : (
                                row[col]
                              )}
                            </td>
                          )
                      )}
                      <td className={cn("pe-3 text-end font-semibold tabular-nums", tv ? "py-3.5" : "py-2.5")}>{row.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
            {standings.some((s) => s.tied) && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <CircleHelp className="size-3.5 shrink-0" aria-hidden />
                {t("venue.tieHint")}
              </p>
            )}
            {movement && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <TrendingUp className="size-3.5 shrink-0" aria-hidden />
                {t("venue.movementHint", { round: movement.snapshotRound })}
              </p>
            )}
            <p className="text-xs text-muted-foreground">{t("venue.countsConfirmed")}</p>
          </>
        )}

        {tieRank !== null && tieGroup.length > 0 && (
          <TieDetailDialog
            rank={tieRank}
            group={tieGroup}
            chain={data.scoringRules.tiebreakers}
            variant="public"
            onClose={() => setTieRank(null)}
          />
        )}
      </CardContent>

      {printOpen && <VenuePrintDialog data={data} onClose={() => setPrintOpen(false)} />}

      {journeyPlayer && (
        <VenuePlayerJourneyDialog
          code={data.event.eventCode}
          player={journeyPlayer}
          rank={journeyPlayer.rank}
          onClose={() => setJourneyPlayer(null)}
        />
      )}
    </Card>
  );
}

/* ---------------- Recent results ticker (rounds 15 + 28) ---------------- */

// How long a just-confirmed row keeps its "New" highlight before easing back.
const FRESH_MS = 8000;

// Compact age for the big screen: 45s · 3m · 2h · 1d.
function formatAge(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

function RecentResults({
  data,
  dataUpdatedAt,
  freshKeys,
  roundParam = null,
  tv = false,
}: {
  data: ShareViewResponse;
  dataUpdatedAt: number;
  /** Shared with ShareView so the chime fires even while the TV carousel is
   *  on another slide (round 33). */
  freshKeys: Set<string>;
  /** Round deep-link (/?round=N, round 44): an explicit link outranks the
   *  device's stored preference and PERSISTS the choice — the TV carousel
   *  remounts this component on every slide change, and a one-shot state
   *  override would be lost on the first rotation. An unknown round simply
   *  reads as "All" via the stale-selection guard below. */
  roundParam?: number | null;
  tv?: boolean;
}) {
  const { t } = useI18n();
  const results = data.recent;

  // One shared ticking clock for the "updated ago" stamp and the per-row ages.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Round filter (round 37): a long event's ticker becomes a wall — chips let
  // the room (or the TV slide) focus on one round. Device-level like the
  // other venue prefs, because the TV carousel REMOUNTS this component on
  // every slide change and the choice must survive that. Hydrated after
  // mount (deferred tick, SSR-safe), sanitized against the rounds actually
  // present: a stale selection falls back to "all" instead of an empty list.
  const rounds = useMemo(() => Array.from(new Set(results.map((r) => r.round))).sort((a, b) => b - a), [results]);
  const [roundFilter, setRoundFilter] = useState<number | "all">("all");
  useEffect(() => {
    const tick = setTimeout(() => {
      // Deep-link intent first (round 44): ?round=N outranks the stored
      // preference and writes through, so the choice survives remounts.
      if (roundParam !== null && Number.isInteger(roundParam) && roundParam > 0) {
        setRoundFilter(roundParam);
        try {
          localStorage.setItem(RECENT_ROUND_KEY, String(roundParam));
        } catch {
          /* private mode — the choice still applies for this session */
        }
        return;
      }
      try {
        const raw = localStorage.getItem(RECENT_ROUND_KEY);
        if (raw !== null && raw !== "all") {
          const n = Number(raw);
          if (Number.isInteger(n)) setRoundFilter(n);
        }
      } catch {
        /* private mode — defaults */
      }
    }, 0);
    return () => clearTimeout(tick);
  }, [roundParam]);
  // Stale-selection guard is DERIVED, not synced (no effect): a stored round
  // that no longer exists (new event on this device, results unlocked) reads
  // as "all" at render time while the raw preference stays dormant — so if
  // that round exists again later, the choice re-applies on its own.
  const effectiveFilter =
    roundFilter !== "all" && results.length > 0 && !rounds.includes(roundFilter) ? "all" : roundFilter;
  function updateRoundFilter(v: number | "all") {
    setRoundFilter(v);
    try {
      localStorage.setItem(RECENT_ROUND_KEY, v === "all" ? "all" : String(v));
    } catch {
      /* private mode — the choice still applies for this session */
    }
  }
  const filterActive = effectiveFilter !== "all";
  const shown = filterActive ? results.filter((r) => r.round === effectiveFilter) : results;

  // Same visibility policy as standings: nothing leaks while unpublished.
  if (!data.published || results.length === 0) return null;

  return (
    <Card
      className="border-amber-200/70 bg-gradient-to-r from-amber-50/70 to-card dark:border-amber-900/60 dark:from-amber-950/20 dark:to-card"
      aria-label={t("venue.results.title")}
    >
      <CardContent className="space-y-3 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className={cn("flex items-center gap-2 font-semibold", tv ? "text-xl" : "text-base")}>
            <Radio className={cn("text-amber-600 dark:text-amber-400", tv ? "size-5" : "size-4")} aria-hidden />
            {t("venue.results.title")}
            <span className="relative flex size-2" aria-hidden>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-60" />
              <span className="relative inline-flex size-2 rounded-full bg-amber-600" />
            </span>
            <span className="sr-only">{t("venue.results.liveAria")}</span>
          </h2>
          <span className="flex flex-wrap items-center justify-end gap-x-2 text-xs text-muted-foreground">
            <span aria-live="polite">
              {filterActive
                ? t("venue.results.countFiltered", { shown: shown.length, total: results.length })
                : results.length === 1
                  ? t("venue.results.countOne")
                  : t("venue.results.countMany", { count: results.length })}
            </span>
            {dataUpdatedAt > 0 && (
              // Re-keyed on every successful fetch → the entrance replay is the pulse.
              <span
                key={dataUpdatedAt}
                className="motion-pulse tabular-nums"
                style={{ "--motion-dur": "0.5s" } as React.CSSProperties}
              >
                · {t("venue.results.updatedAgo", { time: formatAge(now - dataUpdatedAt) })}
              </span>
            )}
          </span>
        </div>
        {rounds.length > 1 && (
          <div role="group" aria-label={t("venue.results.filterAria")} className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => updateRoundFilter("all")}
              aria-pressed={effectiveFilter === "all"}
              className={cn(
                "inline-flex items-center rounded-full border font-medium transition-colors",
                tv ? "h-10 px-3.5 text-sm" : "h-8 px-3 text-xs",
                roundFilter === "all" && effectiveFilter === "all"
                  ? "border-primary/60 bg-primary/10 font-semibold text-primary"
                  : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              {t("venue.results.filterAll")}
            </button>
            {rounds.map((n) => {
              const active = effectiveFilter === n;
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => updateRoundFilter(n)}
                  aria-pressed={active}
                  aria-label={t("venue.results.filterRoundAria", { n })}
                  className={cn(
                    "inline-flex items-center rounded-full border font-mono font-medium tabular-nums transition-colors",
                    tv ? "h-10 px-3.5 text-sm" : "h-8 px-3 text-xs",
                    active
                      ? "border-primary/60 bg-primary/10 font-semibold text-primary"
                      : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  R{n}
                </button>
              );
            })}
          </div>
        )}
        <ol className="space-y-1.5">
          {shown.map((r, i) => {
            // Stable identity: (round, table) is unique per locked score — a
            // new result must not re-key (and re-animate) the existing rows.
            const rowKey = `${r.round}-${r.table}`;
            const isFresh = freshKeys.has(rowKey);
            const age = r.at ? formatAge(now - Date.parse(r.at)) : null;
            return (
              <li
                key={rowKey}
                className={cn(
                  "motion-enter-side flex items-center gap-2.5 rounded-lg border bg-card px-3 transition-colors duration-700",
                  tv ? "py-3 text-base" : "py-2 text-sm",
                  isFresh &&
                    "border-amber-400/80 bg-amber-50 ring-1 ring-amber-300/70 dark:border-amber-700 dark:bg-amber-950/40 dark:ring-amber-800/60"
                )}
                style={{
                  "--motion-dur": "0.25s",
                  "--motion-dx": "-8px",
                  animationDelay: `${i * 60}ms`,
                } as React.CSSProperties}
              >
                <span
                  className="shrink-0 rounded-md bg-muted px-2 py-1 font-mono text-xs tabular-nums text-muted-foreground"
                  aria-label={t("venue.results.roundTableAria", { round: r.round, table: r.table })}
                  title={age !== null ? t("venue.results.ageTitle", { time: age }) : undefined}
                >
                  R{r.round} · T{r.table}
                  {age !== null && (
                    <span className="ms-1.5 border-l border-border/60 ps-1.5 font-sans">{age}</span>
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                  {r.winners.map((w) => (
                    <span key={w} className="flex min-w-0 items-center gap-1.5">
                      <TickerAvatar name={w} />
                      <span className={cn("truncate font-semibold", tv ? "text-base" : "text-sm")}>{w}</span>
                    </span>
                  ))}
                  {r.shared && (
                    <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      {t("venue.results.shared")}
                    </span>
                  )}
                </span>
                {isFresh && (
                  <span
                    className="shrink-0 animate-in fade-in zoom-in-50 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-950"
                    aria-label={t("venue.results.newBadge")}
                  >
                    {t("venue.results.newBadge")}
                  </span>
                )}
                <span
                  className={cn(
                    "shrink-0 font-semibold tabular-nums text-amber-700 dark:text-amber-400",
                    tv ? "text-base" : "text-sm"
                  )}
                  aria-label={t("venue.results.pointsAria", { points: r.points })}
                >
                  {r.points} pts
                </span>
              </li>
            );
          })}
        </ol>
        <p className="text-xs text-muted-foreground">
          {filterActive ? t("venue.results.filterHint") : t("venue.results.hint")}
        </p>
      </CardContent>
    </Card>
  );
}

function TickerAvatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <span
      className="flex size-6 shrink-0 select-none items-center justify-center rounded-full bg-accent text-[10px] font-semibold text-accent-foreground"
      aria-hidden
    >
      {initials || "?"}
    </span>
  );
}

/* ---------------- Self check-in (kiosk, round 12) ---------------- */

function SelfCheckInCard({ data }: { data: ShareViewResponse }) {
  const { t } = useI18n();
  const players = data.checkIn?.players ?? [];
  const mutation = useSelfCheckIn(data.event.eventCode);
  const [query, setQuery] = useState("");
  const [confirmTarget, setConfirmTarget] = useState<{ id: string; name: string } | null>(null);

  const active = useMemo(() => players.filter((p) => !p.dropped), [players]);
  const checkedCount = active.filter((p) => p.checkedIn).length;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return active;
    return active.filter((p) => p.name.toLowerCase().includes(q));
  }, [active, query]);
  const pct = active.length > 0 ? Math.round((checkedCount / active.length) * 100) : 0;

  function handleConfirm() {
    if (!confirmTarget || mutation.isPending) return;
    mutation.mutate(confirmTarget.id, {
      onSuccess: (r) => {
        if (r.already) {
          toast.info(t("venue.checkin.already", { name: r.name }));
        } else {
          toast.success(t("venue.checkin.welcome", { name: r.name }), { duration: 5000 });
        }
        setConfirmTarget(null);
      },
      onError: (err) => {
        toast.error(err instanceof Error ? err.message : t("common.unknownError"), { duration: 7000 });
      },
    });
  }

  return (
    <section aria-label={t("venue.checkin.title")}>
      <Card className="border-emerald-300/70 dark:border-emerald-800/70">
        <CardContent className="space-y-4 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <span className="relative flex size-2.5" aria-hidden>
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                <span className="relative inline-flex size-2.5 rounded-full bg-emerald-600" />
              </span>
              {t("venue.checkin.title")}
            </h2>
            <span className="rounded-full border bg-secondary/60 px-3 py-1 text-xs font-semibold tabular-nums text-secondary-foreground">
              {t("venue.checkin.progress", { done: checkedCount, total: active.length })}
            </span>
          </div>

          {/* Progress bar — the organizer sees the same number fill up live */}
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t("venue.checkin.progress", { done: checkedCount, total: active.length })}
          >
            <div
              className="h-full w-full origin-left rounded-full bg-emerald-600 transition-transform duration-400 ease-out"
              style={{ transform: `scaleX(${pct / 100})` }}
            />
          </div>

          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("venue.checkin.searchPh")}
              aria-label={t("venue.checkin.searchPh")}
              className="h-11 w-full rounded-lg border bg-card ps-8 pe-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          {active.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center">
              <UserCheck className="size-8 text-muted-foreground" aria-hidden />
              <p className="font-medium">{t("venue.checkin.emptyRoster")}</p>
            </div>
          ) : filtered.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              {t("venue.checkin.noMatch")}
            </p>
          ) : (
            // R107: check-in roster scrolls on its own — focusable named region.
            <ScrollRegion className="max-h-72 overflow-y-auto scroll-slim" label={t("venue.checkin.rosterAria")}>
              <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((p) => (
                <li key={p.id}>
                  {p.checkedIn ? (
                    <span
                      className="flex min-h-11 items-center gap-2.5 rounded-lg border border-emerald-300/60 bg-emerald-50/70 px-3 py-2 text-sm font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                      aria-label={t("venue.checkin.checkedAria", { name: p.name })}
                    >
                      <CheckCircle2 className="size-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      <span className="sr-only">{t("venue.checkin.checkedIn")}</span>
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300" aria-hidden>
                        {t("venue.checkin.checkedShort")}
                      </span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-lg border bg-card px-3 py-2 text-start text-sm font-medium transition-[border-color,background-color,box-shadow] hover:border-primary/50 hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => setConfirmTarget({ id: p.id, name: p.name })}
                      aria-label={t("venue.checkin.tapAria", { name: p.name })}
                    >
                      <PlayerAvatar name={p.name} />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      <UserCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    </button>
                  )}
                </li>
              ))}
              </ul>
            </ScrollRegion>
          )}

          <p className="text-xs text-muted-foreground">{t("venue.checkin.hint")}</p>
        </CardContent>
      </Card>

      {/* Kiosk confirm step: one honest tap away from a real state change */}
      <Dialog open={!!confirmTarget} onOpenChange={(open) => !open && setConfirmTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-center">
              {t("venue.checkin.confirmTitle", { name: confirmTarget?.name ?? "" })}
            </DialogTitle>
            <DialogDescription className="text-center">{t("venue.checkin.confirmDesc")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-3 py-2">
            <span className="flex size-20 items-center justify-center">
              <span className="flex size-20 items-center justify-center rounded-full bg-accent text-2xl font-bold text-accent-foreground" aria-hidden>
                {confirmTarget?.name
                  .split(/\s+/)
                  .map((part) => part[0])
                  .filter(Boolean)
                  .slice(0, 2)
                  .join("")
                  .toUpperCase()}
              </span>
            </span>
            <p className="text-xl font-bold">{confirmTarget?.name}</p>
          </div>
          <DialogFooter className="flex-col gap-2 sm:flex-col">
            <Button
              className="min-h-12 w-full gap-2 bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={handleConfirm}
              disabled={mutation.isPending}
            >
              {mutation.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
              {t("venue.checkin.confirmAction")}
            </Button>
            <Button variant="outline" className="min-h-11 w-full" onClick={() => setConfirmTarget(null)}>
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/* ---------------- Current round tables ---------------- */

/* ---------------- Table focus (round 39) ---------------- */

/** The giant single-table card for focus mode — one table at a time so a
 *  back-room screen can be watched passively until "your" table rotates
 *  through. Same honesty as the grid: score state badge, real names, and
 *  the call-judge action (a venue tablet is often the big screen). */
function FocusTableCard({
  table,
  onCallJudge,
}: {
  table: ShareViewResponse["tables"][number];
  onCallJudge: (table: number) => void;
}) {
  const { t } = useI18n();
  return (
    <Card
      className="mx-auto max-w-3xl"
      aria-label={t("venue.focusCardAria", { n: table.tableNumber })}
    >
      <CardContent className="space-y-7 p-6 text-center sm:p-10">
        <div className="flex flex-col items-center gap-3">
          <span
            className="flex size-20 items-center justify-center rounded-2xl bg-primary/10 text-4xl font-black text-primary sm:size-24 sm:text-5xl"
            aria-hidden
          >
            {table.tableNumber}
          </span>
          <div className="space-y-1">
            <p className="text-3xl font-bold tracking-tight sm:text-4xl">
              {t("venue.tableN", { n: table.tableNumber })}
            </p>
            {table.scoreState === "LOCKED" ? (
              <span className="inline-flex items-center gap-1.5 text-base font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="size-5" aria-hidden />
                {t("venue.confirmed")}
              </span>
            ) : (
              <ScoreStateBadge state={table.scoreState} />
            )}
          </div>
        </div>

        <ul className="flex flex-wrap items-center justify-center gap-3">
          {table.players.map((name) => (
            <li
              key={name}
              className="flex items-center gap-2 rounded-full bg-muted/70 py-2 ps-2 pe-5 text-lg font-semibold"
            >
              <PlayerAvatar name={name} />
              {name}
            </li>
          ))}
        </ul>

        <Button
          variant="outline"
          className="min-h-12 w-full gap-2 text-base sm:w-auto sm:px-8"
          disabled={table.scoreState === "LOCKED"}
          onClick={() => onCallJudge(table.tableNumber)}
          aria-label={t("venue.callJudgeAria", { n: table.tableNumber })}
        >
          <BellRing className="size-5" aria-hidden />
          {t("venue.callJudge")}
        </Button>
      </CardContent>
    </Card>
  );
}

function FocusByeCard({ bye }: { bye: ShareViewResponse["currentByes"][number] }) {
  const { t } = useI18n();
  return (
    <Card
      className="mx-auto max-w-3xl border-dashed"
      aria-label={t("venue.focusByeCardAria", { name: bye.player })}
    >
      <CardContent className="space-y-7 p-6 text-center sm:p-10">
        <div className="flex flex-col items-center gap-3">
          <span
            className="flex size-20 items-center justify-center rounded-2xl bg-muted/60 text-muted-foreground sm:size-24"
            aria-hidden
          >
            <UserRoundX className="size-10 sm:size-12" />
          </span>
          <div className="space-y-1.5">
            <p className="text-sm font-bold uppercase tracking-wider text-muted-foreground">
              {t("venue.sittingOut")}
            </p>
            <p className="flex items-center justify-center gap-3 text-3xl font-bold tracking-tight sm:text-4xl">
              <PlayerAvatar name={bye.player} />
              {bye.player}
            </p>
            <span
              className="inline-flex items-center rounded-full bg-muted/70 px-3 py-1 text-base font-semibold text-foreground"
              title={t(bye.points === 1 ? "venue.byePtsOne" : "venue.byePtsTitle", { points: bye.points })}
            >
              {t(bye.points === 1 ? "venue.byePtsOne" : "venue.byePtsTitle", { points: bye.points })}
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function VenueTables({
  data,
  onCallJudge,
  highlightTable = null,
  tv = false,
}: {
  data: ShareViewResponse;
  onCallJudge: (table: number) => void;
  /** Deep-linked table from a slip QR — its card is highlighted so whoever
   * scans instantly finds their seat. Silently inert if that table isn't
   * seated in the current round (rounds move on, paper doesn't). */
  highlightTable?: number | null;
  tv?: boolean;
}) {
  const { t } = useI18n();
  // UX audit R90: "where do I sit?" is the #1 question this screen answers,
  // and players who lost their slip can't scan a QR — so let them type their
  // name and their table lights up (same ring language as the QR highlight).
  const [nameQuery, setNameQuery] = useState("");
  const q = normName(nameQuery.trim());
  const matchesName = (name: string) => q !== "" && normName(name).includes(q);
  const showFind = !tv && data.tables.length > 3;
  const matchCount = q === "" ? 0 : data.tables.filter((tb) => tb.players.some(matchesName)).length;
  return (
    <Card className="h-fit">
      <CardContent className="space-y-4 p-4 sm:p-6">
        <div className="flex items-center justify-between gap-2">
          <h2 className={cn("font-semibold", tv ? "text-2xl" : "text-lg")}>
            {data.event.currentRound > 0 ? t("venue.roundTables", { n: data.event.currentRound }) : t("venue.tables")}
          </h2>
          {data.hasCurrentRound && data.tables.length > 0 && (
            <span className="text-xs text-muted-foreground">{t("venue.tablesSeated", { count: data.tables.length })}</span>
          )}
        </div>

        {/* Round progress (round 36): how many of this round's real tables are
            confirmed yet. Pure client-side count over the payload's score
            states — BYE seats are already excluded server-side (their award
            is automatic), so the bar only counts honest human work. */}
        {data.hasCurrentRound && data.tables.length > 0 && (() => {
          const done = data.tables.filter((t) => t.scoreState === "LOCKED").length;
          const total = data.tables.length;
          const all = done === total;
          return (
            <div>
              <div className={cn("flex items-center justify-between gap-2", tv ? "text-base" : "text-xs")}>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 font-semibold",
                    all ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"
                  )}
                >
                  {all && <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />}
                  {all ? t("venue.tablesAllConfirmed") : t("venue.tablesProgress", { done, total })}
                </span>
                <span className="tabular-nums text-muted-foreground" aria-hidden>
                  {done}/{total}
                </span>
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={done}
                aria-label={t("venue.tablesProgressAria", { done, total })}
                className={cn("mt-1.5 overflow-hidden rounded-full bg-muted", tv ? "h-2.5" : "h-1.5")}
              >
                <div
                  className={cn(
                    "h-full w-full origin-left rounded-full transition-transform duration-700 ease-out",
                    all ? "bg-emerald-500" : "bg-primary"
                  )}
                  style={{ transform: `scaleX(${total > 0 ? done / total : 0})` }}
                />
              </div>
            </div>
          );
        })()}

        {!data.hasCurrentRound ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center">
            <BellRing className="size-8 text-muted-foreground" aria-hidden />
            <p className="font-medium">{t("venue.noRound")}</p>
            <p className="max-w-xs text-sm text-muted-foreground">{t("venue.noRoundHint")}</p>
          </div>
        ) : (
          <>
            {data.bracket && (
              <p className="flex items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50/70 px-3 py-2 text-xs font-semibold text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
                <Trophy className="size-3.5 shrink-0" aria-hidden />
                {data.bracket.cutSize !== null
                  ? t("venue.bracketBanner", { n: data.bracket.cutSize })
                  : t("venue.bracketLive")}
              </p>
            )}
            {data.currentByes.length > 0 && (
              <p className="flex flex-wrap items-center gap-1.5 rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-xs font-medium text-muted-foreground">
                <UserRoundX className="size-3.5 shrink-0" aria-hidden />
                <span>{t("venue.sittingOut")}</span>
                {data.currentByes.map((b) => (
                  <span
                    key={b.player}
                    className="inline-flex items-center rounded-full bg-muted/70 px-2 py-0.5 font-semibold text-foreground"
                    title={t(b.points === 1 ? "venue.byePtsOne" : "venue.byePtsTitle", { points: b.points })}
                  >
                    {b.player} · +{b.points}
                  </span>
                ))}
              </p>
            )}
            {showFind && (
              <div className="space-y-1.5">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    type="search"
                    value={nameQuery}
                    onChange={(e) => setNameQuery(e.target.value)}
                    placeholder={t("venue.searchPh")}
                    aria-label={t("venue.searchPh")}
                    className="h-11 ps-8"
                  />
                </div>
                {q !== "" && matchCount === 0 && (
                  <p className="rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-center text-xs font-medium text-muted-foreground" role="status">
                    {t("venue.noNameMatch", { q: nameQuery.trim() })}
                  </p>
                )}
              </div>
            )}
            <ul className="grid gap-3 sm:grid-cols-2">
            {data.tables.map((table, idx) => (
              <li
                key={table.tableNumber}
                className={cn(
                  "motion-enter rounded-xl border bg-card",
                  tv ? "p-4" : "p-3.5",
                  highlightTable === table.tableNumber &&
                    "border-primary/50 ring-2 ring-primary",
                  q !== "" && table.players.some(matchesName) &&
                    highlightTable !== table.tableNumber &&
                    "border-primary/50 ring-2 ring-primary"
                )}
                style={{
                  "--motion-dur": "0.25s",
                  "--motion-dy": "8px",
                  animationDelay: `${Math.min(idx * 50, 400)}ms`,
                } as React.CSSProperties}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 whitespace-nowrap font-semibold">
                    <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-sm font-bold text-primary" aria-hidden>
                      {table.tableNumber}
                    </span>
                    {t("venue.tableN", { n: table.tableNumber })}
                    {highlightTable === table.tableNumber && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary" title={t("venue.yourTable")}>
                        <QrCode className="size-3" aria-hidden />
                        {t("venue.yourTable")}
                      </span>
                    )}
                  </span>
                  {table.scoreState === "LOCKED" ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="size-3.5" aria-hidden />
                      {t("venue.confirmed")}
                    </span>
                  ) : (
                    <ScoreStateBadge state={table.scoreState} />
                  )}
                </div>
                <ul className="mt-2.5 flex flex-wrap gap-1.5">
                  {table.players.map((name, i) => {
                    const seed = table.seeds?.[i] ?? null;
                    const hit = matchesName(name);
                    return (
                      <li
                        key={name}
                        className={cn(
                          "flex items-center gap-1.5 rounded-full py-1 ps-1 pe-2.5 font-medium",
                          tv ? "text-sm" : "text-xs",
                          hit ? "bg-primary/15 text-primary" : "bg-muted/70"
                        )}
                      >
                        {seed !== null && (
                          <span
                            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-sky-600 text-[10px] font-bold tabular-nums text-white"
                            aria-label={t("rounds.seedAria", { n: seed })}
                            title={t("rounds.seedAria", { n: seed })}
                          >
                            {seed}
                          </span>
                        )}
                        <PlayerAvatar name={name} />
                        {name}
                      </li>
                    );
                  })}
                </ul>
                <Button
                  variant="outline"
                  className="mt-3 min-h-11 w-full gap-2"
                  disabled={table.scoreState === "LOCKED"}
                  onClick={() => onCallJudge(table.tableNumber)}
                  aria-label={t("venue.callJudgeAria", { n: table.tableNumber })}
                >
                  <BellRing className="size-4" aria-hidden />
                  {t("venue.callJudge")}
                </Button>
              </li>
            ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/* ---------------- Bonus rounds ---------------- */

function VenueBonusRounds({ rounds }: { rounds: ShareViewResponse["bonusRounds"] }) {
  const { t } = useI18n();
  return (
    <section className="space-y-3" aria-label={t("venue.bonusRounds")}>
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <Sparkles className="size-5 text-amber-600 dark:text-amber-400" aria-hidden />
        {t("venue.bonusRounds")}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {rounds.map((br) => (
          <div
            key={br.round}
            className="motion-enter rounded-xl border border-amber-300 bg-gradient-to-b from-amber-50/70 to-card p-3.5 dark:border-amber-800 dark:from-amber-950/25 dark:to-card"
            style={{ "--motion-dur": "0.25s", "--motion-dy": "8px" } as React.CSSProperties}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2 font-semibold">
                <Sparkles className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
                <span className="truncate">{br.label}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{t("venue.roundN", { n: br.round })}</span>
            </div>
            {br.exhibition && (
              <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <EyeOff className="size-3.5 shrink-0" aria-hidden />
                <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-semibold" title={t("rounds.exhibitionTitle")}>
                  {t("venue.exhibitionChip")}
                </span>
                {t("venue.exhibitionNote")}
              </p>
            )}
            {br.byes.length > 0 && (
              <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <UserRoundX className="size-3.5 shrink-0" aria-hidden />
                <span>{t("venue.sittingOut")}</span>
                {br.byes.map((b) => (
                  <span
                    key={b.player}
                    className="inline-flex items-center rounded-full bg-muted/70 px-2 py-0.5 font-semibold text-foreground"
                    title={t(b.points === 1 ? "venue.byePtsOne" : "venue.byePtsTitle", { points: b.points })}
                  >
                    {b.player} · +{b.points}
                  </span>
                ))}
              </p>
            )}
            <ul className="mt-2.5 space-y-2">
              {br.tables.map((table) => (
                <li key={table.tableNumber} className="rounded-lg border bg-card/60 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm font-semibold">
                      <span
                        className="flex size-6 items-center justify-center rounded-lg bg-amber-500/15 text-xs font-bold text-amber-700 dark:text-amber-300"
                        aria-hidden
                      >
                        {table.tableNumber}
                      </span>
                      {t("venue.tableN", { n: table.tableNumber })}
                    </span>
                    {table.scoreState === "LOCKED" ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="size-3.5" aria-hidden />
                        {t("venue.confirmed")}
                      </span>
                    ) : (
                      <ScoreStateBadge state={table.scoreState} />
                    )}
                  </div>
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {table.players.map((name) => (
                      <li
                        key={name}
                        className="flex items-center gap-1.5 rounded-full bg-muted/70 py-1 ps-1 pe-2.5 text-xs font-medium"
                      >
                        <PlayerAvatar name={name} />
                        {name}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------------- Judge call dialog ---------------- */

function JudgeCallDialog({
  code,
  tables,
  tableNumber,
  open,
  onOpenChange,
}: {
  code: string;
  tables: ShareViewResponse["tables"];
  tableNumber: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Keyed content: Radix unmounts on close, so composition state resets
          naturally each open — no sync-reset effect needed. */}
      <DialogContent key={tableNumber} className="sm:max-w-md">
        {tableNumber !== null && (
          <JudgeCallForm code={code} tables={tables} tableNumber={tableNumber} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function JudgeCallForm({
  code,
  tables,
  tableNumber,
  onDone,
}: {
  code: string;
  tables: ShareViewResponse["tables"];
  tableNumber: number;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const mutation = useJudgeCallFromShare(code);

  const quickReasons = [
    { key: "venue.reasonRules", value: t("venue.reasonRules") },
    { key: "venue.reasonDispute", value: t("venue.reasonDispute") },
    { key: "venue.reasonMissing", value: t("venue.reasonMissing") },
    { key: "venue.reasonTalk", value: t("venue.reasonTalk") },
  ] as const;

  function submit() {
    const message = [reason, note.trim()].filter(Boolean).join(" — ");
    mutation.mutate(
      { tableNumber, message: message || null },
      {
        onSuccess: () => {
          toast.success(t("venue.judgeOnWay", { n: tableNumber }), { duration: 5000 });
          onDone();
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : t("venue.callFailed"), { duration: 7000 }),
      }
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("venue.judgeDialogTitle", { n: tableNumber })}</DialogTitle>
        <DialogDescription>{t("venue.judgeDialogDesc")}</DialogDescription>
      </DialogHeader>

      <div className="space-y-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("venue.quickGroupAria")}>
          {quickReasons.map((r) => (
            <button
              key={r.key}
              type="button"
              aria-pressed={reason === r.value}
              onClick={() => setReason((cur) => (cur === r.value ? null : r.value))}
              className={cn(
                "min-h-11 rounded-lg border px-3 text-sm font-medium transition-colors",
                reason === r.value
                  ? "border-primary bg-primary/10 text-primary"
                  : "bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              )}
            >
              {r.value}
            </button>
          ))}
        </div>
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={200}
          placeholder={t("venue.notePh")}
          aria-label={t("venue.noteAria")}
        />
      </div>

      <DialogFooter>
        <Button variant="outline" className="min-h-11" onClick={onDone}>
          {t("common.cancel")}
        </Button>
        <Button className="min-h-11 gap-2" onClick={submit} disabled={mutation.isPending}>
          {mutation.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
          {t("venue.send")}
        </Button>
      </DialogFooter>
    </>
  );
}

/* ---------------- Skeleton ---------------- */

function ShareSkeleton() {
  const { t } = useI18n();
  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-12 w-2/3 max-w-xl" />
        <Skeleton className="h-5 w-56" />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <Skeleton className="h-64 w-full" />
        </div>
        <div className="space-y-3">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
      <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground" aria-live="polite">
        <WifiOff className="size-3.5" aria-hidden />
        {t("venue.connecting")}
      </p>
    </div>
  );
}
