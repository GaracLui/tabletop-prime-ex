// Monetization R102 — the operator's tier switches. SERVER-ONLY by design,
// same discipline as src/lib/feedback.ts: nothing in here may be imported
// by a client component. The client learns the enforcement mode through a
// boolean-ish context fed from the server layout, and the prices ride as
// server-rendered props — so there is nothing to inline and nothing to leak
// (the R96–R98 NEXT_PUBLIC_ lesson, never again).
//
// TIER_ENFORCEMENT — how the 32-player free ceiling behaves:
//   "allow" (default) — SOFT GATE, the pre-checkout posture: over-cap adds
//     succeed, every breach bumps the `player_cap_breach` usage metric, and
//     the UI labels the roster "over the free plan". Blocking a real
//     tournament with no way to pay would cost us organizers; measurement
//     is what Phase 2 pricing needs (R61: banners + instrumentation BEFORE
//     charging).
//   "block" — hard gate: 403 TIER_PLAYER_LIMIT / 422 on creation, exactly
//     the R101 behavior. Flip it in Vercel when checkout exists; the change
//     takes effect on the next request (layout opts into dynamic rendering)
//     — no redeploy.
// Anything unrecognized resolves to "allow" (fail-open is the honest
// pre-checkout default; the metric still records the breach either way).

export type TierEnforcement = "allow" | "block";

export function tierEnforcementServer(): TierEnforcement {
  return process.env.TIER_ENFORCEMENT?.trim().toLowerCase() === "block" ? "block" : "allow";
}

// ---------------------------------------------------------------------------
// TIER_GRANT_TOKEN — the PROD-001 operator switch for the Pro tier. There is
// no checkout yet, so the upgrade path is an explicit operator grant: after
// handling payment out-of-band, the operator calls
//   POST /api/events/[eventId]/tier   header: x-tier-grant-token: <secret>
// to flip an event's tier (free ↔ pro, see src/lib/tiers.ts). Unset → the
// endpoint 404s (the feature is off; probing learns nothing). The token is a
// long random string (openssl rand -hex 24), server-only like every env in
// this file — it never reaches a client bundle, and it is deliberately
// separate from USAGE_KEY (different surface, different blast radius).

export function tierGrantTokenServer(): string | null {
  const raw = process.env.TIER_GRANT_TOKEN?.trim();
  return raw ? raw : null;
}

// ---------------------------------------------------------------------------
// Pricing — display-only for now (no checkout exists), so this only feeds
// the Help page's "Plans & pricing" section. Prices are the operator's env
// vars (USD numbers); unknown/malformed values fall back to the launch
// defaults below so the surface NEVER renders blank or with a dead price.
// Edit in Vercel → next request picks it up, no redeploy.

export type PlanPrice = { usd: number; label: string };

export type PlanRow = {
  id: "free" | "tier1" | "tier2" | "tier3" | "max";
  price: PlanPrice;
};

/** Launch prices (the operator's decision, R102): tier 1 $1.33, tier 2
 *  $3.33, tier 3 $5.33, per-event max unlock $2.33. */
const PRICING_DEFAULTS: Record<PlanRow["id"], number> = {
  free: 0,
  tier1: 1.33,
  tier2: 3.33,
  tier3: 5.33,
  max: 2.33,
};

const PRICING_ENV: Record<Exclude<PlanRow["id"], "free">, string> = {
  tier1: "PRICING_TIER1_USD",
  tier2: "PRICING_TIER2_USD",
  tier3: "PRICING_TIER3_USD",
  max: "PRICING_MAX_EVENT_USD",
};

function parseUsd(raw: string | undefined, fallback: number): number {
  const n = Number(raw?.trim());
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : fallback;
}

function usdLabel(n: number): string {
  return n === 0 ? "Free" : `$${n.toFixed(2)}`;
}

export function pricingServer(): PlanRow[] {
  return (Object.keys(PRICING_DEFAULTS) as PlanRow["id"][]).map((id) => {
    const usd =
      id === "free" ? 0 : parseUsd(process.env[PRICING_ENV[id]], PRICING_DEFAULTS[id]);
    return { id, price: { usd, label: usdLabel(usd) } };
  });
}
