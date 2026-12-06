// TableTop Prime — R59: does a strict 1v1 (2-player-table) event work?
// API-level proof: create min=2/max=2 Swiss events, exercise pairing,
// BYE rotation, rematch avoidance, the submit→confirm score flow and
// standings with 2-player placements. Odd count (5) → one BYE per round;
// even count (4) → zero BYEs. Self-cleans (deletes its events).
// Usage: bun qa/r59-1v1.ts   (leaves ONE event alive for the UI walkthrough,
// prints its code; delete it with the printed curl or re-run with --cleanup)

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
    // non-JSON
  }
  return { status: res.status, data, text };
}

type Placement = { playerId: string; placement: number; gamePoints: number };
type Pairing = { id: string; tableNumber: number; playerIds: string[]; score?: { state?: string } };

function tablesOf(round: { pairings: Pairing[] }) {
  return round.pairings.filter((p) => p.tableNumber !== 0);
}
function byesOf(round: { pairings: Pairing[] }) {
  return round.pairings.filter((p) => p.tableNumber === 0);
}
function byePlayers(round: { pairings: Pairing[] }) {
  return byesOf(round).flatMap((p) => p.playerIds);
}

/** Submit+confirm a table: winner placement 1, loser 2, decreasing game pts. */
async function scoreTable(EID: string, t: Pairing, winnerGamePts = 3) {
  const placements: Placement[] = t.playerIds.map((pid, i) => ({
    playerId: pid,
    placement: i + 1,
    gamePoints: i === 0 ? winnerGamePts : 0,
  }));
  const sub = await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "submit", placements });
  if (sub.status !== 200 && sub.status !== 201) throw new Error(`submit failed: ${sub.status} ${sub.text.slice(0, 160)}`);
  const con = await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "confirm" });
  if (con.status !== 200) throw new Error(`confirm failed: ${con.status} ${con.text.slice(0, 160)}`);
}

function repeatedPairs(prev: Pairing[][], next: Pairing[]): string[] {
  const seen = new Set<string>();
  const reps: string[] = [];
  for (const round of prev) {
    for (const t of round) {
      const ids = [...t.playerIds].sort().join("|");
      seen.add(ids);
    }
  }
  for (const t of next) {
    const ids = [...t.playerIds].sort().join("|");
    if (seen.has(ids)) reps.push(ids);
  }
  return reps;
}

async function main() {
  console.log("TableTop Prime — 1v1 (tables of 2) API proof");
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

  // ---------- A. odd count: 5 players, strict 1v1 → 2 tables + 1 BYE/round ----------
  const created = await api("/api/events", "POST", {
    name: "R59 1v1 Proof",
    gameName: "Duel",
    totalRounds: 2,
    minPlayersPerTable: 2,
    maxPlayersPerTable: 2,
    playerNames: ["Ada", "Bai", "Cyn", "Dov", "Eli"],
  }, { "x-organizer-passcode": PASSCODE });
  check("create 1v1 event (min 2 / max 2) accepted", created.status === 201 || created.status === 200, `got ${created.status} ${created.text.slice(0, 160)}`);
  const ev = (created.data as { data: { id: string; eventCode: string } }).data;
  const EID = ev.id;
  console.log(`  event: ${ev.eventCode} (${EID})`);

  // roster ships pre-checked-in; move DRAFT → CHECK_IN → ACTIVE before pairing
  const ci = await api(`/api/events/${EID}/lifecycle`, "POST", { status: "CHECK_IN" });
  check("→CHECK_IN ok", ci.status === 200, `got ${ci.status}`);
  const act = await api(`/api/events/${EID}/lifecycle`, "POST", { status: "ACTIVE" });
  check("→ACTIVE ok", act.status === 200, `got ${act.status}`);

  const gen1 = await api(`/api/events/${EID}/pairings`, "POST", { format: "SWISS" });
  check("R1 pairings generated", gen1.status === 200 || gen1.status === 201, `got ${gen1.status}`);
  const ev1 = (await api(`/api/events/${EID}`)).data as { data: { rounds: Array<{ number: number; pairings: Pairing[]; status: string }> } };
  const r1 = ev1.data.rounds.find((r) => r.number === 1)!;
  const t1 = tablesOf(r1);
  const bye1 = byePlayers(r1);
  check("R1: exactly 2 real tables", t1.length === 2, `got ${t1.length}`);
  check("R1: every table seats exactly 2 (strict 1v1)", t1.every((t) => t.playerIds.length === 2));
  check("R1: odd player out on BYE", bye1.length === 1, `got ${JSON.stringify(bye1)}`);
  check("R1: 4 seated + 1 BYE covers all 5", t1.reduce((n, t) => n + t.playerIds.length, 0) + bye1.length === 5);

  await Promise.all(t1.map((t) => scoreTable(EID, t)));
  const r1status = (await api(`/api/events/${EID}`)).data as { data: { rounds: Array<{ number: number; pairings: Pairing[] }> } };
  check("R1: all tables LOCKED after submit+confirm", tablesOf(r1status.data.rounds.find((r) => r.number === 1)!).every((t) => t.score?.state === "LOCKED"));

  // ---------- B. round 2: BYE rotation + rematch avoidance ----------
  const gen2 = await api(`/api/events/${EID}/pairings`, "POST", { format: "SWISS" });
  check("R2 pairings generated", gen2.status === 200 || gen2.status === 201, `got ${gen2.status}`);
  const ev2 = (await api(`/api/events/${EID}`)).data as { data: { rounds: Array<{ number: number; pairings: Pairing[] }> } };
  const r2 = ev2.data.rounds.find((r) => r.number === 2)!;
  const t2 = tablesOf(r2);
  const bye2 = byePlayers(r2);
  check("R2: 2 tables of exactly 2", t2.length === 2 && t2.every((t) => t.playerIds.length === 2));
  check("R2: BYE rotates to a different player", bye2.length === 1 && bye2[0] !== bye1[0], `R1 bye ${bye1[0]} vs R2 bye ${bye2[0] ?? "none"}`);
  const reps = repeatedPairs([t1], t2);
  check("R2: zero repeated pairs (rematch avoidance holds at 1v1)", reps.length === 0, `repeats: ${JSON.stringify(reps)}`);

  await Promise.all(t2.map((t) => scoreTable(EID, t)));
  const fin = await api(`/api/events/${EID}/lifecycle`, "POST", { status: "FINISHED" });
  check("FINISH accepted with 2-player tables", fin.status === 200, `got ${fin.status} ${fin.text.slice(0, 160)}`);

  // standings: winners (placement 1, both rounds) must outrank losers
  const st = await api(`/api/events/${EID}/standings`);
  const rows = (st.data as { data: { standings: Array<{ name: string; rank: number; wins: number; tablePoints: number }> } }).data.standings;
  check("standings computed for 5 players", rows.length === 5, `got ${rows.length}`);
  check("standings tablePoints finite", rows.every((r) => Number.isFinite(r.tablePoints)));
  check("double winner ranks 1st", rows[0].rank === 1 && rows[0].wins === 2, JSON.stringify(rows[0]));
  check("no winless player above a winner", rows.findIndex((r) => r.wins === 0) > rows.findIndex((r) => r.wins === 2));
  console.log("  standings:", rows.map((r) => `#${r.rank} ${r.name}=${r.tablePoints}`).join(", "));

  // ---------- C. even count: 4 players → zero BYEs, perfect duels ----------
  const created4 = await api("/api/events", "POST", {
    name: "R59 1v1 Even",
    gameName: "Duel",
    totalRounds: 1,
    minPlayersPerTable: 2,
    maxPlayersPerTable: 2,
    playerNames: ["Ann", "Ben", "Cy", "Dee"],
  }, { "x-organizer-passcode": PASSCODE });
  const ev4 = (created4.data as { data: { id: string } }).data;
  await api(`/api/events/${ev4.id}/lifecycle`, "POST", { status: "CHECK_IN" });
  await api(`/api/events/${ev4.id}/lifecycle`, "POST", { status: "ACTIVE" });
  await api(`/api/events/${ev4.id}/pairings`, "POST", { format: "SWISS" });
  const ev4d = (await api(`/api/events/${ev4.id}`)).data as { data: { rounds: Array<{ pairings: Pairing[] }> } };
  const t4 = tablesOf(ev4d.data.rounds[0]);
  check("4-player 1v1: 2 tables of 2, zero BYEs", t4.length === 2 && t4.every((t) => t.playerIds.length === 2) && byesOf(ev4d.data.rounds[0]).length === 0);
  const del4 = await api(`/api/events/${ev4.id}`, "DELETE", undefined, { "x-organizer-passcode": PASSCODE });
  check("even-count event deleted (self-clean)", del4.status === 200);

  console.log(failures === 0 ? "\nALL PASS — 1v1 works at the API level; event kept alive for UI walkthrough" : `\n${failures} FAILURES`);
  console.log(`KEEP_CODE=${ev.eventCode}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("script error:", e);
  process.exit(1);
});
