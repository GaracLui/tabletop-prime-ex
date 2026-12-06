// R53 — API-level QA for the Swiss adjacent matching contract.
// Run: bun qa-r53-adjacent.ts
// Validates: pairingMethod persisted + serialized on rounds, adjacent default,
// sequential accepted, invalid method 422, the BYE ladder across rounds
// (nobody sits out twice), and the bonus-round path with the new default.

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

async function api(path: string, method = "GET", body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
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

interface RoundShape {
  number: number;
  format: string;
  pairingMethod: string | null;
  isBonus: boolean;
  pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }>;
}

async function lockRound(eid: string, rounds: RoundShape[], n: number) {
  const round = rounds.find((r) => r.number === n)!;
  for (const t of round.pairings.filter((p) => p.tableNumber !== 0)) {
    const placements = t.playerIds.map((pid, i) => ({ playerId: pid, placement: i + 1, gamePoints: 10 - i }));
    await api(`/api/events/${eid}/scores`, "POST", { pairingId: t.id, action: "submit", placements });
    await api(`/api/events/${eid}/scores`, "POST", { pairingId: t.id, action: "confirm" });
  }
}

async function main() {
  const created = await api("/api/events", "POST", {
    name: "R53 Adjacent QA",
    gameName: "Adjacent Game",
    totalRounds: 3,
    minPlayersPerTable: 3,
    maxPlayersPerTable: 3,
    playerNames: ["A1", "A2", "A3", "A4", "A5", "A6", "A7"],
  });
  check("create event 201", created.status === 201, `got ${created.status}`);
  const ev = (created.data as { data: { id: string; eventCode: string } }).data;
  const EID = ev.id;

  try {
    await api(`/api/events/${EID}/lifecycle`, "POST", { status: "CHECK_IN" });
    await api(`/api/events/${EID}/lifecycle`, "POST", { status: "ACTIVE" });

    // Invalid method value rejected by schema.
    const bad = await api(`/api/events/${EID}/pairings`, "POST", { format: "SWISS", pairingMethod: "random" });
    check("invalid pairingMethod → 422", bad.status === 422, `got ${bad.status}`);

    // R1: adjacent default (omitted method).
    const r1 = await api(`/api/events/${EID}/pairings`, "POST", { format: "SWISS" });
    check("R1 pair 201", r1.status === 201, `got ${r1.status}`);
    check("R1 response pairingMethod=adjacent (default)", (r1.data as { data: { pairingMethod: string } }).data.pairingMethod === "adjacent");
    let detail = (await api(`/api/events/${EID}`)).data as { data: { rounds: RoundShape[]; currentRound: number } };
    const round1 = detail.data.rounds.find((r) => r.number === 1)!;
    check("R1 round payload carries pairingMethod=adjacent", round1.pairingMethod === "adjacent");
    const r1Bye = round1.pairings.filter((p) => p.tableNumber === 0).flatMap((p) => p.playerIds);
    check("R1 has exactly one BYE (7 players, tables of 3)", r1Bye.length === 1, JSON.stringify(r1Bye));

    await lockRound(EID, detail.data.rounds, 1);

    // R2: adjacent default — the BYE ladder moves the sit-out to someone else.
    const r2 = await api(`/api/events/${EID}/pairings`, "POST", { format: "SWISS" });
    check("R2 adjacent pair 201", r2.status === 201, `got ${r2.status} ${r2.text.slice(0, 120)}`);
    check("R2 response pairingMethod=adjacent (default)", (r2.data as { data: { pairingMethod: string } }).data.pairingMethod === "adjacent");
    detail = (await api(`/api/events/${EID}`)).data as { data: { rounds: RoundShape[]; currentRound: number } };
    const round2 = detail.data.rounds.find((r) => r.number === 2)!;
    check("R2 round payload carries pairingMethod=adjacent", round2.pairingMethod === "adjacent");
    const r2Bye = round2.pairings.filter((p) => p.tableNumber === 0).flatMap((p) => p.playerIds);
    check("R2 has exactly one BYE", r2Bye.length === 1, JSON.stringify(r2Bye));
    check("BYE ladder: R2 BYE ≠ R1 BYE (nobody sits out twice)", r2Bye[0] !== r1Bye[0], `r1=${r1Bye[0]} r2=${r2Bye[0]}`);
    await lockRound(EID, detail.data.rounds, 2);

    // R3: explicit sequential — accepted and persisted (legacy bye behavior is
    // intentionally kept here: worst-ranked sits out, ladder not applied).
    const r3 = await api(`/api/events/${EID}/pairings`, "POST", { format: "SWISS", pairingMethod: "sequential" });
    check("R3 sequential pair 201", r3.status === 201, `got ${r3.status} ${r3.text.slice(0, 120)}`);
    check("R3 response pairingMethod=sequential", (r3.data as { data: { pairingMethod: string } }).data.pairingMethod === "sequential");
    detail = (await api(`/api/events/${EID}`)).data as { data: { rounds: RoundShape[]; currentRound: number } };
    const round3 = detail.data.rounds.find((r) => r.number === 3)!;
    check("R3 round payload carries pairingMethod=sequential", round3.pairingMethod === "sequential");

    // Bonus round rides the new engine default without a method param.
    const all = ((await api(`/api/events/${EID}`)).data as { data: { players: Array<{ id: string }> } }).data.players;
    const bonus = await api(`/api/events/${EID}/bonus-rounds`, "POST", {
      label: "R53 Bonus",
      playerIds: all.slice(0, 4).map((p) => p.id),
      format: "SWISS",
    });
    check("bonus round with adjacent default 201", bonus.status === 201, `got ${bonus.status} ${bonus.text.slice(0, 120)}`);

    // Unpair the untouched R3, then an RR round leaves pairingMethod null.
    const unpair = await api(`/api/events/${EID}/pairings?round=3`, "DELETE");
    check("unpair R3 200", unpair.status === 200, `got ${unpair.status}`);
    const rr = await api(`/api/events/${EID}/pairings`, "POST", { format: "ROUND_ROBIN" });
    check("RR pair 201", rr.status === 201, `got ${rr.status} ${rr.text.slice(0, 120)}`);
    detail = (await api(`/api/events/${EID}`)).data as { data: { rounds: RoundShape[]; currentRound: number } };
    const rrRound = detail.data.rounds.find((r) => r.number === 3 && !r.isBonus);
    check("RR round exists", rrRound !== undefined);
    check("RR round pairingMethod stays null", rrRound?.pairingMethod === null, `got ${rrRound?.pairingMethod}`);
  } finally {
    const del = await api(`/api/events/${EID}`, "DELETE");
    check("cleanup delete 200", del.status === 200, `got ${del.status}`);
    const gone = await api(`/api/events/${EID}`);
    check("cleanup 404", gone.status === 404);
  }

  console.log(`\n${checks - failures}/${checks} passed`);
  process.exit(failures > 0 ? 1 : 0);
}

main();
