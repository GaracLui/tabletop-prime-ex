// TableTop Prime — groups/pools ("llaves") QA (R71).
// Verifies the R71 promise end-to-end: players sharing a label seat ONLY
// against each other, and each pool gets its OWN ranked podium (1st, 2nd, 3rd
// within the label). Ungrouped behavior stays untouched (battery 29 still
// covers that path). Cleans up its event; user data is never touched.
//
// R73 adds a pure-engine section: sequential ("fill tables straight down the
// standings") pairing must never seat past a DIFFERENT standing — swaps stay
// inside shared ranks (tied players), so tables always match the board.
//
// Usage: `bun qa/qa-groups.ts` (QA_BASE defaults to http://localhost:3000).

import { assignGroupTables, assignTables, buildHistory } from "../src/lib/tournament/engine";
import { computeStandings } from "../src/lib/tournament/scoring";
import { DEFAULT_SCORING_RULES, type Placement } from "../src/lib/tournament/types";

const BASE = process.env.QA_BASE ?? "http://localhost:3000";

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
    /* non-JSON */
  }
  return { status: res.status, data, text };
}

interface Player {
  id: string;
  name: string;
  group: string | null;
  checkedIn: boolean;
  dropped: boolean;
}
interface Row {
  playerId: string;
  name: string;
  rank: number;
  points: number;
  roundsPlayed: number;
}

/**
 * R73 — pure-engine invariant (no API): the sequential method's swap search
 * is bounded by SHARED RANK, not shared points.
 *
 * Scenario: 8 players, one locked round. p3 and p4 land on 10 points each —
 * same score, but gamePoints orders them (ranks 4 vs 5, no T- badge). Round-2
 * history makes swapping them STRICTLY profitable (6 → 4 rematch pairs), so
 * the old points-only rule would visibly break the straight fill. The rank
 * rule must refuse the swap and keep every table identical to the standings
 * chunks. p7/p8 stay a true tie (T-7) — the interchangeable kind.
 */
function engineChecks() {
  console.log("— R73 engine invariant: sequential fill = straight standings —");
  const names: Record<string, string> = {
    p1: "Ana", p2: "Beto", p3: "Caro", p4: "Dani", p5: "Eva", p6: "Fede", p7: "Gabo", p8: "Hana",
  };
  const players = Object.entries(names).map(([id, name]) => ({ id, name }));
  // Round 1: X = [p1,p2,p3,p7], Y = [p4,p5,p6,p8]. Results below yield
  // standings p1 17 · p2 12 · p5 11 · p3 10 (8gp) · p4 10 (7gp) · p6 3 ·
  // p7 1 · p8 1 (T-7).
  const results: Array<{ table: string[]; rows: Array<[string, number, number]> }> = [
    { table: ["p1", "p2", "p3", "p7"], rows: [["p1", 1, 12], ["p2", 2, 9], ["p3", 3, 8], ["p7", 4, 0]] },
    { table: ["p4", "p5", "p6", "p8"], rows: [["p5", 1, 6], ["p4", 2, 7], ["p6", 3, 1], ["p8", 4, 0]] },
  ];
  const placements: Placement[] = results.flatMap(({ rows }) =>
    rows.map(([playerId, placement, gamePoints]) => ({ playerId, placement, gamePoints, bonus: 0 }))
  );
  const rules = DEFAULT_SCORING_RULES;
  const standings = computeStandings(players, [{ state: "LOCKED", placements, byeMode: "fixed" }], rules);
  const order = standings.map((s) => s.playerId);
  const p3 = standings.find((s) => s.playerId === "p3")!;
  const p4 = standings.find((s) => s.playerId === "p4")!;
  const p7 = standings.find((s) => s.playerId === "p7")!;
  const p8 = standings.find((s) => s.playerId === "p8")!;
  check("scenario: p3/p4 same points, different ranks", p3.points === 10 && p4.points === 10 && p4.rank === p3.rank + 1 && !p3.tied && !p4.tied, `ranks ${p3.rank}/${p4.rank}`);
  check("scenario: p7/p8 truly tied", p7.tied && p8.tied && p7.rank === p8.rank);

  const history = buildHistory([
    { playerIds: ["p1", "p2", "p3", "p7"] },
    { playerIds: ["p4", "p5", "p6", "p8"] },
  ]);
  const base = {
    playerIds: order,
    roundNumber: 2,
    format: "SWISS" as const,
    minPerTable: 4,
    maxPerTable: 4,
    standingsOrder: order,
    standingsPoints: Object.fromEntries(standings.map((s) => [s.playerId, s.points])),
    pairingMethod: "sequential" as const,
    history,
    seed: "qa-r73",
  };

  // NEW behavior: ranks passed → the profitable cross-rank swap is refused.
  const ranked = assignTables({ ...base, standingsRank: Object.fromEntries(standings.map((s) => [s.playerId, s.rank])) });
  const flat = ranked.tables.flatMap((t) => t.playerIds);
  check("tables = straight chunks of the standings", JSON.stringify(flat) === JSON.stringify(order), JSON.stringify(flat));
  check("no swap crossed a rank boundary (rematches kept)", ranked.rematchCount === 6, `got ${ranked.rematchCount}`);
  check("each table is one contiguous standings slice", ranked.tables.every((t, i) => {
    const chunk = order.slice(i * 4, i * 4 + 4);
    return JSON.stringify([...t.playerIds].sort()) === JSON.stringify([...chunk].sort());
  }));

  // Contrast: the PRE-R73 rule (swaps bounded by equal POINTS only) is
  // reproduced by passing points as the rank map — the profitable p3↔p4 swap
  // fires and the tables visibly leave the standings order. This documents
  // exactly the behavior the shared-rank rule gives up.
  const legacy = assignTables({ ...base, standingsRank: base.standingsPoints });
  check("points-only rule still optimizes rematches", legacy.rematchCount === 4, `got ${legacy.rematchCount}`);
  check("points-only rule crosses the rank boundary", JSON.stringify(legacy.tables.flatMap((t) => t.playerIds)) !== JSON.stringify(order));

  // Pools: the rank map is filtered per pool — the invariant holds inside
  // each label, and table numbering stays continuous.
  const groupOf: Record<string, string> = { p1: "A", p2: "A", p5: "A", p3: "A", p4: "B", p6: "B", p7: "B", p8: "B" };
  const pooled = assignGroupTables({
    ...base,
    groupBy: groupOf,
    standingsRank: Object.fromEntries(standings.map((s) => [s.playerId, s.rank])),
  });
  const flatPooled = pooled.tables.flatMap((t) => t.playerIds);
  check("pooled tables keep each pool's chunk", JSON.stringify(flatPooled) === JSON.stringify(order), JSON.stringify(flatPooled));
  check("pooled tables never mix labels", pooled.tables.every((t) => new Set(t.playerIds.map((id) => groupOf[id])).size === 1));
  check("pooled numbering continuous 1..n", pooled.tables.map((t) => t.tableNumber).join(",") === "1,2");
}

async function main() {
  console.log("TableTop Prime — groups/pools QA (R71)");
  engineChecks();

  const created = await api("/api/events", "POST", {
    name: "R71 Groups QA",
    gameName: "Groups Game",
    totalRounds: 2,
    minPlayersPerTable: 3,
    maxPlayersPerTable: 4,
  });
  check("create event ok", created.status === 201 || created.status === 200, `got ${created.status} ${created.text.slice(0, 160)}`);
  const ev = (created.data as { data: { id: string; eventCode: string } }).data;
  const EID = ev.id;

  try {
    // ---------- roster with pools ----------
    const addA = await api(`/api/events/${EID}/players`, "POST", {
      names: ["A1 Ana", "A2 Bruno", "A3 Carla", "A4 Diego", "A5 Elena", "A6 Felipe"],
      group: "A",
    });
    check("bulk add group A ok", addA.status === 201, `got ${addA.status} ${addA.text.slice(0, 160)}`);
    const addB = await api(`/api/events/${EID}/players`, "POST", {
      names: ["B1 Gaby", "B2 Hugo", "B3 Ines", "B4 Jonas"],
      group: "B",
    });
    check("bulk add group B ok", addB.status === 201, `got ${addB.status}`);

    const detail = (await api(`/api/events/${EID}`)).data as { data: { players: Player[] } };
    const players = detail.data.players;
    check("roster has 10 players", players.length === 10);
    check("A players carry label A", players.filter((p) => p.name.startsWith("A")).every((p) => p.group === "A"));
    check("B players carry label B", players.filter((p) => p.name.startsWith("B")).every((p) => p.group === "B"));

    // Rename dialog path: PATCH moves a player between pools.
    const a1 = players.find((p) => p.name === "A1 Ana")!;
    const move = await api(`/api/events/${EID}/players/${a1.id}`, "PATCH", { group: "B" });
    check("PATCH moves player to B", move.status === 200 && (move.data as { data: Player }).data.group === "B");
    const back = await api(`/api/events/${EID}/players/${a1.id}`, "PATCH", { group: "A" });
    check("PATCH moves player back to A", back.status === 200 && (back.data as { data: Player }).data.group === "A");

    // ---------- R72 auto-split endpoint ----------
    // Five late arrivals, then auto-distribute: label mismatch → 422; the
    // ungrouped scope fills only the open pool; snake balances counts.
    const late = await api(`/api/events/${EID}/players`, "POST", {
      names: ["L1 Mora", "L2 Nico", "L3 Olivia", "L4 Paz", "L5 Quinn"],
    });
    check("bulk add ungrouped ok", late.status === 201, `got ${late.status}`);

    const mismatch = await api(`/api/events/${EID}/groups/assign`, "POST", {
      pools: 2, mode: "snake", scope: "ungrouped", labels: ["C", "D", "E"],
    });
    check("label-count mismatch → 422", mismatch.status === 422, `got ${mismatch.status}`);

    const autoC = await api(`/api/events/${EID}/groups/assign`, "POST", {
      pools: 2, mode: "snake", scope: "ungrouped", labels: ["C", "D"],
    });
    const autoCData = (autoC.data as { data?: { updated: number; pools: Array<{ label: string; count: number }> } }).data;
    check("auto-split ungrouped ok", autoC.status === 200, `got ${autoC.status} ${autoC.text.slice(0, 160)}`);
    check("auto-split tags exactly 5", autoCData?.updated === 5, JSON.stringify(autoCData));
    check("snake balance 3/2",
      autoCData?.pools[0]?.label === "C" && autoCData?.pools[0]?.count === 3 &&
      autoCData?.pools[1]?.label === "D" && autoCData?.pools[1]?.count === 2,
      JSON.stringify(autoCData?.pools));

    const reAll = await api(`/api/events/${EID}/groups/assign`, "POST", {
      pools: 2, mode: "snake", scope: "all", labels: ["A", "B"],
    });
    const reAllData = (reAll.data as { data?: { updated: number; pools: Array<{ label: string; count: number }> } }).data;
    check("auto-split re-balance all ok", reAll.status === 200, `got ${reAll.status}`);
    // Balanced ±1 across the roster (the snake's leftover lands on the last
    // row, so either pool may take the extra — assert the balance property,
    // not a fixed order).
    const rePools = reAllData?.pools ?? [];
    check("re-balance covers 15, balanced ±1",
      reAllData?.updated === 15 && rePools.length === 2 &&
      rePools[0].count + rePools[1].count === 15 &&
      Math.abs(rePools[0].count - rePools[1].count) <= 1,
      JSON.stringify(reAllData?.pools));
    // Restore the R71 roster the rest of the suite expects: drop the five
    // late arrivals (leaving them ungrouped would create an open pool ""
    // that changes every downstream count assertion).
    const detail2 = (await api(`/api/events/${EID}`)).data as { data: { players: Player[] } };
    for (const p of detail2.data.players) {
      if (p.name.startsWith("L")) {
        await api(`/api/events/${EID}/players/${p.id}`, "DELETE");
      } else {
        const want = p.name.startsWith("A") ? "A" : "B";
        await api(`/api/events/${EID}/players/${p.id}`, "PATCH", { group: want });
      }
    }
    const restored = (await api(`/api/events/${EID}`)).data as { data: { players: Player[] } };
    check("roster restored for the rest of the suite",
      restored.data.players.filter((p) => p.name.startsWith("A")).every((p) => p.group === "A") &&
      restored.data.players.filter((p) => p.name.startsWith("B")).every((p) => p.group === "B"));

    // ---------- lifecycle + pairing ----------
    await api(`/api/events/${EID}/lifecycle`, "POST", { status: "CHECK_IN" });
    const active = await api(`/api/events/${EID}/lifecycle`, "POST", { status: "ACTIVE" });
    check("→ACTIVE ok", active.status === 200);

    const pair = await api(`/api/events/${EID}/pairings`, "POST", { format: "SWISS" });
    check("pair round 1 ok", pair.status === 200 || pair.status === 201, `got ${pair.status} ${pair.text.slice(0, 200)}`);

    const ev2 = (await api(`/api/events/${EID}`)).data as {
      data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
    };
    const r1 = ev2.data.rounds[0];
    const tables = r1.pairings.filter((p) => p.tableNumber !== 0);
    const byes = r1.pairings.filter((p) => p.tableNumber === 0);
    const byId = new Map(players.map((p) => [p.id, p]));
    const groupOf = (id: string) => byId.get(id)?.group ?? "";

    // THE INVARIANT: no table mixes pools. Every seat of a table shares one label.
    const mixed = tables.filter((t) => new Set(t.playerIds.map(groupOf)).size > 1);
    check("no mixed-pool tables", mixed.length === 0, JSON.stringify(mixed.map((t) => t.tableNumber)));
    check("A pool seats only A players", tables.filter((t) => groupOf(t.playerIds[0]) === "A").every((t) => t.playerIds.every((id) => groupOf(id) === "A")));
    check("B pool seats only B players", tables.filter((t) => groupOf(t.playerIds[0]) === "B").every((t) => t.playerIds.every((id) => groupOf(id) === "B")));
    // A(6) with 3–4/table → two tables of 3; B(4) → one table of 4. No BYEs.
    check("3 tables (2×A of 3 + 1×B of 4)", tables.length === 3, `got ${tables.length}`);
    check("no BYEs needed", byes.reduce((n, p) => n + p.playerIds.length, 0) === 0);
    // Table numbers run continuously across pools.
    check("table numbers continuous", tables.map((t) => t.tableNumber).sort((a, b) => a - b).join(",") === "1,2,3");

    // ---------- score flow ----------
    for (const t of tables) {
      const placements = t.playerIds.map((pid, i) => ({ playerId: pid, placement: i + 1, gamePoints: 6 - i }));
      const sub = await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "submit", placements });
      check(`table ${t.tableNumber} submit`, sub.status === 200 || sub.status === 201, `got ${sub.status}`);
    }
    for (const t of tables) {
      const con = await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "confirm" });
      check(`table ${t.tableNumber} confirm`, con.status === 200, `got ${con.status}`);
    }
    const finished = await api(`/api/events/${EID}/lifecycle`, "POST", { status: "FINISHED" });
    check("FINISH ok after confirms", finished.status === 200);
    // R72: a finished event's groups are part of its record — the auto-split
    // endpoint refuses (same roster-closed rule as players POST).
    const closed = await api(`/api/events/${EID}/groups/assign`, "POST", { pools: 2, mode: "snake", scope: "all" });
    check("auto-split refuses FINISHED (409)", closed.status === 409, `got ${closed.status}`);

    // ---------- per-pool podiums ----------
    const standings = (await api(`/api/events/${EID}/standings`)).data as {
      data: { standings: Row[]; groups: string[]; groupStandings: Record<string, Row[]> | null };
    };
    const sd = standings.data;
    check("groups exposed (A, B)", JSON.stringify(sd.groups) === JSON.stringify(["A", "B"]), JSON.stringify(sd.groups));
    check("global rows cover roster", sd.standings.length === 10);
    const gA = sd.groupStandings?.["A"] ?? [];
    const gB = sd.groupStandings?.["B"] ?? [];
    check("group A podium has 6 rows", gA.length === 6, `got ${gA.length}`);
    check("group B podium has 4 rows", gB.length === 4, `got ${gB.length}`);
    check("group A ranks start at 1", gA[0]?.rank === 1);
    check("group B ranks start at 1", gB[0]?.rank === 1);
    check("group A rows are A players", gA.every((r) => r.name.startsWith("A")));
    check("group B rows are B players", gB.every((r) => r.name.startsWith("B")));
    check("group A sorted desc", gA.every((r, i) => i === 0 || gA[i - 1].points >= r.points));
    check("group B sorted desc", gB.every((r, i) => i === 0 || gB[i - 1].points >= r.points));
    // The pool leader's rank within the pool is 1 even when the GLOBAL board
    // would rank them lower — the whole point of R71.
    const globalTopName = sd.standings[0]?.name ?? "";
    check("per-pool 1st is a pool member", (gA[0]?.name ?? "").startsWith("A") && (gB[0]?.name ?? "").startsWith("B"));
    check("global board still ranks all 10", sd.standings[0]?.rank === 1 && globalTopName.length > 0);

    // ---------- venue (by-code) payload ----------
    const venue = (await api(`/api/events/by-code/${ev.eventCode}`)).data as {
      data: { standings: Row[] | null; groups: string[]; groupStandings: Record<string, Row[]> | null };
    };
    check("venue groups exposed", JSON.stringify(venue.data.groups) === JSON.stringify(["A", "B"]), JSON.stringify(venue.data.groups));
    check("venue group standings present", (venue.data.groupStandings?.["A"] ?? []).length === 6 && (venue.data.groupStandings?.["B"] ?? []).length === 4);
    check("venue global standings present", (venue.data.standings ?? []).length === 10);
  } finally {
    // ---------- cleanup ----------
    const del = await api(`/api/events/${EID}`, "DELETE");
    check("cleanup: event deleted", del.status === 200, `got ${del.status}`);
    const gone = await api(`/api/events/by-code/${ev.eventCode}`);
    check("cleanup: event 404", gone.status === 404, `got ${gone.status}`);
  }

  console.log(failures === 0 ? `\nALL ${checks} CHECKS PASSED` : `\n${failures}/${checks} CHECKS FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
