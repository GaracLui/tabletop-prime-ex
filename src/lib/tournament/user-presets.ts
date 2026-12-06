// User-saved tournament presets ("My presets") — the event-templates library
// from the roadmap, built on top of the built-in preset plumbing (round 9).
// Stored device-local in localStorage: an organizer's reusable setups travel
// with their browser, no account layer needed. Every access is try/catch
// guarded — private mode or blocked storage degrades to an empty list.

import { TIEBREAKER_VALUES, parseJudgeSla, type ScoringRules, type Tiebreaker } from "./types";

export interface UserPreset {
  id: string;
  name: string;
  rounds: number;
  minPer: number;
  maxPer: number;
  rules: ScoringRules;
  savedAt: string;
}

const KEY = "ttprime:presets";
const MAX_PRESETS = 12;

function sanitizeRules(input: unknown): ScoringRules | null {
  if (typeof input !== "object" || input === null) return null;
  const r = input as Record<string, unknown>;
  if (!Array.isArray(r.placementPoints) || typeof r.byePoints !== "number") return null;
  const points = r.placementPoints.filter((p): p is number => typeof p === "number" && Number.isFinite(p));
  if (points.length < 2 || points.length > 12) return null;
  const rawTiebreakers: unknown[] = Array.isArray(r.tiebreakers) ? r.tiebreakers : [];
  const tiebreakers = rawTiebreakers.filter(
    (tb): tb is Tiebreaker => typeof tb === "string" && (TIEBREAKER_VALUES as string[]).includes(tb)
  );
  // Components: presets saved before the feature lack the blob — default all
  // on. Non-boolean fields fall back to true; an all-off blob would zero
  // every total, so it coerces back to the default (same policy as the API).
  const rawComp = (typeof r.components === "object" && r.components !== null ? r.components : {}) as Record<string, unknown>;
  const components = {
    position: rawComp.position !== undefined ? rawComp.position === true : true,
    game: rawComp.game !== undefined ? rawComp.game === true : true,
    bonus: rawComp.bonus !== undefined ? rawComp.bonus === true : true,
  };
  if (!components.position && !components.game && !components.bonus) {
    components.position = true;
    components.game = true;
    components.bonus = true;
  }
  return {
    placementPoints: points,
    byePoints: Math.max(0, Math.min(50, r.byePoints)),
    byeAwardMode: r.byeAwardMode === "average" ? "average" : "fixed",
    tiebreakers: tiebreakers.length > 0 ? tiebreakers : [],
    tiedPlacementPolicy: r.tiedPlacementPolicy === "split" ? "split" : "each",
    components,
    // Presets saved before the SLA feature lack the blob — parseJudgeSla
    // falls back to the defaults (same policy as the API's read-time parse).
    judgeSla: parseJudgeSla(r.judgeSla),
  };
}

export function loadUserPresets(): UserPreset[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p): p is Record<string, unknown> => typeof p === "object" && p !== null)
      .map((p): UserPreset | null => {
        const rules = sanitizeRules(p.rules);
        if (typeof p.id !== "string" || typeof p.name !== "string" || rules === null) return null;
        return {
          id: p.id,
          name: p.name.slice(0, 60),
          rounds: typeof p.rounds === "number" ? Math.max(1, Math.min(12, Math.round(p.rounds))) : 4,
          minPer: typeof p.minPer === "number" ? Math.max(2, Math.min(12, Math.round(p.minPer))) : 3,
          maxPer: typeof p.maxPer === "number" ? Math.max(2, Math.min(12, Math.round(p.maxPer))) : 4,
          rules,
          savedAt: typeof p.savedAt === "string" ? p.savedAt : new Date().toISOString(),
        };
      })
      .filter((p): p is UserPreset => p !== null);
  } catch {
    return [];
  }
}

function persist(presets: UserPreset[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(presets.slice(0, MAX_PRESETS)));
  } catch {
    /* private mode etc. — saving silently fails, the in-memory copy still works this session */
  }
}

export function saveUserPreset(input: Omit<UserPreset, "id" | "savedAt">): UserPreset[] {
  const presets = loadUserPresets();
  const preset: UserPreset = {
    ...input,
    name: input.name.trim().slice(0, 60) || "Preset",
    id: `up-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    savedAt: new Date().toISOString(),
  };
  const next = [preset, ...presets].slice(0, MAX_PRESETS);
  persist(next);
  return next;
}

export function deleteUserPreset(id: string): UserPreset[] {
  const next = loadUserPresets().filter((p) => p.id !== id);
  persist(next);
  return next;
}
