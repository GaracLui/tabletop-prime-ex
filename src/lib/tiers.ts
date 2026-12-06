// Monetization phase 1 (R101): one honest, documented ceiling for the free
// plan. Every event on the platform is free-tier today — this module exists
// so the limit lives in exactly one place, is importable from both server
// routes (fail-closed enforcement) and client components (proactive UX),
// and reads as product intent rather than a magic number scattered in code.
//
// Phase 2 sketch (do not build yet): a Pro tier keyed off a per-event or
// per-owner flag on the Event model, purchased slots, and the chip below
// swapping to a "Pro" badge. When that lands, the gate helpers here gain a
// tier parameter — the call sites should not need to change.
//
// NOTE for reviewers: this constant is intentionally NOT environment-
// configurable. The free-plan size is a product decision, not a deploy
// knob — silently raising it per-environment would create tier confusion
// between sandbox, preview and production. (The enforcement BEHAVIOR is
// env-driven: see src/lib/tier-config.ts — TIER_ENFORCEMENT allow|block.)

/** Free plan: maximum players per event (roster, including dropped ones). */
export const FREE_PLAYER_LIMIT = 32;

/** Slots still available on a roster of n players under the free plan. */
export function freeSlotsLeft(rosterCount: number): number {
  return Math.max(0, FREE_PLAYER_LIMIT - rosterCount);
}

/** True when a batch of n additions fits on a roster of rosterCount players. */
export function batchFitsFreeTier(rosterCount: number, batchCount: number): boolean {
  return batchCount <= freeSlotsLeft(rosterCount);
}
