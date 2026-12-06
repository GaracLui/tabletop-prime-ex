#!/usr/bin/env bun
// R95 — priority #2 "close the feedback loop", operator side: a one-command
// monthly usage report against the aggregate /api/usage endpoint (R87).
//
// Usage:
//   bun scripts/usage-report.mjs                                # localhost, 30 days
//   bun scripts/usage-report.mjs --base https://www.tabletopprime.com --days 30
//   bun scripts/usage-report.mjs --key <USAGE_KEY>              # else $USAGE_KEY
//
// The key never appears in output. Exit 0 on success, 1 with a plain-language
// reason on 404 (wrong key) / 503 (store not provisioned) / network errors.
//
// Reading rhythm: glancing at this monthly answers "is anyone using the tool
// besides my club?" — the >32-player line is the future Pro-upgrade signal
// (see the R61 strategy round).

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const base = (arg("base", process.env.QA_BASE ?? "http://localhost:3000")).replace(/\/$/, "");
const key = arg("key", process.env.USAGE_KEY ?? "");
const days = Math.min(120, Math.max(1, Number(arg("days", "30")) || 30));

if (!key) {
  console.error("No USAGE_KEY: pass --key or set the USAGE_KEY env var.");
  process.exit(1);
}

let res, payload;
try {
  res = await fetch(`${base}/api/usage?days=${days}`, {
    headers: { "x-usage-key": key, Accept: "application/json" },
  });
  payload = await res.json();
} catch (e) {
  console.error(`Could not reach ${base}: ${e?.message ?? e}`);
  process.exit(1);
}

if (res.status === 404) {
  console.error("404 — wrong or missing USAGE_KEY (the endpoint hides behind a fake 404 by design).");
  process.exit(1);
}
if (res.status === 503) {
  console.error(`503 — ${payload?.note ?? "usage store unavailable"}`);
  process.exit(1);
}
if (!res.ok) {
  console.error(`HTTP ${res.status} — unexpected response.`);
  process.exit(1);
}

const s = payload.data;
const fmt = (n) => new Intl.NumberFormat("en").format(n ?? 0);

console.log(`\nTableTop Prime — usage report`);
console.log(`window: last ${s.window.days} days (${s.window.since} → ${s.window.until} ${s.window.tz})`);
console.log(`origin: ${base}\n`);

console.log("── Funnel (all time in window) ─────────────────");
const rows = [
  ["Events created", s.totals.event_created],
  ["Rounds paired", s.totals.round_paired],
  ["Tables score-confirmed", s.totals.table_locked],
  ["Judge calls opened", s.totals.judge_call_opened],
  ["App opens", s.totals.app_open],
  ["Venue screens opened", s.totals.share_open],
  ["TV mode minutes", Math.round(s.totals.tv_mode_seconds / 60)],
  ["CSV exports", s.totals.csv_view_export],
  ["Free-cap breaches", s.totals.player_cap_breach],
];
const width = Math.max(...rows.map(([l]) => l.length));
for (const [label, n] of rows) console.log(`  ${label.padEnd(width)}  ${fmt(n)}`);
const csvTotal = s.totals.csv_en + s.totals.csv_es;
if (csvTotal > 0) {
  const esPct = Math.round((s.totals.csv_es / csvTotal) * 100);
  console.log(`  ${"CSV language split".padEnd(width)}  EN ${fmt(s.totals.csv_en)} / ES ${fmt(s.totals.csv_es)} (${esPct}% es)`);
}

// Pair-size distribution — how full the tables actually run.
const buckets = Object.entries(s.totals.buckets ?? {}).sort(
  (a, b) => Number(a[0].replace("pair_bucket_", "")) - Number(b[0].replace("pair_bucket_", ""))
);
if (buckets.length > 0) {
  console.log("\n── Table sizes paired ──────────────────────────");
  for (const [bucket, n] of buckets) {
    const size = bucket.replace("pair_bucket_", "");
    console.log(`  ${size.padEnd(width)}p  ${fmt(n)}`);
  }
}

console.log("\n── Organizers (hashed, no identities) ──────────");
console.log(`  active in window      ${fmt(s.organizers.activeInWindow)}`);
console.log(`  new in window         ${fmt(s.organizers.newInWindow)}`);
console.log(`  recurring (8+ days)   ${fmt(s.organizers.recurring)}`);
console.log(`  returning proxy       ${fmt(s.organizers.returningProxy)}`);

console.log("\n── Events ──────────────────────────────────────");
console.log(`  total all-time        ${fmt(s.events.total)}`);
console.log(`  created in window     ${fmt(s.events.createdInWindow)}`);
console.log(`  distinct creators     ${fmt(s.events.distinctCreatorsInWindow)}`);
console.log(`  max players all-time  ${fmt(s.events.maxPlayersAllTime)}`);
console.log(
  `  >32 players (Pro sig) ${fmt(s.events.over32AllTime)} all-time, ${fmt(s.events.over32CreatedInWindow)} in window`
);

// 7-day momentum from the daily series.
const daily = s.daily ?? [];
const sum = (rowsArr, field) => rowsArr.reduce((a, r) => a + (r[field] ?? 0), 0);
const last7 = daily.slice(-7);
const prev7 = daily.slice(-14, -7);
if (prev7.length > 0) {
  console.log("\n── Momentum (last 7d vs previous 7d) ───────────");
  for (const field of ["event_created", "app_open", "table_locked"]) {
    const a = sum(last7, field);
    const b = sum(prev7, field);
    const delta = b === 0 ? (a === 0 ? "±0" : "new") : `${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}%`;
    console.log(`  ${field.padEnd(width)}  ${fmt(a)} vs ${fmt(b)}  (${delta})`);
  }
}

console.log("");
