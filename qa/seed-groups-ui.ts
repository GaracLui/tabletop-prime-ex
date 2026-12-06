// Seeds a grouped QA event for the browser UI walkthrough (R71): two pools,
// round 1 paired + scored + confirmed, standings published. Prints the event
// id + code. Cleaned up by the caller afterwards.

const BASE = "http://localhost:3000";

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
    /* non-JSON */
  }
  return { status: res.status, data };
}

async function main() {
  const created = await api("/api/events", "POST", {
    name: "QA Llaves A-B",
    gameName: "Catan",
    totalRounds: 2,
    minPlayersPerTable: 3,
    maxPlayersPerTable: 4,
  });
  const EID = (created.data as { data: { id: string; eventCode: string } }).data.id;
  const CODE = (created.data as { data: { eventCode: string } }).data.eventCode;

  await api(`/api/events/${EID}/players`, "POST", {
    names: ["A1 Ana", "A2 Bruno", "A3 Carla", "A4 Diego", "A5 Elena", "A6 Felipe"],
    group: "A",
  });
  await api(`/api/events/${EID}/players`, "POST", {
    names: ["B1 Gaby", "B2 Hugo", "B3 Ines", "B4 Jonas"],
    group: "B",
  });

  await api(`/api/events/${EID}/lifecycle`, "POST", { status: "CHECK_IN" });
  await api(`/api/events/${EID}/lifecycle`, "POST", { status: "ACTIVE" });
  await api(`/api/events/${EID}/pairings`, "POST", { format: "SWISS" });

  const detail = (await api(`/api/events/${EID}`)).data as {
    data: {
      players: Array<{ id: string; name: string; group: string | null }>;
      rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }>;
    };
  };
  const byId = new Map(detail.data.players.map((p) => [p.id, p]));
  const tables = detail.data.rounds[0].pairings.filter((p) => p.tableNumber !== 0);

  for (const t of tables) {
    const placements = t.playerIds.map((pid, i) => ({ playerId: pid, placement: i + 1, gamePoints: 12 - i * 3 }));
    await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "submit", placements });
    await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "confirm" });
  }

  const seating = tables.map((t) => ({
    table: t.tableNumber,
    seats: t.playerIds.map((id) => `${byId.get(id)?.name}(${byId.get(id)?.group})`),
  }));
  console.log(JSON.stringify({ EID, CODE, seating }, null, 1));
}

main();
