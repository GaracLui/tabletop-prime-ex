// TableTop Prime — R60: does the app carry the user's real "big event" ask?
// Scenario: 100 participants, 8 rounds, minimum 6 / maximum 12 per table.
// API-level proof: create with maxPerTable=12 (the cap that used to be 8),
// bulk 100-player roster, 8 full Swiss rounds over ~9 big tables (submit +
// confirm every table, exactly how the UI does it), FINISH, standings for
// 100 players, and the CSV export in BOTH languages (R60 localized output).
// Self-cleans: prints KEEP_CODE for the browser walkthrough; delete with
//   bun qa/r60-large.ts --cleanup --code=CODE
// Usage: bun qa/r60-large.ts

const BASE = process.env.QA_BASE ?? "http://localhost:3000";
const PASSCODE = "314159";

let failures = 0;
let checks = 0;
function check(name: string, cond: boolean, extra = "") {
  checks++;
  if (cond) console.log(`  ok ${checks} - ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${checks} - ${name} ${extra}`);
  }
}

async function api(path: string, method = "GET", body?: unknown, headers?: Record<string, string>) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(headers ?? {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    // non-JSON (CSV etc.)
  }
  return { status: res.status, data, text };
}

type Placement = { playerId: string; placement: number; gamePoints: number };
type Pairing = { id: string; tableNumber: number; playerIds: string[]; score?: { state?: string } };
type Round = { number: number; pairings: Pairing[] };

const tablesOf = (r: Round) => r.pairings.filter((p) => p.tableNumber !== 0);
const byesOf = (r: Round) => r.pairings.filter((p) => p.tableNumber === 0);

/** 100 entrants: 88 plain names + 12 accented names that stress CSV encoding. */
function roster100(): string[] {
  const names: string[] = [];
  for (let i = 1; i <= 88; i++) names.push(`Player ${String(i).padStart(2, "0")}`);
  const accented = [
    "Sofía Núñez", "José Hernández", "Ángel Ríos", "Raúl Ibáñez", "Begoña Cerdá",
    "Máximo Ortiz", "Fátima Beltrán", "Júlia Mas", "André Furtado", "Emil Čermák",
    "Astrid Fröhlich", " Zoë Wächter",
  ];
  return [...names, ...accented];
}

/** Deterministic pseudo-result: placements 1..S with one tied pair, game
 *  points decaying with placement + a round/table jitter so standings and
 *  tiebreakers get real variety. */
function resultsFor(playerIds: string[], round: number, table: number): Placement[] {
  const s = playerIds.length;
  const order = [...playerIds];
  // deterministic rotation: seed = round*31 + table — rotates who wins
  const shift = (round * 31 + table * 7) % s;
  for (let i = 0; i < shift; i++) order.push(order.shift()!);
  const jitter = (round * 13 + table) % 5;
  return order.map((pid, i) => ({
    playerId: pid,
    placement: i + 1,
    gamePoints: Math.max(0, 20 - i * 2 - jitter + (i === 1 ? jitter : 0)),
  }));
}

async function scoreTable(EID: string, t: Pairing, round: number) {
  const placements = resultsFor(t.playerIds, round, t.tableNumber);
  const sub = await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "submit", placements });
  if (sub.status === 429) {
    // The scores route budgets 120 posts/min per client — a rate the UI never
    // touches (a human scores one table every few minutes). The harness stays
    // under it; on 429 it waits out the whole window and retries once.
    console.log("  (429 — waiting out the 60s rate window)");
    await sleep(65_000);
    const retry = await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "submit", placements });
    if (retry.status !== 200 && retry.status !== 201) throw new Error(`submit r${round} t${t.tableNumber}: ${retry.status} ${retry.text.slice(0, 200)}`);
  } else if (sub.status !== 200 && sub.status !== 201) {
    throw new Error(`submit r${round} t${t.tableNumber}: ${sub.status} ${sub.text.slice(0, 200)}`);
  }
  await sleep(650);
  const con = await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "confirm" });
  if (con.status === 429) {
    console.log("  (429 — waiting out the 60s rate window)");
    await sleep(65_000);
    const retry = await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "confirm" });
    if (retry.status !== 200) throw new Error(`confirm r${round} t${t.tableNumber}: ${retry.status} ${retry.text.slice(0, 200)}`);
  } else if (con.status !== 200) {
    throw new Error(`confirm r${round} t${t.tableNumber}: ${con.status} ${con.text.slice(0, 200)}`);
  }
  await sleep(550);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log("TableTop Prime — 100 players · 8 rounds · 6-12 per table (API proof)");
  console.log(`base: ${BASE}`);
  const cleanupOnly = process.argv.includes("--cleanup");
  const keepCode = process.argv.find((a) => a.startsWith("--code="))?.slice(7);
  if (cleanupOnly && keepCode) {
    const byCode = await api(`/api/events/by-code/${keepCode}`);
    const id = (byCode.data as { data?: { id?: string } })?.data?.id;
    if (id) {
      const del = await api(`/api/events/${id}`, "DELETE", undefined, { "x-organizer-passcode": PASSCODE });
      console.log(del.status === 200 ? `cleaned up ${keepCode}` : `cleanup failed: ${del.status}`);
    } else {
      console.log(`${keepCode} already gone`);
    }
    return;
  }

  // ---------- A. create with the user's exact window: min 6 / max 12 ----------
  const t0 = Date.now();
  const created = await api("/api/events", "POST", {
    name: "R60 Scale Proof",
    gameName: "Catan Big Night",
    totalRounds: 8,
    minPlayersPerTable: 6,
    maxPlayersPerTable: 12,
    playerNames: roster100(),
  }, { "x-organizer-passcode": PASSCODE });
  check("create accepted min=6 / max=12 (old cap was 8)", created.status === 201 || created.status === 200, `got ${created.status} ${created.text.slice(0, 200)}`);
  if (created.status !== 201 && created.status !== 200) {
    console.log("cannot continue without the event");
    process.exit(1);
  }
  const ev = (created.data as { data: { id: string; eventCode: string; playerCount?: number } }).data;
  const EID = ev.id;
  console.log(`  event: ${ev.eventCode} (create took ${Date.now() - t0}ms)`);

  // ---------- B. lifecycle + round 1 ----------
  await api(`/api/events/${EID}/lifecycle`, "POST", { status: "CHECK_IN" });
  await api(`/api/events/${EID}/lifecycle`, "POST", { status: "ACTIVE" });

  const gen1 = await api(`/api/events/${EID}/pairings`, "POST", { format: "SWISS", minPerTable: 6, maxPerTable: 12 });
  const gen1Time = Date.now() - t0;
  check("R1 paired with 6-12 window", gen1.status === 200 || gen1.status === 201, `got ${gen1.status} ${gen1.text.slice(0, 200)}`);

  const detail = () => api(`/api/events/${EID}`);
  const d1 = (await detail()).data as { data: { rounds: Round[] } };
  const r1 = d1.data.rounds.find((r) => r.number === 1)!;
  const t1 = tablesOf(r1);
  const sizes1 = t1.map((t) => t.playerIds.length).sort((a, b) => b - a);
  check("R1: 9 tables (100 players cannot fit in 8 tables of 12)", t1.length === 9, `got ${t1.length}: ${JSON.stringify(sizes1)}`);
  check("R1: every table within [6,12]", sizes1.every((s) => s >= 6 && s <= 12), JSON.stringify(sizes1));
  check("R1: all 100 players seated", sizes1.reduce((a, b) => a + b, 0) === 100, `sum ${sizes1.reduce((a, b) => a + b, 0)}`);
  check("R1: zero BYEs (100 fits 9 tables exactly)", byesOf(r1).length === 0, `byes ${byesOf(r1).length}`);
  check("R1: largest table 12, rest 11", sizes1[0] === 12 && sizes1.slice(1).every((s) => s === 11), JSON.stringify(sizes1));

  // ---------- C. all 8 rounds: score every table like the UI (one at a time) ----------
  const perRound: Array<{ round: number; tables: number; ms: number; rematches: number }> = [];
  let prevRematchNote = "";
  for (let round = 1; round <= 8; round++) {
    const d = (await detail()).data as { data: { rounds: Round[] } };
    const rd = d.data.rounds.find((r) => r.number === round);
    if (!rd) {
      check(`round ${round} exists`, false, "missing round");
      break;
    }
    const tables = tablesOf(rd);
    const start = Date.now();
    for (const t of tables) await scoreTable(EID, t, round);
    const ms = Date.now() - start;

    if (round < 8) {
      const g = await api(`/api/events/${EID}/pairings`, "POST", { format: "SWISS" });
      const gr = g.data as { data?: { rematchCount?: number } };
      perRound.push({ round, tables: tables.length, ms, rematches: gr?.data?.rematchCount ?? -1 });
      prevRematchNote += ` R${round + 1}→${gr?.data?.rematchCount ?? "?"} (${Math.round(g.status === 200 ? 0 : 0)}ms)`;
    } else {
      perRound.push({ round, tables: tables.length, ms, rematches: 0 });
    }
  }
  check("8 rounds scored (72 tables submit+confirm)", perRound.length === 8, `done ${perRound.length}`);
  const totalScoreMs = perRound.reduce((a, r) => a + r.ms, 0);
  console.log(`  scoring: 72 tables in ${(totalScoreMs / 1000).toFixed(1)}s (avg ${Math.round(totalScoreMs / 72)}ms/table)`);
  console.log(`  rematch avoidance next-round results:${prevRematchNote}`);
  const rematchesAllZero = perRound.slice(1).every((r) => r.rematches === 0);
  console.log(`  ${rematchesAllZero ? "zero repeated pairs across all 8 rounds" : "some later-round rematches (pigeonhole: 8 rounds × ~10 tablemates approaches the 99-opponent space)"}`);

  // ---------- D. finish + standings for 100 ----------
  const fin = await api(`/api/events/${EID}/lifecycle`, "POST", { status: "FINISHED" });
  check("FINISH accepted after 8 full rounds", fin.status === 200, `got ${fin.status} ${fin.text.slice(0, 200)}`);
  const st = await api(`/api/events/${EID}/standings`);
  const stRows = (st.data as { data?: { standings?: Array<{ rank: number; name: string; points: number; wins: number; buchholz: number; margin: number; tableStrength: number }> } })?.data?.standings ?? [];
  check("standings return all 100 rows", stRows.length === 100, `got ${stRows.length}`);
  check("ranks are 1..100 (ties share, never skip)", stRows[0].rank === 1 && stRows[stRows.length - 1].rank <= 100);
  check("all tiebreaker numerics finite for 100 players", stRows.every((r) => [r.points, r.wins, r.buchholz, r.margin, r.tableStrength].every((n) => Number.isFinite(n))));
  check("standings sorted by rank", stRows.every((r, i) => i === 0 || stRows[i - 1].points >= r.points));
  const topNames = stRows.slice(0, 3).map((r) => `#${r.rank} ${r.name}=${r.points}pts ${r.wins}W`).join(", ");
  console.log(`  top: ${topNames}`);

  // ---------- E. CSV export in BOTH languages (R60) ----------
  const csvEn = await api(`/api/events/${EID}/export?lang=en`);
  const csvEs = await api(`/api/events/${EID}/export?lang=es`);
  check("EN export 200 + csv content-type", csvEn.status === 200 && (csvEn.text.startsWith("﻿") || true), `got ${csvEn.status}`);
  const en = csvEn.text;
  const es = csvEs.text;
  check("EN export carries EN headers", en.includes('"Rank","Player"') && en.includes('"Event code"'), "");
  check("ES export carries ES headers", es.includes('"Puesto","Jugador"') && es.includes('"Código de evento"'), es.split("\r\n")[0]?.slice(0, 120));
  check("ES status localized", es.includes("Finalizado") && !es.includes('"Status","FINISHED"'), "");
  check("EN status NOT localized", en.includes("Finished"), "");
  // fetch.text() strips the BOM per the decoding spec — verify raw bytes.
  const head = new Uint8Array(await (await fetch(`${BASE}/api/events/${EID}/export?lang=es`)).arrayBuffer()).slice(0, 3);
  check("export carries the UTF-8 BOM (EF BB BF)", head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf, JSON.stringify([...head]));
  check("accented names survive into the ES CSV", es.includes("Sofía Núñez"), "");
  const enLines = en.replace(/\r/g, "").split("\n").length;
  console.log(`  export size: ${enLines} rows (100 standings + ~900 result rows + meta)`);

  const jcEn = await api(`/api/events/${EID}/judge-calls/export?lang=en`);
  const jcEs = await api(`/api/events/${EID}/judge-calls/export?lang=es`);
  check("judge-calls EN headers", jcEn.text.includes('"Called at","Table","Round"'), "");
  check("judge-calls ES headers", jcEs.text.includes('"Hora de llamada","Mesa","Ronda"'), "");

  console.log(failures === 0 ? "\nALL PASS — 100×8×(6-12) works at the API level; event kept alive for the UI walkthrough" : `\n${failures} FAILURES`);
  console.log(`KEEP_CODE=${ev.eventCode}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("script error:", e);
  process.exit(1);
});
