// PROD-001 — the tiered player ceilings. What was "monetization phase 1"
// (one honest free ceiling, R101) now has its Phase 2 sketch implemented:
// the gate helpers gained a tier parameter, an Event carries its tier in a
// non-forgeable column (Event.tier — only the operator grant endpoint writes
// "pro"; no client input can set it), and the call sites keep their shape —
// same check, same badge, same banner — just against the event's own limit.
//
// Two tiers ship today, matching the honest-commerce posture (SKILL §2: paid
// tiers are "coming soon"; no fake buy buttons):
//   free — 32 players. The launch plan, unchanged.
//   pro  — 128 players. Unlocked per-event by the OPERATOR (after handling
//          payment out-of-band) via POST /api/events/[eventId]/tier with the
//          TIER_GRANT_TOKEN env secret. Until checkout exists this is the
//          whole upgrade path — a real unlock, just operator-flipped.
//
// Like FREE_PLAYER_LIMIT, PRO_PLAYER_LIMIT is intentionally NOT environment-
// configurable: tier sizes are product decisions, not deploy knobs. (The
// enforcement BEHAVIOR stays env-driven — see src/lib/tier-config.ts,
// TIER_ENFORCEMENT allow|block.)

/** Free plan: maximum players per event (roster, including dropped ones). */
export const FREE_PLAYER_LIMIT = 32;

/** Pro plan: maximum players per event once the operator grants the tier. */
export const PRO_PLAYER_LIMIT = 128;

/** The plan tier an event is on. Mirrors the Event.tier column ("free" | "pro");
 *  unknown/legacy values degrade to "free" — fail-open toward the smaller,
 *  honest ceiling, never toward an accidental unlock. */
export type EventTier = "free" | "pro";

/** Coerce any stored value into a known tier (fail-closed to "free"). */
export function asEventTier(raw: string | null | undefined): EventTier {
  return raw === "pro" ? "pro" : "free";
}

/** Roster ceiling for a tier — the one number the UI and the API both show. */
export function playerLimitFor(tier: EventTier): number {
  return tier === "pro" ? PRO_PLAYER_LIMIT : FREE_PLAYER_LIMIT;
}

/** Slots still available on a roster of n players under the given tier. */
export function slotsLeftFor(tier: EventTier, rosterCount: number): number {
  return Math.max(0, playerLimitFor(tier) - rosterCount);
}

/** True when a batch of n additions fits on a roster of rosterCount players
 *  under the given tier. */
export function batchFitsPlan(tier: EventTier, rosterCount: number, batchCount: number): boolean {
  return batchCount <= slotsLeftFor(tier, rosterCount);
}
