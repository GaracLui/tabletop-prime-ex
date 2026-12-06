#!/usr/bin/env bash
# R94 — the sandbox environment rebuilds periodically and wipes gitignored
# files, including .env. The usage-summary endpoint (/api/usage GET) is
# fail-closed by design: it 404s unless USAGE_KEY is set, which silently
# broke the battery's usage section after every rebuild (seen twice: R93,
# R94). This guard restores DEV keys idempotently before `next dev` loads
# .env, so the failure can never recur. Runs via the "predev" hook.
#
# R96 — the feedback recipient joins the guard: the anchors (footer + Help)
# render ONLY when it is set, so the dev sandbox needs a placeholder to
# exercise the exact code path production uses. R99 — the variable is now
# FEEDBACK_EMAIL (server-only): the old NEXT_PUBLIC_ name was inlined into
# the client JS bundle, leaking the address. The REAL value is managed by
# the operator in Vercel env vars (read at request time, no redeploy needed).
#
# R97 — RESEND_API_KEY is deliberately restored EMPTY: with no key the
# feedback route answers 503 fail-closed without touching the network, which
# is the deterministic state the battery asserts. Production sets a real key
# in Vercel (server-only, never NEXT_PUBLIC_).
#
# Production is unaffected: Vercel sets real values in its own env.

set -euo pipefail
cd "$(dirname "$0")/.."

ensure_key() {
  local key="$1" value="$2"
  if [ ! -f .env ]; then
    : > .env
  fi
  if ! grep -q "^${key}=" .env; then
    printf '%s=%s\n' "$key" "$value" >> .env
    echo "[ensure-dev-env] restored ${key} to .env"
  fi
}

# R100 — the sandbox snapshot system resurrects public/robots.txt on rebuilds
# (seen R98 and R100: a UUID-titled snapshot commit re-added a 14-line static
# file). A static public/robots.txt CONFLICTS with the src/app/robots.ts route
# ("conflicting public file and page file") and 500s /robots.txt for every
# crawler — in dev AND, while such a commit is deployed, in production. The
# route is the single source (origin-aware Sitemap URL); the static file must
# not exist. Idempotently delete it before every dev start.
if [ -f public/robots.txt ]; then
  rm -f public/robots.txt
  echo "[ensure-dev-env] removed conflicting public/robots.txt (src/app/robots.ts is the single source)"
fi

ensure_key "USAGE_KEY" "dev-usage-key"
ensure_key "FEEDBACK_EMAIL" "feedback@tabletopprime.com"
ensure_key "RESEND_API_KEY" ""
# R102 monetization: dev runs the SOFT gate (the pre-checkout posture the
# operator chose) and ships the launch prices. TIER_ENFORCEMENT is the only
# env that changes API behavior — flip it to "block" to rehearse the hard
# gate locally; in production the same var lives in Vercel.
ensure_key "TIER_ENFORCEMENT" "allow"
ensure_key "PRICING_TIER1_USD" "1.33"
ensure_key "PRICING_TIER2_USD" "3.33"
ensure_key "PRICING_TIER3_USD" "5.33"
ensure_key "PRICING_MAX_EVENT_USD" "2.33"

# R105 — self-healing dev fixtures. The sandbox restore layer wipes gitignored
# files; the SQLite DB died exactly that way on Nov 12 (worklog Task 64: four
# real events lost, zero backups). scripts/dev-seed.ts is TRACKED (survives
# restores) and strictly create-if-missing: it rebuilds the protected event
# shells with their original codes when absent and NEVER touches existing
# rows. Non-fatal by the house fail-open rule: seeding must never block a dev
# start.
if command -v bun >/dev/null 2>&1; then
  if ! bun scripts/dev-seed.ts; then
    echo "[ensure-dev-env] dev-seed failed (non-fatal — dev continues)"
  fi
fi
