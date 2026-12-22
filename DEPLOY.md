# Deploy Runbook — Vercel + Supabase (TableTop Prime)

Deploy the current build and keep developing in the sandbox. The bridge is
git: **sandbox → GitHub → Vercel auto-deploys every push.**

Architecture after deploy:

| Piece | Where | Why |
|---|---|---|
| Web app (Next.js 16) | Vercel | serverless, zero-config for App Router + `src/proxy.ts` (CSP nonce middleware runs as-is) |
| Database | Supabase Postgres (`sa-east-1` São Paulo — closest to Buenos Aires) | SQLite files cannot persist on Vercel's ephemeral filesystem; Postgres is required |
| Development | this sandbox (SQLite, unchanged) | all QA/E2E tooling keeps running here |

Two Prisma schema files coexist because Prisma cannot read the provider from
an env var:

- `prisma/schema.prisma` — **SQLite** — sandbox/dev (default)
- `prisma/schema.postgres.prisma` — **PostgreSQL** — deploy target; `bun run db:push:pg`

> ⚠️ The two files MUST mirror each other's models 1:1. Any model change in
> `schema.prisma` must be repeated in `schema.postgres.prisma` (and vice versa).

`scripts/prisma-generate.mjs` runs on `postinstall` and auto-picks the schema
by `DATABASE_URL` protocol (`postgresql://…` → Postgres schema, `file:…`/unset
→ SQLite schema), so the same repo builds correctly in both worlds.

---

## Step 1 — Supabase project

1. Create a project at supabase.com → region **São Paulo (sa-east-1)**.
2. **Connect** (top bar) → copy the two connection strings:
   - **Pooled** (port `6543`, transaction pooler) → this is `DATABASE_URL`
   - **Direct** (port `5432`) → this is `DIRECT_URL`
3. Keep both handy; Vercel and the scripts below need them.

## Step 2 — Push to GitHub

```bash
git add -A
git commit -m "deploy-prep: dual prisma schema, vercel build, migration tooling"
git remote add origin git@github.com:<you>/tabletop-prime.git   # once
git push -u origin main
```

`.gitignore` already excludes the SQLite database (real event data), `.env`,
`dev.log` and QA screenshots. `.env.example` documents every variable.

## Step 3 — Vercel project

1. vercel.com → **Add New → Project** → import the repo.
2. Framework: **Next.js** (auto-detected). Build command: default (`npm run build` → `next build`; the standalone-copy steps moved to `build:selfhost`).
3. Environment variables (Production + Preview):
   - `DATABASE_URL` = pooled Supabase url (…:6543/postgres)
   - `DIRECT_URL` = direct Supabase url (…:5432/postgres)
   - `NEXT_PUBLIC_SITE_URL` = `https://www.tabletopprime.com` — drives
     canonical / og:url / og:image / twitter:image / sitemap.xml / robots.txt.
     Optional since R68 (production builds fall back to the custom domain),
     but set it explicitly — it is also the escape hatch if the domain ever
     changes. Without it (pre-R68 deploys) social previews pointed at
     localhost and rendered bare.
4. Deploy. `postinstall` generates the Postgres-bound Prisma client automatically.

## Step 4 — Create the tables in Supabase

**Option A — Supabase SQL Editor (zero tooling, recommended):** Supabase
dashboard → **SQL Editor** → paste the entire `scripts/supabase-init.sql`
→ **Run**. It creates all 10 tables, foreign keys and indexes in `public`,
matching `prisma/schema.postgres.prisma` exactly. (Regenerate that file with
`bunx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.postgres.prisma --script`
whenever a model changes.) **On an existing database, do NOT re-run the top
DDL — instead run only the dated incremental blocks at the bottom** (they are
`IF NOT EXISTS`-idempotent and never touch existing rows).

**Option B — Prisma from a machine with the repo:**

```bash
DATABASE_URL="<pooled 6543 url>" DIRECT_URL="<direct 5432 url>" bun run db:push:pg
```

## Step 5 (optional) — Bring the sandbox events along

Migrates every event with `eventCode` preserved (printed QRs keep resolving)
and organizer passcodes preserved; owner keys are dropped (per-origin) so
imported events arrive claimable on the new domain:

```bash
bun run db:generate:pg                                                # bind client to Postgres
DATABASE_URL="<pooled>" DIRECT_URL="<direct>" bun scripts/migrate-to-postgres.ts
bun run db:generate                                                   # restore sqlite client for sandbox dev
```

The script reads SQLite read-only, refuses a non-empty target (unless
`--force`), and prints a per-table summary.

## Step 6 — Post-deploy smoke checklist (5 min)

- [ ] Landing renders; language switch EN↔ES
- [ ] Create event → join by code **from a phone**
- [ ] Check-in → pair round → submit + confirm a table
- [ ] Venue TV share screen auto-refreshes; round timer counts down
- [ ] CSV export opens in Excel with accented names intact (UTF-8 BOM)
- [ ] Set each event's **public base URL** to the Vercel domain (workspace →
      event settings) so venue QR codes / printouts point at production

## Free-tier caveats

- **Vercel Hobby** is non-commercial — move to Pro ($20/mo) when monetization starts.
- **Supabase Free** pauses after ~1 week of inactivity; regular club use keeps
  it warm. Upgrade if a pause ever lands mid-season.
- No other secrets exist: the app uses no auth provider, no AI SDK, no websockets.

## Usage instrumentation (R87)

The app counts anonymous, aggregate usage (no cookies, no IP, no PII) into two
tables (`UsageDaily`, `UsageOrganizer`) to power the monetization decision
gates. Two optional env vars control the operator surface:

- `USAGE_KEY` — enables `GET /api/usage?days=30` (send as `x-usage-key`).
  Unset, the endpoint 404s; client pings still count. Generate with
  `openssl rand -hex 24` and set it in Vercel → Settings → Environment
  Variables. Read the summary:
  `curl -s https://<domain>/api/usage?days=30 -H "x-usage-key: <key>"`
- `USAGE_SALT` — salt for the double-hashed organizer identity. Rotating it
  resets the organizer funnel only (daily counters are unaffected).

Counted metrics: event_created, round_paired (+ first-pairing roster-size
buckets), table_locked, judge_call_opened, csv_download (by language),
app_open, share_open, tv_mode_seconds (venue broadcast heartbeat),
csv_view_export, and per-organizer distinct active days.

> **Existing Supabase databases (provisioned before 2026-10-15):** the two
> usage tables are missing until you run the `2026-10-15 (R87)` block at the
> bottom of `scripts/supabase-init.sql` in the Supabase SQL Editor. Symptoms
> before provisioning: client pings silently fail (fail-open; Supabase logs
> `relation "public.UsageDaily" does not exist`, code 42P01) and
> `GET /api/usage` answers `503` with a provisioning note instead of a
> summary. The block only ADDS two empty tables — event data is untouched.
> Also make sure `USAGE_KEY` is actually set in Vercel (Production +
> Preview): with it unset the summary answers the same `404 not available`
> as a wrong key — that is the endpoint's deliberate cloaking, so there is
> no error pointing at the env var.

## Incident runbook — every DB endpoint 500s after a deploy

**Symptom:** pages render fine, but every database-backed API fails right
after a new deploy. `POST /api/auth/register` answers a JSON 500; unguarded
GETs like `GET /api/events` answer an empty-body 500. Real-world signature
(2026-12-22): `/api/events` → 500, `content-length: 0`; `/api/auth/register`
→ 500, 66-byte `{"ok":false,"error":"Could not create the account. Please
retry."}`.

**Why:** the deploy and the database have drifted apart. The new build
generates a Prisma client that SELECTs the newest columns (`Event.tier`,
`Event.organizerAccountId`) and queries the new table (`OrganizerAccount`);
a database provisioned before that deploy answers P2022/P2021 → 500.

**One request discriminates every known cause:**

```bash
curl -s https://<domain>/api/health | jq
```

- `"db": false` → database unreachable. Either the Supabase free-tier project
  paused (~1 week idle — restore it in the dashboard) or `DATABASE_URL` /
  `DIRECT_URL` are missing/wrong in Vercel env vars. `/api/health` answers
  503 `degraded`.
- `"db": true, "schema": false` → schema drift: the deploy shipped models the
  database lacks. Run the newest dated block at the bottom of
  `scripts/supabase-init.sql` in the Supabase SQL Editor (Option A) or
  `bun run db:push:pg` from a machine with the repo (Option B). The blocks
  only ADD tables/columns — existing event data is untouched. `/api/health`
  answers 503 `degraded` with `db:true, schema:false`.
- both true → check the Vercel function logs: the failing route now logs
  `[events:GET]` / `[auth:register]` with the raw Prisma error, and guarded
  routes answer JSON with a stable `code` (`DB_UNAVAILABLE`, `DB_SCHEMA_STALE`,
  `DB_ERROR`) instead of an empty body.

**Required block per deploy:** the 2026-12-21 block (Event.tier +
OrganizerAccount + Event.organizerAccountId) is required for every database
provisioned before the PROD-001/002/003 deploy — without it `/api/events` and
`/api/auth/register` 500 exactly like the incident above.

**Client-side behavior after the hardening:** guarded routes surface the
classified failure as `{ok:false, code:"DB_SCHEMA_STALE"|"DB_UNAVAILABLE"|"DB_ERROR"}`
so the UI can render an honest retry/state message instead of a generic
network error.
