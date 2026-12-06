// R53 — engine-level probe for the Swiss adjacent matching algorithm.
// Run: bun qa-r53-engine.ts
// Validates: rank adjacency, rematch skipping during the walk, strict-polish
// rematch minimization, the BYE ladder (nobody sits out twice), determinism,
// and that sequential/round-robin paths still work.

import { assignTables, buildHistory } from "./src/lib/tournament/engine";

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
const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const pairsOf = (tables: string[][]) => buildHistory(tables.map((playerIds) => ({ playerIds })));
const flat = (r: { tables: { playerIds: string[] }[]; byes: string[] }) =>
  r.tables.flatMap((t) => t.playerIds);

// ---------- 1. Round 1: pure rank adjacency ----------
{
  const p = ids(8);
  const r = assignTables({
    playerIds: p,
    roundNumber: 1,
    format: "SWISS",
    minPerTable: 4,
    maxPerTable: 4,
    standingsOrder: p,
    standingsPoints: Object.fromEntries(p.map((x) => [x, 0])),
    seed: "e1",
  });
  check("R1 adjacent: 2 tables of 4", r.tables.length === 2 && r.tables.every((t) => t.playerIds.length === 4));
  check(
    "R1 adjacent: rank-adjacent grouping (1-4, 5-8)",
    JSON.stringify(r.tables[0].playerIds) === JSON.stringify(["p1", "p2", "p3", "p4"]) &&
      JSON.stringify(r.tables[1].playerIds) === JSON.stringify(["p5", "p6", "p7", "p8"]),
    JSON.stringify(r.tables)
  );
  const r2 = assignTables({
    playerIds: p,
    roundNumber: 1,
    format: "SWISS",
    minPerTable: 4,
    maxPerTable: 4,
    standingsOrder: p,
    standingsPoints: Object.fromEntries(p.map((x) => [x, 0])),
    seed: "e1",
  });
  check("R1 adjacent: deterministic", JSON.stringify(r) === JSON.stringify(r2));
}

// ---------- 2. Rematch-heavy top group: pair-down minimizes rematches ----------
// R1 was [1,2,3,4],[5,6,7,8]; winners (1-4) now lead on points. Any R2 table
// needs 2 members of the top group → minimum 2 rematches. The adjacent walk
// + strict polish must reach the optimum, not the sequential chunk's 6.
{
  const p = ids(8);
  const history = pairsOf([["p1", "p2", "p3", "p4"], ["p5", "p6", "p7", "p8"]]);
  const r = assignTables({
    playerIds: p,
    roundNumber: 2,
    format: "SWISS",
    minPerTable: 4,
    maxPerTable: 4,
    standingsOrder: p,
    standingsPoints: { p1: 5, p2: 5, p3: 5, p4: 5, p5: 1, p6: 1, p7: 1, p8: 1 },
    history,
    seed: "e2",
  });
  check("S2: everyone seated", flat(r).length === 8);
  check("S2: tables of 4", r.tables.every((t) => t.playerIds.length === 4));
  // Provable optimum: every R2 table needs members of both R1 tables, and the
  // best (2,2)/(2,2) split carries C(2,2)+C(2,2) per table = 4 rematch pairs.
  // The adjacent walk + strict polish reaches exactly that; sequential's
  // same-score swap constraint can't move anything here (12 = both R1 tables
  // replayed verbatim).
  check("S2: rematches reach the provable optimum of 4", r.rematchCount === 4, `got ${r.rematchCount}`);
  const seq = assignTables({
    playerIds: p,
    roundNumber: 2,
    format: "SWISS",
    minPerTable: 4,
    maxPerTable: 4,
    pairingMethod: "sequential",
    standingsOrder: p,
    standingsPoints: { p1: 5, p2: 5, p3: 5, p4: 5, p5: 1, p6: 1, p7: 1, p8: 1 },
    history,
    seed: "e2",
  });
  check("S2 sequential replay blocked at 12 (adjacent is 3× better)", seq.rematchCount === 12, `got ${seq.rematchCount}`);
}

// ---------- 3. Score-group adjacency preserved when unblocked ----------
// R1 odds/evens ([1,3,5,7],[2,4,6,8]) → R2 adjacent keeps winners together.
{
  const p = ids(8);
  const history = pairsOf([["p1", "p3", "p5", "p7"], ["p2", "p4", "p6", "p8"]]);
  const r = assignTables({
    playerIds: p,
    roundNumber: 2,
    format: "SWISS",
    minPerTable: 4,
    maxPerTable: 4,
    standingsOrder: p,
    standingsPoints: { p1: 5, p2: 5, p3: 5, p4: 5, p5: 1, p6: 1, p7: 1, p8: 1 },
    history,
    seed: "e3",
  });
  const t1 = r.tables[0].playerIds;
  check("S3: top group starts rank-adjacent", t1[0] === "p1" && t1[1] === "p2", JSON.stringify(r.tables));
  // Same optimum argument as S2 — odds/evens history spans both score groups,
  // so the balanced (2,2)/(2,2) split carries exactly 4 rematch pairs.
  check("S3: rematches reach the provable optimum of 4", r.rematchCount === 4, `got ${r.rematchCount}`);
  check("S3: everyone seated", flat(r).length === 8);
}

// ---------- 4. BYE ladder: nobody sits out twice ----------
// 7 players, tables of 3 → chunks 3,3,1. R1 bye was p7; R2 bye must be p6.
{
  const p = ids(7);
  const history = pairsOf([["p1", "p2", "p3"], ["p4", "p5", "p6"]]);
  const r = assignTables({
    playerIds: p,
    roundNumber: 2,
    format: "SWISS",
    minPerTable: 3,
    maxPerTable: 3,
    standingsOrder: p,
    standingsPoints: Object.fromEntries(p.map((x) => [x, 3])),
    history,
    byeHistory: ["p7"],
    seed: "e4",
  });
  check("S4: exactly one BYE", r.byes.length === 1, JSON.stringify(r.byes));
  check("S4: BYE goes to p6 (p7 already had one)", r.byes[0] === "p6", JSON.stringify(r.byes));
  check("S4: p7 is seated this round", flat(r).includes("p7"));
  // Independence argument: every 3-subset of {p1..p5} contains one of the two
  // R1 triangles, so with p7 forced into a seat the minimum is 1 rematch —
  // and the walk hits it.
  check("S4: walk hits the provable minimum of 1", r.rematchCount === 1, `got ${r.rematchCount}`);
  // Everyone has had a bye → ladder falls back to worst-ranked overall.
  const rAll = assignTables({
    playerIds: p,
    roundNumber: 3,
    format: "SWISS",
    minPerTable: 3,
    maxPerTable: 3,
    standingsOrder: p,
    standingsPoints: Object.fromEntries(p.map((x) => [x, 3])),
    history,
    byeHistory: p,
    seed: "e4b",
  });
  check("S4b: all-bye'd roster falls back to worst rank", rAll.byes[0] === "p7", JSON.stringify(rAll.byes));
}

// ---------- 5. Round-robin path unaffected ----------
{
  const p = ids(8);
  const r = assignTables({
    playerIds: p,
    roundNumber: 3,
    format: "ROUND_ROBIN",
    minPerTable: 4,
    maxPerTable: 4,
    seed: "e5",
  });
  check("S5: RR still seats everyone in tables of 4", flat(r).length === 8 && r.tables.every((t) => t.playerIds.length === 4));
}

// ---------- 6. Larger roster stress (24 players, tables of 4, 2 rounds of history) ----------
{
  const p = ids(24);
  const h1 = pairsOf([["p1", "p2", "p3", "p4"], ["p5", "p6", "p7", "p8"]]);
  const r = assignTables({
    playerIds: p,
    roundNumber: 2,
    format: "SWISS",
    minPerTable: 4,
    maxPerTable: 4,
    standingsOrder: p,
    standingsPoints: Object.fromEntries(p.map((x) => [x, p.indexOf(x) < 8 ? 5 : 1])),
    history: h1,
    seed: "e6",
  });
  const fresh =
    r.rematchCount === 0 ? true : r.rematchCount <= 8;
  check("S6: 24 players — all seated", flat(r).length === 24);
  check("S6: rematch count stays minimal (≤ 8 = two 2-split tables)", fresh, `got ${r.rematchCount}`);
}

console.log(`\n${checks - failures}/${checks} passed`);
process.exit(failures > 0 ? 1 : 0);
