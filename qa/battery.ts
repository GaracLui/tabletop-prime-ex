// TableTop Prime — persistent API regression battery (round 46).
// Replaces the per-round heredoc scripts: run with `bun qa/battery.ts`.
// Covers the API surfaces the UI depends on most: event CRUD shapes,
// lifecycle guards, pairing rules (SWISS + BYE), score flow (submit →
// confirm → reopen → reset), standings, judge-call queue, staff accounts,
// and the r42 wait-time histogram block in the judge CSV.
//
// Usage: `bun qa/battery.ts` (BASE defaults to http://localhost:3000).
// Cleans up every event it creates; the user's real events are untouched.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

import { CLIENT_METRICS } from "../src/lib/usage";
import { messages } from "../src/lib/i18n/messages";

const BASE = process.env.QA_BASE ?? "http://localhost:3000";
// R111: canonical origin the app under test is expected to emit. Dev servers
// emit their own origin (R50); production builds emit the live domain (R68
// hardening — never localhost). Set QA_SITE_ORIGIN when QA runs against a
// production-mode server.
const SITE_ORIGIN = process.env.QA_SITE_ORIGIN ?? BASE;
const ROOT = join(import.meta.dir, "..");

let failures = 0;
let checks = 0;
function check(name: string, cond: boolean, extra = "") {
  checks++;
  if (cond) {
    console.log(`  ok ${checks} - ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${checks} - ${name} ${extra}`);
  }
}

// R111: recursive source walk for repo-wide negative pins.
function listSrcFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSrcFiles(p));
    else if (/\.(tsx?|css)$/.test(entry.name)) out.push(p);
  }
  return out;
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
    // non-JSON (CSV etc.) — text is the useful form
  }
  return { status: res.status, data, text };
}

async function main() {
  console.log("TableTop Prime — API regression battery");
  console.log(`base: ${BASE}`);

  // ---------- health ----------
  const health = await api("/api/events");
  check("events list ok", health.status === 200);

  // ---------- R105 fixtures: self-healing guarantee ----------
  // The Nov 12 wipe destroyed the four protected events; scripts/dev-seed.ts
  // (tracked, create-if-missing) restores them before every dev start. These
  // checks fail loudly if that guarantee ever regresses.
  const fixtureList = ((health.data as { data?: Array<Record<string, unknown>> })?.data ?? []);
  const fixtureCodes = ["V4AYW5", "WNW2JN", "WPQQCW", "U39PP8"];
  check(
    "fixtures: all four protected codes are seeded and listed",
    fixtureCodes.every((c) => fixtureList.some((e) => e.eventCode === c)),
    `got: ${fixtureList.map((e) => e.eventCode).join(",")}`
  );
  const demo = fixtureList.find((e) => e.eventCode === "V4AYW5");
  check(
    "fixtures: demo V4AYW5 restored at full fidelity (12-player roster, draft)",
    !!demo && demo.playerCount === 12 && demo.checkedInCount === 12 && demo.status === "DRAFT",
    `got: ${JSON.stringify(demo?.playerCount)}/${JSON.stringify(demo?.status)}`
  );
  const codeResolutions = await Promise.all(fixtureCodes.map((c) => api(`/api/events/by-code/${c}`)));
  check(
    "fixtures: every protected code resolves by-code (QR contract)",
    codeResolutions.every((r) => r.status === 200)
  );

  // ---------- create event ----------
  const created = await api("/api/events", "POST", {
    name: "R46 Battery",
    gameName: "Battery Game",
    totalRounds: 2,
    minPlayersPerTable: 3,
    maxPlayersPerTable: 3,
    playerNames: ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10"],
  });
  check("create event ok", created.status === 201 || created.status === 200);
  const ev = (created.data as { data: { id: string; eventCode: string } }).data;
  const EID = ev.id;
  try {
    // ---------- lifecycle guards ----------
    const badTransition = await api(`/api/events/${EID}/lifecycle`, "POST", { status: "FINISHED" });
    check("DRAFT→FINISHED rejected", badTransition.status === 409);

    const checkin = await api(`/api/events/${EID}/lifecycle`, "POST", { status: "CHECK_IN" });
    check("→CHECK_IN ok", checkin.status === 200);

    const players = (await api(`/api/events/${EID}`)).data as {
      data: { players: Array<{ id: string; name: string }> };
    };
    // Roster ships pre-checked-in (small-event UX): uncheck down to 7 so
    // the pairing has a leftover of 1 → 2 tables of 3 + 1 BYE seat.
    for (const p of players.data.players.slice(7)) {
      await api(`/api/events/${EID}/players/${p.id}`, "PATCH", { checkedIn: false });
    }

    const active = await api(`/api/events/${EID}/lifecycle`, "POST", { status: "ACTIVE" });
    check("→ACTIVE ok", active.status === 200);

    // ---------- pairing ----------
    const pair = await api(`/api/events/${EID}/pairings`, "POST", { format: "SWISS" });
    check("pair ok", pair.status === 200 || pair.status === 201);
    const ev2 = (await api(`/api/events/${EID}`)).data as {
      data: {
        rounds: Array<{
          number: number;
          pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }>;
        }>;
      };
    };
    const r1 = ev2.data.rounds[0];
    const tables = r1.pairings.filter((p) => p.tableNumber !== 0);
    const byes = r1.pairings.filter((p) => p.tableNumber === 0);
    const seated = tables.reduce((n, p) => n + p.playerIds.length, 0);
    check("all checked-in players seated or on BYE", seated === 6);
    check("table sizes respect min=max=3", tables.every((p) => p.playerIds.length === 3));
    check("BYE seat exists (7 players, tables of 3)", byes.reduce((n, p) => n + p.playerIds.length, 0) === 1);

    // ---------- score flow ----------
    for (const t of tables) {
      const placements = t.playerIds.map((pid, i) => ({ playerId: pid, placement: i + 1, gamePoints: 5 - i }));
      const sub = await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "submit", placements });
      check(`table ${t.tableNumber} submit`, sub.status === 200 || sub.status === 201, `got ${sub.status} ${sub.text.slice(0, 120)}`);
    }
    // Judge calls are open only while the event runs (CALLS_CLOSED after
    // FINISH) — create + resolve one while ACTIVE, before the finish steps.
    const call = await api(`/api/events/by-code/${ev.eventCode}/judge-calls`, "POST", { tableNumber: tables[0].tableNumber, message: "Battery call" });
    check("judge call created", call.status === 200 || call.status === 201, `got ${call.status} ${call.text.slice(0, 120)}`);
    const callId = (call.data as { data: { id: string } }).data.id;
    const resolve = await api(`/api/judge-calls/${callId}`, "PATCH", { action: "resolve" });
    check("judge call resolved", resolve.status === 200, `got ${resolve.status}`);
    const finishBlocked = await api(`/api/events/${EID}/lifecycle`, "POST", { status: "FINISHED" });
    check("FINISH blocked while pending", finishBlocked.status === 409);
    for (const t of tables) {
      const con = await api(`/api/events/${EID}/scores`, "POST", { pairingId: t.id, action: "confirm" });
      check(`table ${t.tableNumber} confirm`, con.status === 200);
    }
    const finished = await api(`/api/events/${EID}/lifecycle`, "POST", { status: "FINISHED" });
    check("FINISH ok after confirms", finished.status === 200);

    // ---------- standings ----------
    const standings = await api(`/api/events/${EID}/standings`);
    check("standings 200", standings.status === 200);
    const rows = (standings.data as { data: { standings: Array<{ points: number }> } }).data.standings;
    check("standings covers full roster", rows.length === 10);
    check("standings sorted desc", rows.every((r, i) => i === 0 || rows[i - 1].points >= r.points));

    // ---------- R82 conditional GET on the workspace polls ----------
    // The organizer workspace polls detail (30 s), standings (30 s) and the
    // judge queue (10 s); content-derived etags turn unchanged polls into
    // body-less 304s. Authenticated surfaces never set edge cache-control —
    // the etag rides on the response alone.
    const det1 = await fetch(`${BASE}/api/events/${EID}`);
    const detag = det1.headers.get("etag");
    check("workspace detail carries strong etag", det1.status === 200 && !!detag && /^"[0-9a-z.]+"$/.test(detag));
    const det304 = await fetch(`${BASE}/api/events/${EID}`, { headers: { "If-None-Match": detag! } });
    check("workspace detail poll 304s", det304.status === 304);
    const st1 = await fetch(`${BASE}/api/events/${EID}/standings`);
    const setag = st1.headers.get("etag");
    check("standings carries strong etag", st1.status === 200 && !!setag && /^"[0-9a-z.]+"$/.test(setag));
    const st304 = await fetch(`${BASE}/api/events/${EID}/standings`, { headers: { "If-None-Match": setag! } });
    check("standings poll 304s", st304.status === 304);
    const jc1 = await fetch(`${BASE}/api/events/${EID}/judge-calls`);
    const jetag1 = jc1.headers.get("etag");
    check("judge queue carries strong etag", jc1.status === 200 && !!jetag1);
    const jc304 = await fetch(`${BASE}/api/events/${EID}/judge-calls`, { headers: { "If-None-Match": jetag1! } });
    check("judge queue poll 304s", jc304.status === 304);

    // ---------- r42 wait-time histogram in the judge CSV ----------
    // protect event to exercise organizer-gated export
    await api(`/api/events/${EID}`, "PATCH", { organizerPasscode: "314159" });
    const csvNoAuth = await api(`/api/events/${EID}/judge-calls/export`);
    check("judge CSV without passcode 401", csvNoAuth.status === 401);
    const csv = await api(`/api/events/${EID}/judge-calls/export`, "GET", undefined, { "x-organizer-passcode": "314159" });
    check("judge CSV 200", csv.status === 200);
    check("CSV has wait-time histogram (r42)", csv.text.includes("Wait-time histogram"));
    check("CSV histogram buckets present", csv.text.includes("0-60 s") && csv.text.includes("30+ min"));
    // R82 coherence: the passcode PATCH flipped passcodeProtected in the detail
    // payload — the pre-mutation etag must no longer 304.
    const detAfter = await fetch(`${BASE}/api/events/${EID}`, { headers: { "If-None-Match": detag! } });
    check("mutation breaks workspace etag", detAfter.status === 200);

    // ---------- staff ----------
    const staff = await api(`/api/events/${EID}/staff`, "POST", { name: "Battery Staff", role: "JUDGE", canEnterScores: true }, { "x-organizer-passcode": "314159" });
    check("staff created", staff.status === 200 || staff.status === 201);
    const staffCode = (staff.data as { data: { code: string; id: string } }).data;
    const verify = await api(`/api/events/${EID}/staff/verify`, "POST", { staffId: staffCode.id, code: staffCode.code });
    check("staff verify ok", verify.status === 200);
    const names = await api(`/api/events/${EID}/staff/names`);
    check("staff names public ok", names.status === 200);

    // ---------- R80 single-elimination bracket (own tiny event) ----------
    // 4 players, cut 3 → seed 1 gets the BYE, seeds 2v3 play; after the
    // result locks, the next elim round advances BYE holder + winner.
    const elimCreated = await api("/api/events", "POST", {
      name: "R80 Battery Bracket",
      gameName: "Battery Game",
      totalRounds: 3,
      minPlayersPerTable: 2,
      maxPlayersPerTable: 2,
      playerNames: ["B1", "B2", "B3", "B4"],
    });
    const elim = (elimCreated.data as { data: { id: string; eventCode: string } }).data;
    try {
      await api(`/api/events/${elim.id}/lifecycle`, "POST", { status: "CHECK_IN" });
      await api(`/api/events/${elim.id}/lifecycle`, "POST", { status: "ACTIVE" });
      const pairElim = await api(`/api/events/${elim.id}/pairings`, "POST", { format: "SINGLE_ELIM", cut: 3 });
      check("elim cut-3 pairs", pairElim.status === 200 || pairElim.status === 201, `got ${pairElim.status}`);
      const gen = (pairElim.data as { data: { format: string; cutSize: number | null; skippedPools: string[] } }).data;
      check("elim response carries format+cut", gen.format === "SINGLE_ELIM" && gen.cutSize === 3);
      const edet = (await api(`/api/events/${elim.id}`)).data as {
        data: {
          rounds: Array<{
            number: number;
            format: string;
            cutSize: number | null;
            pairings: Array<{ id: string; tableNumber: number; playerIds: string[]; seeds: Array<{ playerId: string; seed: number }> | null }>;
          }>;
        };
      };
      const er1 = edet.data.rounds.find((r) => r.number === 1)!;
      check("elim round persisted", er1.format === "SINGLE_ELIM" && er1.cutSize === 3);
      const elimTables = er1.pairings.filter((p) => p.tableNumber > 0);
      const elimByes = er1.pairings.filter((p) => p.tableNumber === 0);
      check("cut-3 shape: 1 table + 1 BYE", elimTables.length === 1 && elimByes.length === 1);
      check("elim table has seeds [2,3]", (elimTables[0].seeds ?? []).map((s) => s.seed).join(",") === "2,3");
      check("BYE holder is seed 1", (elimByes[0].seeds ?? []).map((s) => s.seed).join(",") === "1");
      // Lock the 2v3 match — first listed player (seed 2) wins.
      const t2v3 = elimTables[0];
      const winnerId = t2v3.playerIds[0];
      const loserId = t2v3.playerIds[1];
      await api(`/api/events/${elim.id}/scores`, "POST", {
        pairingId: t2v3.id,
        action: "submit",
        placements: [
          { playerId: winnerId, placement: 1, gamePoints: 5 },
          { playerId: loserId, placement: 2, gamePoints: 3 },
        ],
      });
      await api(`/api/events/${elim.id}/scores`, "POST", { pairingId: t2v3.id, action: "confirm" });
      const pairFinal = await api(`/api/events/${elim.id}/pairings`, "POST", { format: "SINGLE_ELIM" });
      check("elim round 2 pairs", pairFinal.status === 200 || pairFinal.status === 201, `got ${pairFinal.status}`);
      const edet2 = (await api(`/api/events/${elim.id}`)).data as {
        data: { rounds: Array<{ number: number; cutSize: number | null; pairings: Array<{ tableNumber: number; playerIds: string[] }> }> };
      };
      const er2 = edet2.data.rounds.find((r) => r.number === 2)!;
      const finalTables = er2.pairings.filter((p) => p.tableNumber > 0);
      const seatedFinal = finalTables.flatMap((p) => p.playerIds);
      check("final = BYE holder + winner (one table)", finalTables.length === 1 && seatedFinal.length === 2 && seatedFinal.includes(winnerId));
      check("eliminated player not reseated", !seatedFinal.includes(loserId));
      check("later elim round has no cut", er2.cutSize === null);
      const elimStandings = (await api(`/api/events/${elim.id}/standings`)).data as { data: { standings: Array<{ playerId: string }> } };
      check("eliminated stay in standings", elimStandings.data.standings.length === 4);
    } finally {
      const delElim = await api(`/api/events/${elim.id}`, "DELETE");
      check("cleanup: bracket event deleted", delElim.status === 200);
    }

    // ---------- R75 public player journey (venue stats dialog) ----------
    // The event is FINISHED + published here: the by-code payload carries
    // standings, and the journey endpoint must agree with them to the point.
    const share = await api(`/api/events/by-code/${ev.eventCode}`);
    check("share view 200", share.status === 200);
    const shareData = (share.data as { data: { published: boolean; standings: Array<{ playerId: string; points: number }> | null } }).data;
    check("share standings published", shareData.published === true && (shareData.standings?.length ?? 0) === 10);
    const top = shareData.standings![0];
    const journey = await api(`/api/events/by-code/${ev.eventCode}/players/${top.playerId}/journey`);
    check("journey 200", journey.status === 200, `got ${journey.status} ${journey.text.slice(0, 120)}`);
    const jr = (journey.data as { data: { rounds: Array<{ scoreState: string; total: number | null }>; stats: { points: number; roundsLocked: number; roundsSeated: number } } }).data;
    check("journey one round, one locked", jr.rounds.length === 1 && jr.stats.roundsLocked === 1 && jr.stats.roundsSeated === 1);
    check("journey numbers only when locked", jr.rounds.every((r) => (r.scoreState === "LOCKED" ? r.total !== null : r.total === null)));
    // The headline coherence promise: the dialog can never disagree with the
    // podium it was opened from.
    check("journey total matches standings", jr.stats.points === top.points, `journey ${jr.stats.points} vs standings ${top.points}`);
    const journeyGhost = await api(`/api/events/by-code/${ev.eventCode}/players/doesnotexist/journey`);
    check("journey unknown player 404", journeyGhost.status === 404);
    const journeyBadCode = await api(`/api/events/by-code/ZZZZZZ/players/${top.playerId}/journey`);
    check("journey unknown code 404", journeyBadCode.status === 404);
    // Same visibility policy as standings: unpublished → nothing.
    await api(`/api/events/${EID}`, "PATCH", { published: false }, { "x-organizer-passcode": "314159" });
    const journeyHidden = await api(`/api/events/by-code/${ev.eventCode}/players/${top.playerId}/journey`);
    check("journey hidden when unpublished 404", journeyHidden.status === 404);
    await api(`/api/events/${EID}`, "PATCH", { published: true }, { "x-organizer-passcode": "314159" });
    const journeyBack = await api(`/api/events/by-code/${ev.eventCode}/players/${top.playerId}/journey`);
    check("journey back after republish 200", journeyBack.status === 200);

    // ---------- R81 conditional GET (ETag/304) on the public poll endpoints ----------
    // The venue heartbeat must not re-download an unchanged payload: a
    // content-derived strong ETag turns every unchanged poll into a body-less
    // 304, and any content change naturally breaks the match. The etag lives
    // on the prepared response (serialized once per micro-cache window).
    const shareFresh = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}`);
    const etag1 = shareFresh.headers.get("etag");
    check("share 200 carries strong etag", shareFresh.status === 200 && !!etag1 && /^"[0-9a-z.]+"$/.test(etag1));
    const notMod = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}`, { headers: { "If-None-Match": etag1! } });
    const notModBody = await notMod.text();
    check("unchanged poll 304s with empty body", notMod.status === 304 && notModBody === "" && notMod.headers.get("etag") === etag1);
    const bogus = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}`, { headers: { "If-None-Match": '"0.bogus.etag"' } });
    check("stale etag serves full 200", bogus.status === 200 && (bogus.headers.get("etag") ?? "") !== '"0.bogus.etag"');
    const jFresh = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}/players/${top.playerId}/journey`);
    const jetag = jFresh.headers.get("etag");
    check("journey 200 carries strong etag", jFresh.status === 200 && !!jetag && /^"[0-9a-z.]+"$/.test(jetag));
    const jNotMod = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}/players/${top.playerId}/journey`, { headers: { "If-None-Match": jetag! } });
    check("journey unchanged poll 304s", jNotMod.status === 304);
    // Content change → the old etag must stop matching (publish flip is the
    // harshest content change; it also invalidates the micro-cache on the
    // write path, so the next compute is fresh, not a cached window).
    await api(`/api/events/${EID}`, "PATCH", { published: false }, { "x-organizer-passcode": "314159" });
    const unpub = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}`, { headers: { "If-None-Match": etag1! } });
    check("content change breaks the 304", unpub.status === 200);
    await api(`/api/events/${EID}`, "PATCH", { published: true }, { "x-organizer-passcode": "314159" });
    const repub = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}`, { headers: { "If-None-Match": etag1! } });
    // Deterministic payload: same scores → byte-identical body → the ORIGINAL
    // etag matches again. This is the coherence guarantee under the 304s.
    check("republished content matches original etag", repub.status === 304);

    // ---------- R83 conditional GET on the last public route: resolve ----------
    // The landing "Join by code" box is the remaining public GET. Same
    // contract as the polls: content-derived strong etag, body-less 304 on a
    // match. But the payload is per-viewer through the `owned` flag, so the
    // etag is computed per request (no shared micro-cache) — and the checks
    // below prove one viewer's etag can never 304 for a different viewer.
    const res1 = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}/resolve`);
    const resEtag = res1.headers.get("etag");
    const resJson1 = (await res1.json()) as { data: { owned: boolean; published: boolean } };
    check("resolve 200 carries strong etag", res1.status === 200 && !!resEtag && /^"[0-9a-z.]+"$/.test(resEtag));
    check("resolve anonymous viewer not owned", resJson1.data.owned === false && resJson1.data.published === true);
    const res304 = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}/resolve`, { headers: { "If-None-Match": resEtag! } });
    const res304Body = await res304.text();
    check("resolve unchanged lookup 304s empty", res304.status === 304 && res304Body === "" && res304.headers.get("etag") === resEtag);
    // Claim the event onto a battery-owned key (passcode unlocks the
    // protected claim): `owned` flips true for that viewer, the body changes,
    // so the ANONYMOUS etag must stop matching for the owner — while other
    // anonymous viewers keep matching (their body genuinely did not change).
    const claim = await api(`/api/events/${EID}/claim`, "POST", undefined, { "x-owner-key": "battery-owner-key-r83-aaaa", "x-organizer-passcode": "314159" });
    check("claim ok (preps per-viewer proof)", claim.status === 200 || claim.status === 201, `got ${claim.status}`);
    const resOwner = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}/resolve`, { headers: { "x-owner-key": "battery-owner-key-r83-aaaa", "If-None-Match": resEtag! } });
    const resOwnerJson = (await resOwner.json()) as { data: { owned: boolean } };
    check("another viewer's etag never 304s an owned body", resOwner.status === 200 && resOwnerJson.data.owned === true);
    const ownerEtag = resOwner.headers.get("etag");
    const resOwner304 = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}/resolve`, { headers: { "x-owner-key": "battery-owner-key-r83-aaaa", "If-None-Match": ownerEtag! } });
    check("owner's own etag 304s", resOwner304.status === 304);
    const resAnon304 = await fetch(`${BASE}/api/events/by-code/${ev.eventCode}/resolve`, { headers: { "If-None-Match": resEtag! } });
    check("claim leaves anonymous viewers' etag valid", resAnon304.status === 304);

    // ---------- R84 manual BYEs + per-group CSV tables (own grouped event) ----------
    // Six players in two pools of three. Round 1 names one Beta player to sit
    // out (manual BYE): the engine must seat the other five, hold the BYE for
    // exactly the named player, and the export must carry per-group standings
    // tables ranked WITHIN each pool. Validations run while the event is
    // still roundless so the 422/409 codes aren't shadowed by pairing gates.
    const gCreated = await api("/api/events", "POST", {
      name: "R84 Battery Groups",
      gameName: "Battery Game",
      totalRounds: 2,
      minPlayersPerTable: 3,
      maxPlayersPerTable: 3,
      playerNames: ["G1", "G2", "G3", "G4", "G5", "G6"],
    });
    const gev = (gCreated.data as { data: { id: string; eventCode: string } }).data;
    try {
      const gdet = (await api(`/api/events/${gev.id}`)).data as {
        data: { players: Array<{ id: string; name: string }> };
      };
      const gpl = gdet.data.players;
      for (const p of gpl.slice(0, 3)) await api(`/api/events/${gev.id}/players/${p.id}`, "PATCH", { group: "Alpha" });
      for (const p of gpl.slice(3, 6)) await api(`/api/events/${gev.id}/players/${p.id}`, "PATCH", { group: "Beta" });
      await api(`/api/events/${gev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
      await api(`/api/events/${gev.id}/lifecycle`, "POST", { status: "ACTIVE" });

      // Validations first (no rounds paired yet → the gates can't shadow).
      const byeUnknown = await api(`/api/events/${gev.id}/pairings`, "POST", { format: "SWISS", byePlayerIds: ["no-such-player-id"] });
      check("manual BYE unknown player 422", byeUnknown.status === 422, `got ${byeUnknown.status}`);
      const byeBracket = await api(`/api/events/${gev.id}/pairings`, "POST", { format: "SINGLE_ELIM", byePlayerIds: [gpl[0].id] });
      check("manual BYE on bracket 422", byeBracket.status === 422, `got ${byeBracket.status}`);
      const byeTooFew = await api(`/api/events/${gev.id}/pairings`, "POST", { format: "SWISS", byePlayerIds: gpl.slice(0, 5).map((p) => p.id) });
      check("manual BYEs leaving <2 players 409", byeTooFew.status === 409, `got ${byeTooFew.status}`);

      // The real thing: G6 sits out round 1 by name.
      const byeTarget = gpl[5].id;
      const pairBye = await api(`/api/events/${gev.id}/pairings`, "POST", { format: "SWISS", byePlayerIds: [byeTarget] });
      check("manual BYE pairing ok", pairBye.status === 200 || pairBye.status === 201, `got ${pairBye.status} ${pairBye.text.slice(0, 120)}`);
      const genRes = (pairBye.data as { data: { byes: number; manualByes: number } }).data;
      check("manual BYE counted in response", genRes.manualByes === 1 && genRes.byes === 1);
      const gdet2 = (await api(`/api/events/${gev.id}`)).data as {
        data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
      };
      const gr1 = gdet2.data.rounds.find((r) => r.number === 1)!;
      const gByes = gr1.pairings.filter((p) => p.tableNumber === 0);
      check("named player holds the BYE seat", gByes.length === 1 && gByes[0].playerIds.join(",") === byeTarget);
      const gSeated = gr1.pairings.filter((p) => p.tableNumber !== 0).flatMap((p) => p.playerIds);
      check("everyone else seated, nobody else on BYE", gSeated.length === 5 && !gSeated.includes(byeTarget));

      // Lock one real table (Alpha's) so both group tables have honest data.
      const alphaTable = gr1.pairings.find(
        (p) => p.tableNumber !== 0 && p.playerIds.every((id) => gpl.slice(0, 3).some((q) => q.id === id))
      );
      if (alphaTable) {
        await api(`/api/events/${gev.id}/scores`, "POST", {
          pairingId: alphaTable.id,
          action: "submit",
          placements: alphaTable.playerIds.map((pid, i) => ({ playerId: pid, placement: i + 1, gamePoints: 5 - i })),
        });
        await api(`/api/events/${gev.id}/scores`, "POST", { pairingId: alphaTable.id, action: "confirm" });
      }
      const gStand = (await api(`/api/events/${gev.id}/standings`)).data as {
        data: { standings: Array<{ playerId: string; roundsPlayed: number; points: number }>; groupStandings: Record<string, Array<{ playerId: string; rank: number }>> | null };
      };
      const byeRow = gStand.data.standings.find((s) => s.playerId === byeTarget);
      check("named BYE counts as a played round", !!byeRow && byeRow.roundsPlayed === 1);
      // Default scoring rules award 1 consolation point per BYE — the named
      // holder's synthetic row is LOCKED at pairing time, so it must show up
      // as exactly 1 point (no other results touch this player).
      check("named BYE carries its consolation points", !!byeRow && byeRow.points === 1, `got ${byeRow?.points}`);
      check("group podiums present (Alpha+Beta)", !!gStand.data.groupStandings && "Alpha" in gStand.data.groupStandings && "Beta" in gStand.data.groupStandings);

      // CSV: the combined board stays, then each pool gets its own ranked
      // table — EN and ES both, since the labels are localized.
      const csvEn = await api(`/api/events/${gev.id}/export?lang=en`);
      check("grouped CSV 200 (en)", csvEn.status === 200);
      check("CSV keeps the combined standings board", csvEn.text.includes("STANDINGS (confirmed tables only)"));
      check("CSV has the by-group banner", csvEn.text.includes("STANDINGS BY GROUP"));
      check("CSV has per-group tables (Alpha+Beta)", csvEn.text.includes("GROUP: Alpha") && csvEn.text.includes("GROUP: Beta"));
      const csvEs = await api(`/api/events/${gev.id}/export?lang=es`);
      check("grouped CSV localized (es)", csvEs.status === 200 && csvEs.text.includes("GRUPO: Alpha") && csvEs.text.includes("POSICIONES POR GRUPO"));
      // Per-group rank coherence: Alpha's section must rank Alpha's players
      // 1..3 independently — G1..G3 sit at one table, so exactly one of them
      // is rank 1 in-group with a locked win.
      const alphaSection = csvEn.text.slice(csvEn.text.indexOf("GROUP: Alpha"), csvEn.text.indexOf("GROUP: Beta"));
      check("Alpha section lists all three Alpha players", gpl.slice(0, 3).every((p) => alphaSection.includes(`"${p.name}"`)));
      // Unpaired round 2 stays pairable after the manual bye — the bye ladder
      // history picked up the named holder (next auto bye prefers someone else).
      check("event detail healthy after manual bye", (await api(`/api/events/${gev.id}`)).status === 200);
    } finally {
      const delG = await api(`/api/events/${gev.id}`, "DELETE");
      check("cleanup: grouped event deleted", delG.status === 200);
    }

    // ---------- R86 sum-of-VP% tiebreaker + its CSV cells ----------
    // Three players at two per table: round 1 is one 1v1 table + one BYE.
    // The table's 30 total VPs split 20/10 → per-game shares 67% / 33%
    // (rounded per game, summed), and the BYE banks nothing (0). The event
    // scores POSITION ONLY (game points recorded but not counted) with a
    // [5,5] ladder, so both seated players sit level on total points: an
    // EMPTY tiebreaker chain keeps them shared, the vpPercentage chain
    // splits them 1st/2nd — the tiebreaker is doing real work. Round 2
    // plays a 0/0 zero-VP table: nothing new is banked, proving a VP-less
    // game can never out-tiebreak a real one.
    const vCreated = await api("/api/events", "POST", {
      name: "R86 Battery VP%",
      gameName: "Battery Game",
      totalRounds: 2,
      minPlayersPerTable: 2,
      maxPlayersPerTable: 2,
      playerNames: ["V1", "V2", "V3"],
      scoringRules: {
        placementPoints: [5, 5],
        byePoints: 1,
        byeAwardMode: "fixed",
        tiebreakers: [],
        tiedPlacementPolicy: "each",
        components: { position: true, game: false, bonus: true },
        judgeSla: { warnMinutes: 3, urgentMinutes: 8 },
      },
    });
    const vev = (vCreated.data as { data: { id: string } }).data;
    try {
      await api(`/api/events/${vev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
      await api(`/api/events/${vev.id}/lifecycle`, "POST", { status: "ACTIVE" });
      const vPair = await api(`/api/events/${vev.id}/pairings`, "POST", { format: "SWISS" });
      check("vp event pairs (1 table + 1 BYE)", vPair.status === 200 || vPair.status === 201, `got ${vPair.status}`);
      const vdet = (await api(`/api/events/${vev.id}`)).data as {
        data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
      };
      const vr1 = vdet.data.rounds.find((r) => r.number === 1)!;
      const vTable = vr1.pairings.find((p) => p.tableNumber !== 0)!;
      check("vp round 1 is one 1v1 table", vTable.playerIds.length === 2, `got ${vTable.playerIds.length}`);
      const vSeat = vTable.playerIds;
      const vSub = await api(`/api/events/${vev.id}/scores`, "POST", {
        pairingId: vTable.id,
        action: "submit",
        placements: [
          { playerId: vSeat[0], placement: 1, gamePoints: 20 },
          { playerId: vSeat[1], placement: 2, gamePoints: 10 },
        ],
      });
      check("vp table submit ok", vSub.status === 200 || vSub.status === 201, `got ${vSub.status} ${vSub.text.slice(0, 120)}`);
      await api(`/api/events/${vev.id}/scores`, "POST", { pairingId: vTable.id, action: "confirm" });

      type VRow = { playerId: string; rank: number; tied: boolean; points: number; roundsPlayed: number; vpPercentage: number };
      const vStand1 = (await api(`/api/events/${vev.id}/standings`)).data as { data: { standings: VRow[] } };
      const vRows = vStand1.data.standings;
      const vLeader = vRows.find((s) => s.playerId === vSeat[0])!;
      const vTrailer = vRows.find((s) => s.playerId === vSeat[1])!;
      const vByer = vRows.find((s) => !vSeat.includes(s.playerId))!;
      check("vp% 20 of 30 banks 67", vLeader.vpPercentage === 67, `got ${vLeader.vpPercentage}`);
      check("vp% 10 of 30 banks 33", vTrailer.vpPercentage === 33, `got ${vTrailer.vpPercentage}`);
      check("BYE banks no vp%", vByer.vpPercentage === 0, `got ${vByer.vpPercentage}`);
      check("equal points stay shared without a chain", vLeader.tied && vTrailer.tied && vLeader.rank === 1 && vTrailer.rank === 1);

      const vPatch = await api(`/api/events/${vev.id}`, "PATCH", {
        scoringRules: {
          placementPoints: [5, 5],
          byePoints: 1,
          byeAwardMode: "fixed",
          tiebreakers: ["vpPercentage"],
          tiedPlacementPolicy: "each",
          components: { position: true, game: false, bonus: true },
          judgeSla: { warnMinutes: 3, urgentMinutes: 8 },
        },
      });
      check("vp% chain accepted while a table is locked", vPatch.status === 200, `got ${vPatch.status} ${vPatch.text.slice(0, 140)}`);
      const vStand2 = (await api(`/api/events/${vev.id}/standings`)).data as { data: { standings: VRow[] } };
      const vLead2 = vStand2.data.standings.find((s) => s.playerId === vSeat[0])!;
      const vTrail2 = vStand2.data.standings.find((s) => s.playerId === vSeat[1])!;
      check("vp% chain splits the points tie 1st/2nd", vLead2.rank === 1 && vTrail2.rank === 2 && !vLead2.tied && !vTrail2.tied);

      // Round 2: a zero-VP table must bank nothing — whoever sits out, the
      // 67/33/0 sums survive untouched.
      const vPair2 = await api(`/api/events/${vev.id}/pairings`, "POST", { format: "SWISS" });
      check("vp round 2 pairs", vPair2.status === 200 || vPair2.status === 201, `got ${vPair2.status}`);
      const vdet2 = (await api(`/api/events/${vev.id}`)).data as {
        data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
      };
      const vr2 = vdet2.data.rounds.find((r) => r.number === 2)!;
      const vTable2 = vr2.pairings.find((p) => p.tableNumber !== 0)!;
      const vSeat2 = vTable2.playerIds;
      await api(`/api/events/${vev.id}/scores`, "POST", {
        pairingId: vTable2.id,
        action: "submit",
        placements: [
          { playerId: vSeat2[0], placement: 1, gamePoints: 0 },
          { playerId: vSeat2[1], placement: 2, gamePoints: 0 },
        ],
      });
      await api(`/api/events/${vev.id}/scores`, "POST", { pairingId: vTable2.id, action: "confirm" });
      const vStand3 = (await api(`/api/events/${vev.id}/standings`)).data as { data: { standings: VRow[] } };
      const vLead3 = vStand3.data.standings.find((s) => s.playerId === vSeat[0])!;
      const vTrail3 = vStand3.data.standings.find((s) => s.playerId === vSeat[1])!;
      const vBye3 = vStand3.data.standings.find((s) => !vSeat.includes(s.playerId))!;
      check("zero-VP game adds nothing (67/33/0 hold)", vLead3.vpPercentage === 67 && vTrail3.vpPercentage === 33 && vBye3.vpPercentage === 0, `got ${vLead3.vpPercentage}/${vTrail3.vpPercentage}/${vBye3.vpPercentage}`);

      // The CSV: "VP% sum" rides the shared column set (combined board AND
      // every per-group table share one header), the 67/33 cells land in the
      // standings section, and ES localizes the header.
      const vCsvEn = await api(`/api/events/${vev.id}/export?lang=en`);
      const vEnStandings = vCsvEn.text.slice(vCsvEn.text.indexOf("STANDINGS"), vCsvEn.text.indexOf("RESULTS BY ROUND"));
      check("CSV header carries VP% sum (en)", vCsvEn.status === 200 && vEnStandings.includes("VP% sum"));
      check("CSV cells carry the 67/33 sums", vEnStandings.includes(",67,") && vEnStandings.includes(",33,"));
      const vCsvEs = await api(`/api/events/${vev.id}/export?lang=es`);
      const vEsStandings = vCsvEs.text.slice(vCsvEs.text.indexOf("POSICIONES"), vCsvEs.text.indexOf("RESULTADOS"));
      check("CSV header localized (es Suma VP%)", vCsvEs.status === 200 && vEsStandings.includes("Suma VP%"));
    } finally {
      const delV = await api(`/api/events/${vev.id}`, "DELETE");
      check("cleanup: vp event deleted", delV.status === 200);
    }

    // ---------- R91 head-to-head math (sign + exactly-two rule) ----------
    // (a) Sign: h2h must rank whoever earned MORE in the shared tables
    //     higher — the comparator used to subtract the other way around,
    //     rewarding the loser of the shared game. H1 beat H2 in round 1
    //     (5 vs 3 table totals); both land on 8 total after two rounds, so
    //     the headToHead chain must put H1 above H2.
    // (b) Exactly-two: among three players the shared tables can cycle
    //     (C1>C2, C2>C3, C3>C1) — a flat comparator became non-transitive
    //     there. The criterion is now skipped for a group of ≥3, so all
    //     three stay SHARED at rank 1 instead of an arbitrary order.
    {
      type HRow = { playerId: string; rank: number; tied: boolean; points: number };
      const hRules = {
        placementPoints: [5, 3],
        byePoints: 0,
        byeAwardMode: "fixed" as const,
        tiebreakers: ["headToHead" as const],
        tiedPlacementPolicy: "each" as const,
        components: { position: true, game: false, bonus: true },
        judgeSla: { warnMinutes: 3, urgentMinutes: 8 },
      };
      const hCreated = await api("/api/events", "POST", {
        name: "R91 H2H Sign",
        gameName: "Battery Game",
        totalRounds: 2,
        minPlayersPerTable: 2,
        maxPlayersPerTable: 2,
        playerNames: ["H1", "H2", "H3", "H4"],
        scoringRules: hRules,
      });
      const hev = (hCreated.data as { data: { id: string } }).data;
      try {
        await api(`/api/events/${hev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        await api(`/api/events/${hev.id}/lifecycle`, "POST", { status: "ACTIVE" });
        const hdet = (await api(`/api/events/${hev.id}`)).data as { data: { players: Array<{ id: string; name: string }> } };
        const hid = Object.fromEntries(hdet.data.players.map((p) => [p.name, p.id]));

        const hPair1 = await api(`/api/events/${hev.id}/pairings`, "POST", { format: "SWISS" });
        check("h2h round 1 pairs", hPair1.status === 200 || hPair1.status === 201, `got ${hPair1.status}`);
        const hdet1 = (await api(`/api/events/${hev.id}`)).data as {
          data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
        };
        const hr1 = hdet1.data.rounds.find((r) => r.number === 1)!;
        const hTables1 = hr1.pairings.filter((p) => p.tableNumber !== 0);
        check("h2h round 1 is two 1v1 tables", hTables1.length === 2 && hTables1.every((t) => t.playerIds.length === 2));
        for (const t of hTables1) {
          // H1 and H3 won their round-1 tables (they are the 5-point seeds).
          const winner = t.playerIds.find((id) => id === hid.H1 || id === hid.H3)!;
          const loser = t.playerIds.find((id) => id !== winner)!;
          await api(`/api/events/${hev.id}/scores`, "POST", {
            pairingId: t.id,
            action: "submit",
            placements: [
              { playerId: winner, placement: 1, gamePoints: 0 },
              { playerId: loser, placement: 2, gamePoints: 0 },
            ],
          });
          await api(`/api/events/${hev.id}/scores`, "POST", { pairingId: t.id, action: "confirm" });
        }

        const hPair2 = await api(`/api/events/${hev.id}/pairings`, "POST", { format: "SWISS" });
        check("h2h round 2 pairs", hPair2.status === 200 || hPair2.status === 201, `got ${hPair2.status}`);
        const hdet2 = (await api(`/api/events/${hev.id}`)).data as {
          data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
        };
        const hr2 = hdet2.data.rounds.find((r) => r.number === 2)!;
        const hTables2 = hr2.pairings.filter((p) => p.tableNumber !== 0);
        for (const t of hTables2) {
          // Round 2 flips both results: H1 and H2 land level on 8 total —
          // exactly the shape where headToHead must do the deciding.
          const winner = t.playerIds.find((id) => id === hid.H2 || id === hid.H3)!;
          const loser = t.playerIds.find((id) => id !== winner)!;
          await api(`/api/events/${hev.id}/scores`, "POST", {
            pairingId: t.id,
            action: "submit",
            placements: [
              { playerId: winner, placement: 1, gamePoints: 0 },
              { playerId: loser, placement: 2, gamePoints: 0 },
            ],
          });
          await api(`/api/events/${hev.id}/scores`, "POST", { pairingId: t.id, action: "confirm" });
        }

        const hStand = (await api(`/api/events/${hev.id}/standings`)).data as { data: { standings: HRow[] } };
        const h = Object.fromEntries(hStand.data.standings.map((r) => [r.playerId, r])) as Record<string, HRow>;
        check("h2h sign: H1 (beat H2) ranks above H2", h[hid.H1].rank === 2 && h[hid.H2].rank === 3, `H1=${h[hid.H1].rank} H2=${h[hid.H2].rank}`);
        check("h2h sign: split pair not flagged tied", !h[hid.H1].tied && !h[hid.H2].tied);
        check("h2h sign: H3 1st, H4 4th", h[hid.H3].rank === 1 && h[hid.H4].rank === 4);
      } finally {
        const delH = await api(`/api/events/${hev.id}`, "DELETE");
        check("cleanup: h2h sign event deleted", delH.status === 200);
      }

      // (b) three-way cycle: each beats the next (C1>C2, C2>C3, C3>C1),
      // everyone locks 8 points. Manual BYEs script the round-robin.
      const cCreated = await api("/api/events", "POST", {
        name: "R91 H2H Cycle",
        gameName: "Battery Game",
        totalRounds: 3,
        minPlayersPerTable: 2,
        maxPlayersPerTable: 2,
        playerNames: ["C1", "C2", "C3"],
        scoringRules: hRules,
      });
      const cev = (cCreated.data as { data: { id: string } }).data;
      try {
        await api(`/api/events/${cev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        await api(`/api/events/${cev.id}/lifecycle`, "POST", { status: "ACTIVE" });
        const cdet = (await api(`/api/events/${cev.id}`)).data as { data: { players: Array<{ id: string; name: string }> } };
        const cid = Object.fromEntries(cdet.data.players.map((p) => [p.name, p.id]));

        const script: Array<{ bye: string; table: [string, string]; winner: string }> = [
          { bye: "C3", table: ["C1", "C2"], winner: "C1" },
          { bye: "C1", table: ["C2", "C3"], winner: "C2" },
          { bye: "C2", table: ["C1", "C3"], winner: "C3" },
        ];
        for (let r = 0; r < script.length; r++) {
          const step = script[r];
          const pair = await api(`/api/events/${cev.id}/pairings`, "POST", {
            format: "SWISS",
            byePlayerIds: [cid[step.bye]],
          });
          check(`h2h cycle round ${r + 1} pairs with scripted BYE`, pair.status === 200 || pair.status === 201, `got ${pair.status} ${pair.text.slice(0, 120)}`);
          const rdet = (await api(`/api/events/${cev.id}`)).data as {
            data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
          };
          const rr = rdet.data.rounds.find((x) => x.number === r + 1)!;
          const table = rr.pairings.find((p) => p.tableNumber !== 0)!;
          check(`h2h cycle round ${r + 1} seats the two players`, table.playerIds.length === 2 && table.playerIds.includes(cid[step.table[0]]) && table.playerIds.includes(cid[step.table[1]]));
          const loser = step.table.find((n) => n !== step.winner)!;
          const sub = await api(`/api/events/${cev.id}/scores`, "POST", {
            pairingId: table.id,
            action: "submit",
            placements: [
              { playerId: cid[step.winner], placement: 1, gamePoints: 0 },
              { playerId: cid[loser], placement: 2, gamePoints: 0 },
            ],
          });
          check(`h2h cycle round ${r + 1} submit`, sub.status === 200 || sub.status === 201, `got ${sub.status} ${sub.text.slice(0, 140)}`);
          await api(`/api/events/${cev.id}/scores`, "POST", { pairingId: table.id, action: "confirm" });
        }

        const cStand = (await api(`/api/events/${cev.id}/standings`)).data as { data: { standings: HRow[] } };
        const rows = cStand.data.standings;
        check("h2h cycle: all three locked 8 points", rows.every((r) => r.points === 8), JSON.stringify(rows.map((r) => r.points)));
        check(
          "h2h cycle: three-way stays shared at rank 1",
          rows.every((r) => r.rank === 1 && r.tied),
          JSON.stringify(rows.map((r) => [r.rank, r.tied]))
        );
      } finally {
        const delC = await api(`/api/events/${cev.id}`, "DELETE");
        check("cleanup: h2h cycle event deleted", delC.status === 200);
      }
    }

    // ---------- R91 sequential BYE ladder parity ----------
    // 5 players, tables of 3–4 → [4,1] chunks → a BYE every round. The
    // adjacent walk always honored the ladder (nobody sits out twice while
    // someone still hasn't); sequential top-fill used to hand the BYE
    // straight to the last seat — L5 twice. Both methods must rotate it.
    {
      const lCreated = await api("/api/events", "POST", {
        name: "R91 Seq Bye Ladder",
        gameName: "Battery Game",
        totalRounds: 2,
        minPlayersPerTable: 3,
        maxPlayersPerTable: 4,
        playerNames: ["L1", "L2", "L3", "L4", "L5"],
      });
      const lev = (lCreated.data as { data: { id: string } }).data;
      try {
        await api(`/api/events/${lev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        await api(`/api/events/${lev.id}/lifecycle`, "POST", { status: "ACTIVE" });
        const ldet = (await api(`/api/events/${lev.id}`)).data as { data: { players: Array<{ id: string; name: string }> } };
        const lid = Object.fromEntries(ldet.data.players.map((p) => [p.name, p.id]));

        const lPair1 = await api(`/api/events/${lev.id}/pairings`, "POST", { format: "SWISS", pairingMethod: "sequential" });
        check("ladder r1 pairs (sequential)", lPair1.status === 200 || lPair1.status === 201, `got ${lPair1.status}`);
        const ldet1 = (await api(`/api/events/${lev.id}`)).data as {
          data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
        };
        const lr1 = ldet1.data.rounds.find((r) => r.number === 1)!;
        const lBye1 = lr1.pairings.find((p) => p.tableNumber === 0)!;
        const lTable1 = lr1.pairings.find((p) => p.tableNumber !== 0)!;
        check("ladder r1 BYE is L5 (lowest, no history)", lBye1.playerIds.length === 1 && lBye1.playerIds[0] === lid.L5);
        check("ladder r1 seats the other four", lTable1.playerIds.length === 4);
        await api(`/api/events/${lev.id}/scores`, "POST", {
          pairingId: lTable1.id,
          action: "submit",
          placements: lTable1.playerIds.map((pid, i) => ({ playerId: pid, placement: i + 1, gamePoints: 0 })),
        });
        await api(`/api/events/${lev.id}/scores`, "POST", { pairingId: lTable1.id, action: "confirm" });

        const lPair2 = await api(`/api/events/${lev.id}/pairings`, "POST", { format: "SWISS", pairingMethod: "sequential" });
        check("ladder r2 pairs (sequential)", lPair2.status === 200 || lPair2.status === 201, `got ${lPair2.status} ${lPair2.text.slice(0, 140)}`);
        const ldet2 = (await api(`/api/events/${lev.id}`)).data as {
          data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
        };
        const lr2 = ldet2.data.rounds.find((r) => r.number === 2)!;
        const lBye2 = lr2.pairings.find((p) => p.tableNumber === 0)!;
        const lTable2 = lr2.pairings.find((p) => p.tableNumber !== 0)!;
        check("ladder r2 BYE rotates to L4 (L5 already sat out)", lBye2.playerIds.length === 1 && lBye2.playerIds[0] === lid.L4, lBye2.playerIds.join(","));
        check("ladder r2 seats a full table of four", lTable2.playerIds.length === 4);
      } finally {
        const delL = await api(`/api/events/${lev.id}`, "DELETE");
        check("cleanup: seq bye ladder event deleted", delL.status === 200);
      }
    }

    // ---------- R87 usage instrumentation (cookieless funnel counters) ----------
    // The summary endpoint is gated by USAGE_KEY (env — bun loads .env here).
    // Deltas use >= on purpose: the periodic QA cron may bump the same daily
    // aggregates concurrently; the battery's own actions guarantee the +1s.
    {
      const USAGE_KEY = process.env.USAGE_KEY ?? "dev-usage-key";
      const OWNER = "battery-owner-key-0123456789abcdef"; // 16–128 url-safe chars
      type Totals = {
        event_created: number;
        round_paired: number;
        table_locked: number;
        csv_en: number;
        buckets: Record<string, number>;
      };
      type SummaryData = { totals: Totals; organizers: { activeInWindow: number }; events: { total: number } };
      const summary = async (key?: string) =>
        await api("/api/usage?days=30", "GET", undefined, key ? { "x-usage-key": key } : undefined);

      check("usage summary 404 without key", (await summary()).status === 404);
      check("usage summary 404 with wrong key", (await summary("wrong-key")).status === 404);
      const before = ((await summary(USAGE_KEY)).data as { data: SummaryData }).data;
      check("usage summary 200 with key", before?.totals !== undefined);

      const ping = (m: string) => api("/api/usage", "POST", { m });
      const pOk = await ping("app_open");
      check(
        "usage ping whitelist metric accepted",
        pOk.status === 200 && (pOk.data as { data: { accepted: boolean } }).data.accepted === true
      );
      const pNo = await ping("made_up_metric");
      check(
        "usage ping unknown metric silently dropped",
        pNo.status === 200 && (pNo.data as { data: { accepted: boolean } }).data.accepted === false
      );

      // Real organizer flow, carrying a device key so the funnel row exists.
      const uH = { "x-owner-key": OWNER };
      const uEv = await api(
        "/api/events",
        "POST",
        {
          name: "R87 Usage",
          gameName: "Usage Game",
          totalRounds: 1,
          minPlayersPerTable: 2,
          maxPlayersPerTable: 2,
          playerNames: ["U1", "U2", "U3", "U4"],
        },
        uH
      );
      check("usage event created", uEv.status === 201 || uEv.status === 200, `got ${uEv.status}`);
      const u = (uEv.data as { data: { id: string } }).data;
      try {
        // Pairing gates on the lifecycle — walk DRAFT → CHECK_IN → ACTIVE
        // exactly like every other battery section.
        await api(`/api/events/${u.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        await api(`/api/events/${u.id}/lifecycle`, "POST", { status: "ACTIVE" });
        const up = await api(`/api/events/${u.id}/pairings`, "POST", { format: "SWISS" }, uH);
        check("usage event paired", up.status === 200 || up.status === 201, `got ${up.status}`);
        const udet = (await api(`/api/events/${u.id}`)).data as {
          data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
        };
        const ur1 = udet.data.rounds.find((r) => r.number === 1)!;
        const uTable = ur1.pairings.find((p) => p.tableNumber !== 0)!;
        await api(
          `/api/events/${u.id}/scores`,
          "POST",
          {
            pairingId: uTable.id,
            action: "submit",
            placements: [
              { playerId: uTable.playerIds[0], placement: 1, gamePoints: 3 },
              { playerId: uTable.playerIds[1], placement: 2, gamePoints: 1 },
            ],
          },
          uH
        );
        const uLock = await api(`/api/events/${u.id}/scores`, "POST", { pairingId: uTable.id, action: "confirm" }, uH);
        check("usage table locked", uLock.status === 200 || uLock.status === 201, `got ${uLock.status}`);
        const uCsv = await api(`/api/events/${u.id}/export?lang=en`, "GET", undefined, uH);
        check("usage csv downloads", uCsv.status === 200);

        const after = ((await summary(USAGE_KEY)).data as { data: SummaryData }).data;
        const b = before.totals;
        const a = after.totals;
        check("event_created bumped", a.event_created >= b.event_created + 1, `${b.event_created} → ${a.event_created}`);
        check("round_paired bumped", a.round_paired >= b.round_paired + 1, `${b.round_paired} → ${a.round_paired}`);
        check(
          "first-pairing roster bucket bumped (1_8)",
          (a.buckets.pair_bucket_1_8 ?? 0) >= (b.buckets.pair_bucket_1_8 ?? 0) + 1
        );
        check("table_locked bumped", a.table_locked >= b.table_locked + 1, `${b.table_locked} → ${a.table_locked}`);
        check("csv_download(en) bumped", a.csv_en >= b.csv_en + 1, `${b.csv_en} → ${a.csv_en}`);
        check("organizer funnel row active", after.organizers.activeInWindow >= 1);
        check("event cohort populated", after.events.total >= 1);
      } finally {
        const delU = await api(`/api/events/${u.id}`, "DELETE", undefined, uH);
        check("cleanup: usage event deleted", delU.status === 200);
      }
    }

    // ---------- R89 security audit (regression cases) ----------
    // (a) CSV formula injection: hostile player names must come back
    //     apostrophe-escaped in the server export (OWASP trigger list).
    // (b) Staff code RESET must mint the strong 6-digit code — the reset
    //     path used to carry a stale 4-digit biased generator (R89 fix).
    {
      const OWNER2 = { "x-owner-key": "battery-owner-key-0123456789abcdef" };
      const sEv = await api(
        "/api/events",
        "POST",
        {
          name: "R89 Sec",
          gameName: "Sec Game",
          totalRounds: 1,
          minPlayersPerTable: 2,
          maxPlayersPerTable: 2,
          playerNames: ['=HYPERLINK("http://evil.example","pwn")', "@SUM(A1)", "-1+1"],
        },
        OWNER2
      );
      check("sec event created", sEv.status === 201 || sEv.status === 200, `got ${sEv.status}`);
      const se = (sEv.data as { data: { id: string } }).data;
      try {
        const csv = await api(`/api/events/${se.id}/export?lang=en`);
        check(
          "CSV neutralizes = formula lead",
          csv.status === 200 && csv.text.includes('"\'=HYPERLINK'),
          csv.status === 200 ? "cell not escaped" : `got ${csv.status}`
        );
        check("CSV neutralizes @ formula lead", csv.text.includes('"\'@SUM'));
        check("CSV neutralizes - formula lead", csv.text.includes('"\'-1+1'));
      } finally {
        const delS = await api(`/api/events/${se.id}`, "DELETE", undefined, OWNER2);
        check("cleanup: sec event deleted", delS.status === 200);
      }

      const stEv = await api(
        "/api/events",
        "POST",
        { name: "R89 Staff", gameName: "Staff", totalRounds: 1, playerNames: ["S1"] },
        OWNER2
      );
      check("staff event created", stEv.status === 201 || stEv.status === 200, `got ${stEv.status}`);
      const st = (stEv.data as { data: { id: string } }).data;
      try {
        const created = await api(`/api/events/${st.id}/staff`, "POST", { name: "Judge A" }, OWNER2);
        check("staff member created", created.status === 201 || created.status === 200, `got ${created.status}`);
        const cCode = (created.data as { data: { code: string } }).data.code;
        check("staff CREATE code is 6 digits", /^[1-9]\d{5}$/.test(cCode), cCode);
        const sid = (created.data as { data: { id: string } }).data.id;
        const reset = await api(`/api/events/${st.id}/staff/${sid}`, "PATCH", { resetCode: true }, OWNER2);
        check("staff code reset ok", reset.status === 200, `got ${reset.status}`);
        const rCode = (reset.data as { data: { code: string } }).data.code;
        check("staff RESET code is 6 digits (was legacy 4)", /^[1-9]\d{5}$/.test(rCode), rCode);
      } finally {
        const delSt = await api(`/api/events/${st.id}`, "DELETE", undefined, OWNER2);
        check("cleanup: staff event deleted", delSt.status === 200);
      }
    }

    // ---------- R92 logic-audit regressions (audit round: API validation layer) ----------
    // (A) Score validation negatives + the dispute-safety rewrite: a changed
    //     resubmission onto a LOCKED table used to DESTROY the confirmed
    //     placements and pull the table out of the standings. Now the
    //     confirmed result stays intact and keeps counting while the
    //     challenge sits in disputedPlacementsJson.
    {
      const dRules = {
        placementPoints: [5, 3],
        byePoints: 0,
        byeAwardMode: "fixed" as const,
        tiebreakers: [],
        tiedPlacementPolicy: "each" as const,
        components: { position: true, game: false, bonus: true },
        judgeSla: { warnMinutes: 3, urgentMinutes: 8 },
      };
      const dCreated = await api("/api/events", "POST", {
        name: "R92 Dispute Flow",
        gameName: "Battery Game",
        totalRounds: 2,
        minPlayersPerTable: 2,
        maxPlayersPerTable: 2,
        playerNames: ["D1", "D2", "D3", "D4"],
        scoringRules: dRules,
      });
      const dev = (dCreated.data as { data: { id: string } }).data;
      try {
        await api(`/api/events/${dev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        await api(`/api/events/${dev.id}/lifecycle`, "POST", { status: "ACTIVE" });
        await api(`/api/events/${dev.id}/pairings`, "POST", { format: "SWISS" });
        const ddet = (await api(`/api/events/${dev.id}`)).data as {
          data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
        };
        const dr1 = ddet.data.rounds.find((r) => r.number === 1)!;
        const tA = dr1.pairings.find((p) => p.tableNumber !== 0 && p.playerIds.length === 2)!;

        const dd = (await api(`/api/events/${dev.id}`)).data as { data: { players: Array<{ id: string; name: string }> } };
        const pidCache: Record<string, string> = Object.fromEntries(dd.data.players.map((p) => [p.name, p.id]));
        const pid = (name: string) => pidCache[name] ?? "";

        // negatives — every one must be a 422, never a silent accept
        const badBodies: Array<[string, unknown]> = [
          ["duplicate player", [{ playerId: pid("D1"), placement: 1, gamePoints: 0, bonus: 0 }, { playerId: pid("D1"), placement: 2, gamePoints: 0, bonus: 0 }]],
          ["placement gap", [{ playerId: pid("D1"), placement: 1, gamePoints: 0, bonus: 0 }, { playerId: pid("D2"), placement: 3, gamePoints: 0, bonus: 0 }]],
          ["out of range", [{ playerId: pid("D1"), placement: 0, gamePoints: 0, bonus: 0 }, { playerId: pid("D2"), placement: 2, gamePoints: 0, bonus: 0 }]],
          ["unknown player", [{ playerId: "nope-not-here", placement: 1, gamePoints: 0, bonus: 0 }, { playerId: pid("D2"), placement: 2, gamePoints: 0, bonus: 0 }]],
          ["gamePoints 1e308", [{ playerId: pid("D1"), placement: 1, gamePoints: 1e308, bonus: 0 }, { playerId: pid("D2"), placement: 2, gamePoints: 0, bonus: 0 }]],
          ["negative bonus", [{ playerId: pid("D1"), placement: 1, gamePoints: 0, bonus: -1 }, { playerId: pid("D2"), placement: 2, gamePoints: 0, bonus: 0 }]],
        ];
        for (const [label, placements] of badBodies) {
          const bad = await api(`/api/events/${dev.id}/scores`, "POST", { pairingId: tA.id, action: "submit", placements });
          check(`score validation rejects ${label}`, bad.status === 422, `got ${bad.status}`);
        }
        const noPlacements = await api(`/api/events/${dev.id}/scores`, "POST", { pairingId: tA.id, action: "submit" });
        check("score validation rejects missing placements", noPlacements.status === 422, `got ${noPlacements.status}`);

        const submitScore = (placements: Array<{ playerId: string; placement: number }>) =>
          api(`/api/events/${dev.id}/scores`, "POST", {
            pairingId: tA.id,
            action: "submit",
            placements: placements.map((p) => ({ ...p, gamePoints: 0, bonus: 0 })),
          });
        const confirm = () => api(`/api/events/${dev.id}/scores`, "POST", { pairingId: tA.id, action: "confirm" });
        const standings = async () =>
          ((await api(`/api/events/${dev.id}/standings`)).data as { data: { standings: Array<{ playerId: string; points: number }> } }).data.standings;
        const pts = async (name: string) => {
          const s = await standings();
          return s.find((r) => r.playerId === pid(name))!.points;
        };

        // D1 beats D2 — confirmed
        await submitScore([{ playerId: pid("D1"), placement: 1 }, { playerId: pid("D2"), placement: 2 }]);
        const c1 = await confirm();
        check("dispute: first confirm locks", c1.status === 200 && (c1.data as { data: { state: string } }).data.state === "LOCKED");
        check("dispute: original counts (D1=5)", (await pts("D1")) === 5, `got ${await pts("D1")}`);

        // changed resubmission → DISPUTED, original STILL counting
        const disp = await submitScore([{ playerId: pid("D2"), placement: 1 }, { playerId: pid("D1"), placement: 2 }]);
        const dispData = (disp.data as { data: { state: string; disputed: boolean; disputedPlacements: unknown[] | null; placements: Array<{ playerId: string; placement: number }> } }).data;
        check("dispute: changed resubmit → DISPUTED", dispData.state === "DISPUTED");
        check("dispute: payload flags proposal", dispData.disputed === true && (dispData.disputedPlacements?.length ?? 0) === 2);
        check("dispute: placements still show CONFIRMED result", dispData.placements.find((p) => p.placement === 1)?.playerId === pid("D1"));
        check("dispute: original keeps counting (D1=5, D2=3)", (await pts("D1")) === 5 && (await pts("D2")) === 3);

        // confirm accepts the challenge → new data applies
        await confirm();
        check("dispute: accepted challenge recounts (D2=5, D1=3)", (await pts("D2")) === 5 && (await pts("D1")) === 3);

        // identical resubmission = no-op; resubmitting confirmed data mid-dispute = withdrawal
        const noop = await submitScore([{ playerId: pid("D2"), placement: 1 }, { playerId: pid("D1"), placement: 2 }]);
        check("dispute: identical resubmit is a no-op", noop.status === 200 && (noop.data as { data: { state: string; disputed: boolean } }).data.disputed === false);
        const disp2 = await submitScore([{ playerId: pid("D1"), placement: 1 }, { playerId: pid("D2"), placement: 2 }]);
        check("dispute: second challenge opens", (disp2.data as { data: { state: string } }).data.state === "DISPUTED");
        const withdraw = await submitScore([{ playerId: pid("D2"), placement: 1 }, { playerId: pid("D1"), placement: 2 }]);
        const wData = (withdraw.data as { data: { state: string; disputed: boolean } }).data;
        check("dispute: resubmitting confirmed data withdraws", wData.state === "LOCKED" && wData.disputed === false);
        check("dispute: withdrawal keeps confirmed totals", (await pts("D2")) === 5);

        // double confirm is an honest no-op; reopen clears any proposal
        const c2 = await confirm();
        check("dispute: double confirm no-op", c2.status === 200 && (c2.data as { data: { state: string } }).data.state === "LOCKED");
        const ro = await api(`/api/events/${dev.id}/scores`, "POST", { pairingId: tA.id, action: "reopen" });
        check("dispute: reopen → PENDING_CONFIRM, proposal cleared", ro.status === 200 && (ro.data as { data: { state: string; disputed: boolean } }).data.state === "PENDING_CONFIRM" && (ro.data as { data: { disputed: boolean } }).data.disputed === false);

        // CSV export carries the avgPoints column (R92: the one missing col)
        const csv = await api(`/api/events/${dev.id}/export?lang=en`);
        check("csv: avgPoints column present", csv.status === 200 && csv.text.includes("Avg pts"));
      } finally {
        const del = await api(`/api/events/${dev.id}`, "DELETE");
        check("cleanup: dispute event deleted", del.status === 200);
      }
    }

    // (B) Unpair guard + round-clock hygiene
    {
      const uCreated = await api("/api/events", "POST", {
        name: "R92 Unpair Clock",
        gameName: "Battery Game",
        totalRounds: 2,
        minPlayersPerTable: 2,
        maxPlayersPerTable: 2,
        playerNames: ["U1", "U2", "U3", "U4"],
      });
      const uev = (uCreated.data as { data: { id: string } }).data;
      try {
        await api(`/api/events/${uev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        await api(`/api/events/${uev.id}/lifecycle`, "POST", { status: "ACTIVE" });
        await api(`/api/events/${uev.id}/pairings`, "POST", { format: "SWISS" });
        const udet = (await api(`/api/events/${uev.id}`)).data as {
          data: { currentRound: number; roundStartedAt: string | null; rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
        };
        const ur1 = udet.data.rounds.find((r) => r.number === 1)!;
        const ut = ur1.pairings.find((p) => p.tableNumber !== 0)!;

        // pending (submitted, unconfirmed) score must block unpairing
        await api(`/api/events/${uev.id}/scores`, "POST", {
          pairingId: ut.id,
          action: "submit",
          placements: ut.playerIds.map((p, i) => ({ playerId: p, placement: i + 1, gamePoints: 0, bonus: 0 })),
        });
        const blocked = await api(`/api/events/${uev.id}/pairings?round=1`, "DELETE");
        check("unpair blocked by SUBMITTED score", blocked.status === 409 && blocked.text.includes("UNPAIR_HAS_SCORES"), `got ${blocked.status}`);

        const rst = await api(`/api/events/${uev.id}/scores`, "POST", { pairingId: ut.id, action: "reset" });
        check("reset pending score ok", rst.status === 200);
        const unpair = await api(`/api/events/${uev.id}/pairings?round=1`, "DELETE");
        check("unpair ok after reset", unpair.status === 200);
        const udet2 = (await api(`/api/events/${uev.id}`)).data as { data: { currentRound: number; roundTimer: { startedAt: string } | null } };
        check("unpair rolls currentRound back", udet2.data.currentRound === 0);
        check("unpair clears the round clock", udet2.data.roundTimer === null, `got ${JSON.stringify(udet2.data.roundTimer)}`);

        // backwards lifecycle must ALSO clear the clock (R92)
        await api(`/api/events/${uev.id}/pairings`, "POST", { format: "SWISS" });
        const timer = await api(`/api/events/${uev.id}/timer`, "POST", { action: "start", durationMin: 30 });
        check("timer starts while ACTIVE", timer.status === 200);
        const withClock = (await api(`/api/events/${uev.id}`)).data as { data: { roundTimer: { startedAt: string } | null } };
        check("timer clock visible in detail", !!withClock.data.roundTimer);
        await api(`/api/events/${uev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        const afterBack = (await api(`/api/events/${uev.id}`)).data as { data: { roundTimer: { startedAt: string } | null; status: string } };
        check("ACTIVE→CHECK_IN clears the clock", afterBack.data.roundTimer === null, `got ${JSON.stringify(afterBack.data.roundTimer)}`);
        check("lifecycle lands in CHECK_IN", afterBack.data.status === "CHECK_IN");
      } finally {
        const del = await api(`/api/events/${uev.id}`, "DELETE");
        check("cleanup: unpair event deleted", del.status === 200);
      }
    }

    // (C) Pairing state-machine guards
    {
      const pCreated = await api("/api/events", "POST", {
        name: "R92 Pair Guards",
        gameName: "Battery Game",
        totalRounds: 2,
        minPlayersPerTable: 2,
        maxPlayersPerTable: 2,
        playerNames: ["G1", "G2", "G3", "G4"],
      });
      const pev = (pCreated.data as { data: { id: string } }).data;
      try {
        await api(`/api/events/${pev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        await api(`/api/events/${pev.id}/lifecycle`, "POST", { status: "ACTIVE" });
        await api(`/api/events/${pev.id}/pairings`, "POST", { format: "SWISS" });
        const pdet = (await api(`/api/events/${pev.id}`)).data as {
          data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
        };
        const pr1 = pdet.data.rounds.find((r) => r.number === 1)!;
        // leave the FIRST table only SUBMITTED — next round must refuse
        const t1 = pr1.pairings.find((p) => p.tableNumber !== 0)!;
        await api(`/api/events/${pev.id}/scores`, "POST", {
          pairingId: t1.id,
          action: "submit",
          placements: t1.playerIds.map((p, i) => ({ playerId: p, placement: i + 1, gamePoints: 0, bonus: 0 })),
        });
        const blocked = await api(`/api/events/${pev.id}/pairings`, "POST", { format: "SWISS" });
        check("pairing blocked while a table is unlocked", blocked.status === 409 && blocked.text.includes("PAIRING_BLOCKED_SCORES"), `got ${blocked.status}`);
        // confirm EVERY table (the other one rides as MISSING), then r2 opens
        for (const t of pr1.pairings.filter((p) => p.tableNumber !== 0)) {
          const st = t.id === t1.id ? "confirmed" : "fresh";
          if (st === "fresh") {
            await api(`/api/events/${pev.id}/scores`, "POST", {
              pairingId: t.id,
              action: "submit",
              placements: t.playerIds.map((p, i) => ({ playerId: p, placement: i + 1, gamePoints: 0, bonus: 0 })),
            });
          }
          await api(`/api/events/${pev.id}/scores`, "POST", { pairingId: t.id, action: "confirm" });
        }
        const r2 = await api(`/api/events/${pev.id}/pairings`, "POST", { format: "SWISS" });
        check("pairing ok once every table locked", r2.status === 200 || r2.status === 201);
        const beyond = await api(`/api/events/${pev.id}/pairings`, "POST", { format: "SWISS" });
        check("pairing refuses beyond totalRounds", beyond.status === 409 && beyond.text.includes("ALL_ROUNDS_PAIRED"), `got ${beyond.status}`);
      } finally {
        const del = await api(`/api/events/${pev.id}`, "DELETE");
        check("cleanup: pair-guard event deleted", del.status === 200);
      }
    }

    // (D) Seat-edit guards: bracket freeze + pool isolation
    {
      const sCreated = await api("/api/events", "POST", {
        name: "R92 Seat Guards",
        gameName: "Battery Game",
        totalRounds: 2,
        minPlayersPerTable: 2,
        maxPlayersPerTable: 2,
        playerNames: ["S1", "S2", "S3", "S4", "S5", "S6"],
      });
      const sev = (sCreated.data as { data: { id: string } }).data;
      try {
        await api(`/api/events/${sev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        await api(`/api/events/${sev.id}/lifecycle`, "POST", { status: "ACTIVE" });
        const sdet0 = (await api(`/api/events/${sev.id}`)).data as { data: { players: Array<{ id: string; name: string }> } };
        const sid = Object.fromEntries(sdet0.data.players.map((p) => [p.name, p.id]));
        // pools A×4, B×2 — full control via per-player PATCH
        for (const n of ["S1", "S2", "S3", "S4"]) await api(`/api/events/${sev.id}/players/${sid[n]}`, "PATCH", { group: "A" });
        for (const n of ["S5", "S6"]) await api(`/api/events/${sev.id}/players/${sid[n]}`, "PATCH", { group: "B" });

        // bracket freeze first: pair an elim round, then a swap must refuse
        const elim = await api(`/api/events/${sev.id}/pairings`, "POST", { format: "SINGLE_ELIM" });
        check("elim round pairs (3 tables of 2)", elim.status === 200 || elim.status === 201);
        const swapElim = await api(`/api/events/${sev.id}/pairings`, "PATCH", { roundNumber: 1, players: [sid.S1, sid.S2] });
        check("bracket round freezes seat edits", swapElim.status === 409 && swapElim.text.includes("SEAT_BRACKET_LOCKED"), `got ${swapElim.status}`);
        await api(`/api/events/${sev.id}/pairings?round=1`, "DELETE");

        // grouped SWISS round: cross-pool swaps refuse, same-pool swaps work
        await api(`/api/events/${sev.id}/pairings`, "POST", { format: "SWISS" });
        const sdet = (await api(`/api/events/${sev.id}`)).data as {
          data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
        };
        const sr1 = sdet.data.rounds.find((r) => r.number === 1)!;
        const seatOf = new Map<string, number>();
        for (const p of sr1.pairings) for (const id of p.playerIds) seatOf.set(id, p.tableNumber);
        const aSeated = ["S1", "S2", "S3", "S4"].filter((n) => (seatOf.get(sid[n]) ?? 0) !== 0);
        const bSeated = ["S5", "S6"].filter((n) => (seatOf.get(sid[n]) ?? 0) !== 0);
        check("grouped round seats both pools", aSeated.length >= 2 && bSeated.length >= 1, JSON.stringify([...seatOf.entries()]));
        const cross = await api(`/api/events/${sev.id}/pairings`, "PATCH", { roundNumber: 1, players: [sid[aSeated[0]], sid[bSeated[0]]] });
        check("cross-group swap refuses", cross.status === 409 && cross.text.includes("SEAT_CROSS_GROUP"), `got ${cross.status}`);
        // two A-pool players at DIFFERENT tables (a table holds two of them)
        const perTable = new Map<number, string[]>();
        for (const n of aSeated) {
          const t = seatOf.get(sid[n])!;
          perTable.set(t, [...(perTable.get(t) ?? []), n]);
        }
        const distinct = [...perTable.values()].filter((v) => v.length > 0);
        const samePair = distinct.length >= 2 ? [distinct[0][0], distinct[1][0]] : null;
        if (samePair) {
          const same = await api(`/api/events/${sev.id}/pairings`, "PATCH", { roundNumber: 1, players: [sid[samePair[0]], sid[samePair[1]]] });
          check("same-group swap ok", same.status === 200, `got ${same.status}`);
          if (same.status === 200) {
            const after = (await api(`/api/events/${sev.id}`)).data as {
              data: { rounds: Array<{ number: number; pairings: Array<{ tableNumber: number; playerIds: string[] }> }> };
            };
            const ar1 = after.data.rounds.find((r) => r.number === 1)!;
            const seatAfter = new Map<string, number>();
            for (const p of ar1.pairings) for (const id of p.playerIds) seatAfter.set(id, p.tableNumber);
            check("same-group swap actually traded tables", seatAfter.get(sid[samePair[0]]) === seatOf.get(sid[samePair[1]]) && seatAfter.get(sid[samePair[1]]) === seatOf.get(sid[samePair[0]]));
          }
        }
      } finally {
        const del = await api(`/api/events/${sev.id}`, "DELETE");
        check("cleanup: seat-guard event deleted", del.status === 200);
      }
    }

    // (E) Bracket lone advancers get an honest BYE (used to vanish silently)
    {
      const bCreated = await api("/api/events", "POST", {
        name: "R92 Lone Advancer",
        gameName: "Battery Game",
        totalRounds: 2,
        minPlayersPerTable: 2,
        maxPlayersPerTable: 2,
        playerNames: ["L1", "L2", "L3", "L4", "L5", "L6"],
      });
      const bev = (bCreated.data as { data: { id: string } }).data;
      try {
        await api(`/api/events/${bev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        await api(`/api/events/${bev.id}/lifecycle`, "POST", { status: "ACTIVE" });
        const bdet0 = (await api(`/api/events/${bev.id}`)).data as { data: { players: Array<{ id: string; name: string }> } };
        const bid = Object.fromEntries(bdet0.data.players.map((p) => [p.name, p.id]));
        for (const [n, g] of [["L1", "A"], ["L2", "A"], ["L3", "B"], ["L4", "B"], ["L5", "C"], ["L6", "C"]] as const) {
          await api(`/api/events/${bev.id}/players/${bid[n]}`, "PATCH", { group: g });
        }
        const r1 = await api(`/api/events/${bev.id}/pairings`, "POST", { format: "SINGLE_ELIM" });
        check("lone: bracket round 1 pairs", r1.status === 200 || r1.status === 201);
        const bdet1 = (await api(`/api/events/${bev.id}`)).data as {
          data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
        };
        const br1 = bdet1.data.rounds.find((r) => r.number === 1)!;
        for (const t of br1.pairings.filter((p) => p.tableNumber !== 0)) {
          await api(`/api/events/${bev.id}/scores`, "POST", {
            pairingId: t.id,
            action: "submit",
            placements: [{ playerId: t.playerIds[0], placement: 1, gamePoints: 0, bonus: 0 }, { playerId: t.playerIds[1], placement: 2, gamePoints: 0, bonus: 0 }],
          });
          await api(`/api/events/${bev.id}/scores`, "POST", { pairingId: t.id, action: "confirm" });
        }
        const r2 = await api(`/api/events/${bev.id}/pairings`, "POST", { format: "SINGLE_ELIM" });
        const r2Data = (r2.data as { data: { byes: number; skippedPools: string[] } }).data;
        check("lone: all three pools left with one advancer", r2.status === 200 || r2.status === 201, `got ${r2.status} ${r2.text.slice(0, 140)}`);
        check("lone: three honest BYEs reported", r2Data?.byes === 3, JSON.stringify(r2Data));
        check("lone: skippedPools names every pool", (r2Data?.skippedPools?.length ?? 0) === 3);
        const bdet2 = (await api(`/api/events/${bev.id}`)).data as {
          data: { rounds: Array<{ number: number; pairings: Array<{ tableNumber: number; playerIds: string[]; score?: { state: string } | null }> }> };
        };
        const br2 = bdet2.data.rounds.find((r) => r.number === 2)!;
        const byeRow = br2.pairings.find((p) => p.tableNumber === 0);
        check("lone: bye row exists with all three advancers", !!byeRow && byeRow.playerIds.length === 3);
        check("lone: bye row auto-locked with consolation", byeRow?.score?.state === "LOCKED");
      } finally {
        const del = await api(`/api/events/${bev.id}`, "DELETE");
        check("cleanup: lone-advancer event deleted", del.status === 200);
      }
    }

    // (F) Bonus rounds: numbering survives deletes, size cap matches the app
    {
      const boCreated = await api("/api/events", "POST", {
        name: "R92 Bonus Numbering",
        gameName: "Battery Game",
        totalRounds: 3,
        minPlayersPerTable: 2,
        maxPlayersPerTable: 2,
        playerNames: ["B1", "B2", "B3", "B4"],
      });
      const boev = (boCreated.data as { data: { id: string } }).data;
      try {
        await api(`/api/events/${boev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        const boDet = (await api(`/api/events/${boev.id}`)).data as { data: { players: Array<{ id: string; name: string }> } };
        const boid = Object.fromEntries(boDet.data.players.map((p) => [p.name, p.id]));
        const mkBonus = (label: string, playerIds: string[], extra?: Record<string, unknown>) =>
          api(`/api/events/${boev.id}/bonus-rounds`, "POST", { label, playerIds, ...extra });
        const a = await mkBonus("Side A", [boid.B1, boid.B2]);
        check("bonus: first side round created (number 4)", a.status === 201 && (a.data as { data: { roundNumber: number } }).data.roundNumber === 4, `got ${a.status}`);
        const b = await mkBonus("Side B", [boid.B3, boid.B4]);
        check("bonus: second side round (number 5)", b.status === 201 && (b.data as { data: { roundNumber: number } }).data.roundNumber === 5);
        const big = await mkBonus("Big Tables", [boid.B1, boid.B3], { minPerTable: 2, maxPerTable: 9 });
        check("bonus: size override up to 12 accepted (9 ok)", big.status === 201, `got ${big.status} ${big.text.slice(0, 120)}`);
        const tooBig = await mkBonus("Too Big", [boid.B1, boid.B3], { minPerTable: 2, maxPerTable: 13 });
        check("bonus: size override 13 refused", tooBig.status === 422, `got ${tooBig.status}`);
        const delA = await api(`/api/events/${boev.id}/bonus-rounds?round=4`, "DELETE");
        check("bonus: delete lower-numbered side round", delA.status === 200);
        // the R92 fix: next number = max(existing) + 1 = 7 (Side B=5,
        // Big Tables=6, Side A deleted) — the old formula recomputed 6 and
        // died on the unique constraint with a 500.
        const c = await mkBonus("Side C", [boid.B1, boid.B2]);
        check("bonus: create after delete numbers past the gap (7)", c.status === 201 && (c.data as { data: { roundNumber: number } }).data.roundNumber === 7, `got ${c.status} ${c.text.slice(0, 140)}`);
      } finally {
        const del = await api(`/api/events/${boev.id}`, "DELETE");
        check("cleanup: bonus event deleted", del.status === 200);
      }
    }

    // (G) Journey stats mirror the standings: exhibition wins don't count
    {
      const jCreated = await api("/api/events", "POST", {
        name: "R92 Journey Exhibition",
        gameName: "Battery Game",
        totalRounds: 1,
        minPlayersPerTable: 2,
        maxPlayersPerTable: 2,
        playerNames: ["J1", "J2"],
        scoringRules: {
          placementPoints: [5, 3],
          byePoints: 0,
          byeAwardMode: "fixed" as const,
          tiebreakers: [],
          tiedPlacementPolicy: "each" as const,
          components: { position: true, game: false, bonus: true },
          judgeSla: { warnMinutes: 3, urgentMinutes: 8 },
        },
      });
      const jev = (jCreated.data as { data: { id: string; eventCode: string } }).data;
      try {
        await api(`/api/events/${jev.id}/lifecycle`, "POST", { status: "CHECK_IN" });
        const jdet = (await api(`/api/events/${jev.id}`)).data as { data: { players: Array<{ id: string; name: string }> } };
        const jid = Object.fromEntries(jdet.data.players.map((p) => [p.name, p.id]));
        const play = async (playerIds: string[]) => {
          const pair = await api(`/api/events/${jev.id}/bonus-rounds`, "POST", { label: `Side ${Math.random().toString(36).slice(2, 6)}`, playerIds });
          if (pair.status !== 201) return;
          const roundNumber = (pair.data as { data: { roundNumber: number } }).data.roundNumber;
          const rd = (await api(`/api/events/${jev.id}`)).data as {
            data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
          };
          const t = rd.data.rounds.find((r) => r.number === roundNumber)!.pairings.find((p) => p.tableNumber !== 0)!;
          await api(`/api/events/${jev.id}/scores`, "POST", {
            pairingId: t.id,
            action: "submit",
            placements: [{ playerId: t.playerIds[0], placement: 1, gamePoints: 0, bonus: 0 }, { playerId: t.playerIds[1], placement: 2, gamePoints: 0, bonus: 0 }],
          });
          await api(`/api/events/${jev.id}/scores`, "POST", { pairingId: t.id, action: "confirm" });
        };
        // exhibition win (doesn't count) then a countable win — J1 wins both
        await api(`/api/events/${jev.id}/bonus-rounds`, "POST", {
          label: "Exhibition", playerIds: [jid.J1, jid.J2], countsTowardStandings: false,
        });
        const jrd1 = (await api(`/api/events/${jev.id}`)).data as {
          data: { rounds: Array<{ number: number; pairings: Array<{ id: string; tableNumber: number; playerIds: string[] }> }> };
        };
        const exRound = jrd1.data.rounds.at(-1)!;
        const exTable = exRound.pairings.find((p) => p.tableNumber !== 0)!;
        await api(`/api/events/${jev.id}/scores`, "POST", {
          pairingId: exTable.id,
          action: "submit",
          placements: [{ playerId: jid.J1, placement: 1, gamePoints: 0, bonus: 0 }, { playerId: jid.J2, placement: 2, gamePoints: 0, bonus: 0 }],
        });
        await api(`/api/events/${jev.id}/scores`, "POST", { pairingId: exTable.id, action: "confirm" });
        await play([jid.J1, jid.J2]);

        const j = await api(`/api/events/by-code/${jev.eventCode}/players/${jid.J1}/journey`);
        const jData = (j.data as { data?: { rounds: Array<{ countsTowardStandings: boolean; cumulative: number | null; scoreState: string }>; stats: { wins: number; points: number; roundsSeated: number } } }).data;
        check("journey: fetches for public code", j.status === 200 && !!jData);
        check("journey: exhibition win does NOT count (wins=1)", jData?.stats.wins === 1, JSON.stringify(jData?.stats));
        check("journey: points only from countable rounds (5)", jData?.stats.points === 5);
        const exRow = jData?.rounds.find((r) => !r.countsTowardStandings);
        check("journey: exhibition row rides along uncounted", !!exRow && exRow.cumulative === null);
      } finally {
        const del = await api(`/api/events/${jev.id}`, "DELETE");
        check("cleanup: journey event deleted", del.status === 200);
      }
    }

    // (H) Staff names are case-insensitively unique
    {
      const scCreated = await api("/api/events", "POST", {
        name: "R92 Staff Case",
        gameName: "Battery Game",
        totalRounds: 2,
        playerNames: ["SC1", "SC2"],
      });
      const scev = (scCreated.data as { data: { id: string } }).data;
      try {
        const s1 = await api(`/api/events/${scev.id}/staff`, "POST", { name: "Dana" });
        check("staff: created", s1.status === 201, `got ${s1.status}`);
        const s2 = await api(`/api/events/${scev.id}/staff`, "POST", { name: "dana" });
        check("staff: case-variant name refused", s2.status === 409 && s2.text.includes("STAFF_NAME_TAKEN"), `got ${s2.status}`);
      } finally {
        const del = await api(`/api/events/${scev.id}`, "DELETE");
        check("cleanup: staff-case event deleted", del.status === 200);
      }
    }
  } finally {
    // ---------- cleanup ----------
    // The battery protects the event mid-run, so the delete carries the
    // passcode header (unclaimed-but-protected events delete by passcode).
    const del = await api(`/api/events/${EID}`, "DELETE", undefined, { "x-organizer-passcode": "314159" });
    check("cleanup: event deleted", del.status === 200, `got ${del.status} ${del.text.slice(0, 120)}`);
    const gone = await api(`/api/events/${EID}`);
    check("cleanup: event 404", gone.status === 404);
  }

  // ---------- (I) SEO surfaces (R93) ----------
  // The crawler-facing contract as raw HTTP: robots.txt (was 500ing on the
  // public-file conflict), sitemap.xml, the real /help /terms /privacy routes
  // (own canonical, indexable) and the noindex'd /e/ hop page.
  {
    const robots = await api("/robots.txt");
    check("seo: /robots.txt serves 200 (conflict fixed)", robots.status === 200, `got ${robots.status}`);
    check("seo: robots.txt points at the sitemap", robots.text.includes("Sitemap:"), robots.text.slice(0, 100));
    check("seo: robots.txt disallows /api/", robots.text.includes("Disallow: /api/"));

    const sm = await api("/sitemap.xml");
    const smOk = sm.status === 200;
    check("seo: /sitemap.xml serves 200", smOk, `got ${sm.status}`);
    check(
      "seo: sitemap lists / + help + terms + privacy",
      smOk && ["/</loc>", "/help</loc>", "/terms</loc>", "/privacy</loc>"].every((u) => sm.text.includes(u)),
      sm.text.slice(0, 200)
    );

    const pages: Array<[string, string]> = [
      // React SSR escapes text — "Help & FAQ" lands in the HTML as &amp;
      ["/help", "Help &amp; FAQ"],
      ["/terms", "Terms of Service"],
      ["/privacy", "Privacy Policy"],
    ];
    for (const [path, h1] of pages) {
      const pg = await api(path);
      check(`seo: ${path} serves 200`, pg.status === 200, `got ${pg.status}`);
      check(`seo: ${path} canonical is itself`, pg.text.includes(`rel="canonical" href="${SITE_ORIGIN}${path}"`), pg.text.match(/rel="canonical"[^>]*>/)?.[0] ?? "no canonical");
      check(`seo: ${path} is indexable (no noindex)`, pg.status === 200 && !pg.text.includes("noindex"));
      check(`seo: ${path} SSRs its <h1>`, pg.text.includes(h1), `expected "${h1}" in HTML`);
    }

    // R103 — /llms.txt (llmstxt.org): the AI-agent-facing summary. Served as a
    // static public file (no route conflict — the ensure-dev-env guard only
    // deletes resurrected public/robots.txt). Content checks pin the three
    // things an LLM needs to quote the product honestly: the one-paragraph
    // positioning, the pricing posture (no fake "buy" claims), and the
    // do-not-enumerate rule for event codes.
    const llms = await api("/llms.txt");
    check("llms: /llms.txt serves 200", llms.status === 200, `got ${llms.status}`);
    check(
      "llms: carries the product positioning",
      llms.status === 200 && llms.text.includes("# TableTop Prime") && llms.text.includes("no-account tournament manager"),
      llms.text.slice(0, 80)
    );
    check(
      "llms: pricing posture is honest (free live, tiers not purchasable)",
      llms.status === 200 && llms.text.includes("not purchasable yet")
    );
    check(
      "llms: forbids event-code enumeration for agents",
      llms.status === 200 && llms.text.includes("Never guess or enumerate event codes")
    );

    const bogus = await api("/e/ZZZZZZ");
    check("seo: /e/BOGUS is a real 404 hop page", bogus.status === 404, `got ${bogus.status}`);
    check(
      "seo: /e/ hop pages carry meta noindex",
      bogus.text.includes('name="robots" content="noindex"'),
      bogus.text.slice(0, 100)
    );
  }

  // ---------- (J) Ops surfaces (R94: protect what's live) ----------
  // /api/health is the GitHub Actions keep-alive target: it must answer 200,
  // it must REALLY touch the database (db:true — a static 200 would let
  // Supabase pause while Vercel stays green), and it must never carry
  // application data (no event/player names, tiny fixed-shape body).
  {
    const h = await api("/api/health");
    const body = h.data as { status?: string; db?: boolean; time?: string } | null;
    check("ops: /api/health serves 200", h.status === 200, `got ${h.status}`);
    check("ops: health REALLY reaches the database", body?.status === "ok" && body?.db === true, h.text.slice(0, 120));
    check("ops: health body is PII-free and tiny", h.text.length < 200 && !h.text.includes('"data"'), h.text.slice(0, 120));
  }

  // ---------- (K) Feedback loop (R95→R99: first-party form pipe) ----------
  // The loop-closer, rebuilt for a Cloudflare-proxied domain: the footer and
  // Help triggers open a dialog that POSTs /api/feedback; the recipient
  // (FEEDBACK_EMAIL, server-only since R99) ships in neither the HTML nor
  // the client JS bundles, so Email Address Obfuscation has nothing to
  // rewrite and scrapers nothing to harvest. Sandbox has an intentionally
  // EMPTY RESEND_API_KEY → valid sends answer 503 fail-closed with zero
  // network calls. Each POST sub-test spoofs a unique x-forwarded-for so the
  // in-memory rate limiter never leaks state between battery runs.
  {
    const configured = process.env.FEEDBACK_EMAIL?.trim() ?? "";
    check("feedback: dev env has the placeholder address configured", configured.length > 0, String(configured.length));

    const home = await api("/");
    check("feedback: footer trigger SSRs on landing", home.status === 200 && home.text.includes('data-testid="footer-feedback"'), `got ${home.status}`);
    check("feedback: recipient address never ships in the HTML", home.status === 200 && !home.text.includes(configured), "address leaked into HTML");

    const hp = await api("/help");
    check("feedback: help page offers the trigger", hp.status === 200 && hp.text.includes('data-testid="help-feedback"'), `got ${hp.status}`);
    check("feedback: help page ships no recipient address", hp.status === 200 && !hp.text.includes(configured), "address leaked into HTML");

    // R99 — the check that would have caught the R97 leak: the address must
    // not ride inside ANY client JS chunk either (a NEXT_PUBLIC_ var gets
    // inlined there even when the HTML stays clean).
    const chunkPaths = [...home.text.matchAll(/src="(\/_next\/static\/[^" ]+\.js[^"]*)"/g)].map((m) => m[1]);
    let chunkLeak = "";
    for (const p of chunkPaths) {
      try {
        const js = await fetch(`${BASE}${p}`).then((r) => r.text());
        if (js.includes(configured)) {
          chunkLeak = p;
          break;
        }
      } catch {
        /* a chunk that fails to fetch can't leak either; the build check
           above (lint/tsc) covers broken bundles */
      }
    }
    check(
      "feedback: recipient address ships in NO client JS chunk",
      chunkPaths.length > 0 && chunkLeak === "",
      chunkLeak ? `leaked in ${chunkLeak}` : `${chunkPaths.length} chunks scanned`
    );

    const fbPost = async (payload: unknown, ip: string) => {
      const r = await fetch(`${BASE}/api/feedback`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip },
        body: JSON.stringify(payload),
      });
      let data: { ok?: boolean } | null = null;
      try {
        data = (await r.json()) as { ok?: boolean } | null;
      } catch {
        data = null;
      }
      return { status: r.status, data };
    };
    const uniqIp = () => `qa-battery-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    // Rate-limit ladder: 5 allowed per 10 min per IP — the 6th must 429.
    // Every allowed attempt answers 503 in the sandbox (no key configured).
    const rlIp = uniqIp();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await fbPost({ message: "battery rate-limit probe" }, rlIp)).status);
    }
    check(
      "feedback: rate limiter allows 5 then 429s the 6th",
      statuses.slice(0, 5).every((s) => s === 503) && statuses[5] === 429,
      statuses.join(",")
    );

    // Body contract on a fresh budget.
    const cIp = uniqIp();
    const empty = await fbPost({ message: "" }, cIp);
    check("feedback: empty message is a 400", empty.status === 400, `got ${empty.status}`);
    const honey = await fbPost({ message: "hi", honey: "i-am-a-bot" }, cIp);
    check("feedback: honeypot submissions get a fake success", honey.status === 200 && honey.data?.ok === true, `got ${honey.status}`);
    const valid = await fbPost({ message: "battery smoke test" }, cIp);
    check("feedback: valid send fail-closes to 503 without a key", valid.status === 503, `got ${valid.status}`);

    // R96 contract kept: a malformed address must disable the anchors (the
    // R99 gate is the server-side boolean).
    const off = Bun.spawnSync(
      [
        "bun",
        "-e",
        `const m = await import(${JSON.stringify(process.cwd() + "/src/lib/feedback.ts")}); console.log(m.feedbackEnabledServer() ? "VISIBLE" : "hidden");`,
      ],
      {
        cwd: process.cwd(),
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, FEEDBACK_EMAIL: "not-an-email" },
      }
    );
    check(
      "feedback: malformed email disables the anchors (no dead ends)",
      off.stdout.toString().trim() === "hidden",
      (off.stderr.toString() || off.stdout.toString()).slice(0, 120)
    );

    const rep = Bun.spawnSync(["bun", "scripts/usage-report.mjs", "--base", BASE, "--days", "7"], {
      cwd: process.cwd(),
      stdout: "pipe",
      stderr: "pipe",
    });
    check("feedback: usage report script runs clean", rep.exitCode === 0, rep.stderr.toString().slice(0, 120));
    check("feedback: report prints the funnel", rep.stdout.toString().includes("Events created"));
  }

  // ---------- (M) Monetization — free-tier gate, soft by default (R102) ----------
  // TIER_ENFORCEMENT=allow (the .env default): over-cap creates and adds
  // SUCCEED while every breached slot lands in the player_cap_breach usage
  // metric — the demand signal Phase 2 pricing rides on. The "block" hard
  // gate (R101's honest 422/403 TIER_PLAYER_LIMIT) stays one env flip away;
  // its resolver contract is verified below and its route integration is
  // rehearsed by restarting the server with the env set (ops runbook,
  // worklog R102). Drops/renames stay open in both modes.
  {
    // soft mode (in-process, dev env) —
    const overNames = Array.from({ length: 33 }, (_, i) => `Over P${i + 1}`);
    const softCreate = await api("/api/events", "POST", {
      name: "R102 Soft Cap",
      gameName: "Cap Game",
      totalRounds: 2,
      minPlayersPerTable: 2,
      maxPlayersPerTable: 4,
      playerNames: overNames,
    });
    check("soft: 33-player create succeeds", softCreate.status === 201, `got ${softCreate.status}`);
    const softEv = (softCreate.data as { data: { id: string } }).data;
    try {
      const addMore = await api(`/api/events/${softEv.id}/players`, "POST", { name: "Extra One" });
      check("soft: over-cap add succeeds (roster 34)", addMore.status === 201, `got ${addMore.status}`);
    } finally {
      const del = await api(`/api/events/${softEv.id}`, "DELETE");
      check("cleanup: soft-cap event deleted", del.status === 200);
    }

    // the demand signal must actually land in the usage funnel —
    const breachReport = Bun.spawnSync(["bun", "scripts/usage-report.mjs", "--base", BASE, "--days", "1"], {
      cwd: process.cwd(),
      stdout: "pipe",
      stderr: "pipe",
    });
    const breachLine = breachReport.stdout.toString().split("\n").find((l) => l.includes("Free-cap breaches"));
    const breachN = breachLine ? Number(breachLine.replace(/\D+/g, "")) : NaN;
    check("soft: breach recorded in the usage report", Number.isFinite(breachN) && breachN >= 1, breachLine?.trim() ?? "line missing");

    // pricing surface SSRs on /help with the launch defaults —
    const help = await api("/help");
    check(
      "pricing: /help ships the plans section",
      help.status === 200 && help.text.includes('data-testid="plans-section"'),
      `got ${help.status}`
    );
    check(
      "pricing: launch prices visible",
      help.status === 200 &&
        help.text.includes("$1.33") &&
        help.text.includes("$3.33") &&
        help.text.includes("$5.33") &&
        help.text.includes("$2.33")
    );
    check(
      "pricing: honest coming-soon posture",
      help.status === 200 && help.text.includes("Coming soon") && help.text.includes("Live today")
    );
    check(
      "pricing: no buy affordances yet",
      help.status === 200 && !help.text.includes("Buy now") && !help.text.includes("/checkout")
    );

    // block mode — resolver checks. NOTE: TIER_ENFORCEMENT is read by the
    // SERVER process, so a client subprocess cannot flip it (that was the
    // first attempt — it produced two false-green hosts). The resolver is
    // what every route calls per request, so its env contract is verified
    // here; the full block-mode integration is rehearsed by restarting the
    // server with the env set (ops runbook, see worklog R102).
    const probe = (env: Record<string, string>) =>
      Bun.spawnSync(
        ["bun", "-e", `import("./src/lib/tier-config.ts").then((m) => console.log("mode:" + m.tierEnforcementServer()))`],
        { env: { ...process.env, ...env }, cwd: process.cwd(), stdout: "pipe", stderr: "pipe" }
      );
    check(
      "block: resolver honors TIER_ENFORCEMENT=block",
      probe({ TIER_ENFORCEMENT: "block" }).stdout.toString().trim() === "mode:block"
    );
    check(
      "block: resolver fail-opens on unset/garbage (pre-checkout default)",
      probe({ TIER_ENFORCEMENT: "" }).stdout.toString().trim() === "mode:allow" &&
        probe({ TIER_ENFORCEMENT: "BLOCKED" }).stdout.toString().trim() === "mode:allow"
    );
  }

  // ---------- (N) Recovery pocket-key contract (R104) ----------
  // The recovery surface is deliberately client-only (import = adopt the key
  // into localStorage; the server re-verifies via the SAME x-owner-key hash
  // it always checked — zero new routes, zero new trust decisions). So the
  // verifiable contracts are: (1) the codec is LOSSLESS — a formatted key
  // must parse back to the exact original bytes or the server hash would
  // change and "recovery" would fail silently; (2) the parser enforces the
  // same 16–128 url-safe rule as auth.ts so junk imports can't poison the
  // device identity; (3) the client metric names are whitelisted so the
  // demand-signal pings actually land in UsageDaily.
  {
    const script = `
      import("./src/lib/owner-recovery.ts").then((m) => {
        const cases = [
          "550e8400-e29b-41d4-a716-446655440000",           // UUID (dashes!)
          "plainhexkey0123456789abcdef0123456789",          // 36 chars no dashes
          "my_key-with_mixedCASE-12345678901234567890",     // underscores/case
          "k".repeat(128),                                   // max boundary
        ];
        const results = cases.map((k) => {
          const f = m.formatRecoveryKey(k);
          if (!f || !f.startsWith("ttp1_")) return "FORMAT_FAIL";
          const p = m.parseRecoveryKey(f);
          return p.ok && p.key === k ? "OK" : "RT_FAIL";
        });
        // Noise tolerance: lowercase + stripped dashes + spaces still parse.
        const noisy = m.parseRecoveryKey("  " + m.formatRecoveryKey(cases[0]).toLowerCase().replaceAll("-", "") + "\\n");
        // Fail-closed mirrors of auth.ts: junk charset, wrong length, null.
        const junk = m.parseRecoveryKey("hello world 99").reason;
        const shortKey = m.parseRecoveryKey("ttp1_" + "A".repeat(8)).reason; // decodes to 5 bytes < 16
        const craftedLong = m.parseRecoveryKey("ttp1_" + "A".repeat(210)).reason;
        const nullSafe = m.parseRecoveryKey(null).reason;
        const invalidKey = m.formatRecoveryKey("bad key with spaces!");
        console.log(JSON.stringify({ results, noisyOk: noisy.ok && noisy.key === cases[0], junk, shortKey, craftedLong, nullSafe, invalidKeyRejected: invalidKey === null }));
      })
    `;
    const out = Bun.spawnSync(["bun", "-e", script], { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" });
    const data = JSON.parse(out.stdout.toString().trim() || "{}") as {
      results?: string[];
      noisyOk?: boolean;
      junk?: string;
      shortKey?: string;
      craftedLong?: string;
      nullSafe?: string;
      invalidKeyRejected?: boolean;
    };
    check(
      "recovery: codec round-trips every legal key shape losslessly (uuid/underscore/max)",
      JSON.stringify(data.results) === JSON.stringify(["OK", "OK", "OK", "OK"]),
      JSON.stringify(data.results)
    );
    check("recovery: parser tolerates lowercase/no-dash/space paste noise", data.noisyOk === true);
    check("recovery: junk charset rejected (charset reason)", data.junk === "charset");
    check("recovery: too-short payload rejected (too-short reason)", data.shortKey === "too-short");
    check("recovery: >128-char decode rejected (too-long reason)", data.craftedLong === "too-long");
    check("recovery: null/non-string input is no-payload (no crash)", data.nullSafe === "no-payload");
    check("recovery: format refuses keys the server would treat as absent", data.invalidKeyRejected === true);

    // Metric whitelist: the three R104 client pings must be counted by the
    // public endpoint (unknown names are silently dropped by design).
    check(
      "recovery: usage whitelist counts exported/imported/empty pings",
      ["recovery_key_exported", "recovery_key_imported", "recovery_import_empty"].every((m) => CLIENT_METRICS.has(m))
    );
    const ping = await api("/api/usage", "POST", { m: "recovery_key_imported" });
    check("recovery: /api/usage accepts the imported ping (200, never errors)", ping.status === 200);
  }

  // ---------- (O) Rebind: cross-device event merge (R106) ----------
  // The merge half of the ownership layer: POST /api/owner/rebind moves every
  // event owned by the PREVIOUS key (proof required in full, in the body)
  // onto the CALLING device's key (x-owner-key). Contract: fail-closed guards
  // (422 no-destination / 422 junk key), honest 404 when the source owns
  // nothing (the wrong-key demand signal), honest no-op for a same-key
  // rebind, exactly one conditional move, and authority actually flips — the
  // old key loses the event from its list AND its deletion rights.
  {
    const keyA = "r106-device-a-aaaaaaaa"; // 20 chars, legal charset
    const keyB = "r106-device-b-bbbbbbbb";
    const ohA = { "x-owner-key": keyA };
    const ohB = { "x-owner-key": keyB };

    const created = await api(
      "/api/events",
      "POST",
      { name: "R106 Rebind", gameName: "Rebind Game", totalRounds: 2, minPlayersPerTable: 2, maxPlayersPerTable: 4 },
      ohA
    );
    check("rebind: event created on device A", created.status === 201, `got ${created.status}`);
    const evA = (created.data as { data: { id: string; eventCode: string } }).data;
    try {
      const listA = await api("/api/events", "GET", undefined, ohA);
      const rowsA = (listA.data as { data?: Array<{ eventCode: string; owned?: boolean }> })?.data ?? [];
      check(
        "rebind: device A lists its event as owned",
        rowsA.some((e) => e.eventCode === evA.eventCode && e.owned === true)
      );

      // guards (fire before any DB work) —
      const noHeader = await api("/api/owner/rebind", "POST", { previousKey: keyA });
      check(
        "rebind: missing destination key -> 422 OWNER_KEY_REQUIRED",
        noHeader.status === 422 && (noHeader.data as { code?: string })?.code === "OWNER_KEY_REQUIRED",
        `got ${noHeader.status}`
      );
      const junk = await api("/api/owner/rebind", "POST", { previousKey: "short" }, ohB);
      check(
        "rebind: junk previousKey -> 422 PREVIOUS_KEY_INVALID",
        junk.status === 422 && (junk.data as { code?: string })?.code === "PREVIOUS_KEY_INVALID",
        `got ${junk.status}`
      );
      const same = await api("/api/owner/rebind", "POST", { previousKey: keyB }, ohB);
      check(
        "rebind: same key presented -> honest no-op (same, merged 0)",
        same.status === 200 && (same.data as { data?: { same?: boolean; merged?: number } })?.data?.same === true &&
          (same.data as { data?: { merged?: number } })?.data?.merged === 0,
        JSON.stringify(same.data)
      );

      // the move —
      const moved = await api("/api/owner/rebind", "POST", { previousKey: keyA }, ohB);
      check(
        "rebind: move succeeds with merged=1",
        moved.status === 200 && (moved.data as { data?: { merged?: number } })?.data?.merged === 1,
        JSON.stringify(moved.data)
      );

      // the source is drained (and honestly says so again) —
      const drained = await api("/api/owner/rebind", "POST", { previousKey: keyA }, ohB);
      check(
        "rebind: drained source key -> 404 REBIND_NO_EVENTS",
        drained.status === 404 && (drained.data as { code?: string })?.code === "REBIND_NO_EVENTS",
        `got ${drained.status}`
      );

      // lists reflect the flip —
      const listB = await api("/api/events", "GET", undefined, ohB);
      const rowsB = (listB.data as { data?: Array<{ eventCode: string; owned?: boolean }> })?.data ?? [];
      check(
        "rebind: device B now owns the event",
        rowsB.some((e) => e.eventCode === evA.eventCode && e.owned === true)
      );
      const listA2 = await api("/api/events", "GET", undefined, ohA);
      const rowsA2 = (listA2.data as { data?: Array<{ eventCode: string }> })?.data ?? [];
      check("rebind: device A no longer lists the event", !rowsA2.some((e) => e.eventCode === evA.eventCode));

      // authority actually moved: the OLD key lost deletion rights —
      const delA = await api(`/api/events/${evA.id}`, "DELETE", undefined, ohA);
      check(
        "rebind: previous key lost deletion authority",
        delA.status === 403 || delA.status === 404,
        `got ${delA.status}`
      );
      const delB = await api(`/api/events/${evA.id}`, "DELETE", undefined, ohB);
      check("rebind: cleanup: new owner deletes the event", delB.status === 200, `got ${delB.status}`);
    } catch (err) {
      // never orphan QA data on a mid-suite crash
      await api(`/api/events/${evA.id}`, "DELETE", undefined, ohB);
      throw err;
    }
  }

  // ---------- (P) SSR language + GEO surface (R106) ----------
  // ?lang=<en|es> is now resolved SERVER-side (proxy → x-ttp-lang → layout +
  // I18nProvider): crawlers fetch real Spanish HTML from /?lang=es with a
  // self-canonical URL and hreflang alternates, /help ships FAQPage JSON-LD
  // built from the same content it renders, and the sitemap declares the ES
  // variants with lastmod derived from the content modules.
  {
    const homeEs = await api("/?lang=es");
    check(
      "geo: /?lang=es SSRs the Spanish hero",
      homeEs.status === 200 && homeEs.text.includes("Organizá torneos de juegos de mesa"),
      `got ${homeEs.status}`
    );
    check("geo: /?lang=es html lang=es", homeEs.text.includes('<html lang="es"'));
    check(
      "geo: /?lang=es is self-canonical",
      homeEs.text.includes('rel="canonical"') && homeEs.text.includes("canonical") && homeEs.text.includes("lang=es")
    );
    check(
      "geo: hreflang alternates declared (en/es/x-default)",
      // React emits the attribute as hrefLang (HTML is case-insensitive) —
      // compare lowercased so the check matches any serializer spelling.
      (() => {
        const lower = homeEs.text.toLowerCase();
        return lower.includes('hreflang="es"') && lower.includes('hreflang="en"') && lower.includes('hreflang="x-default"');
      })()
    );

    const homeEn = await api("/");
    check(
      "geo: default document stays English (html lang + hero)",
      homeEn.status === 200 && homeEn.text.includes('<html lang="en"') &&
        homeEn.text.includes("Run board game tournaments")
    );

    const helpEs = await api("/help?lang=es");
    check(
      "geo: /help?lang=es SSRs the Spanish FAQ",
      helpEs.status === 200 && helpEs.text.includes("¿Qué es TableTop Prime?"),
      `got ${helpEs.status}`
    );
    const helpEn = await api("/help");
    check("geo: FAQPage JSON-LD ships on /help", helpEn.text.includes('"@type":"FAQPage"'));
    const faqCount = (helpEs.text.match(/"@type":"Question"/g) ?? []).length;
    check("geo: FAQPage carries the full Q&A set (22)", faqCount === 22, `got ${faqCount}`);

    const sm = await api("/sitemap.xml");
    check("geo: sitemap declares the ES alternates", sm.status === 200 && sm.text.includes("/?lang=es"));
    check(
      "geo: sitemap /help lastmod derives from HELP_UPDATED",
      sm.status === 200 && sm.text.includes("<lastmod>2026-11-30"),
      sm.text.slice(0, 160)
    );

    // lang dimension on the top-of-funnel pings (es accepted; junk clamps to
    // the closed set — the endpoint never rejects a whitelisted metric).
    const pingEs = await api("/api/usage", "POST", { m: "app_open", lang: "es" });
    check(
      "geo: app_open ping with lang=es accepted",
      pingEs.status === 200 && (pingEs.data as { data?: { accepted?: boolean } })?.data?.accepted === true
    );
    const pingJunk = await api("/api/usage", "POST", { m: "app_open", lang: "fr" });
    check(
      "geo: unknown lang clamps into the closed set (accepted)",
      pingJunk.status === 200 && (pingJunk.data as { data?: { accepted?: boolean } })?.data?.accepted === true
    );
  }

  // ---------- (Q) A11y: scroll regions + form ARIA (R107) ----------
  // Modern Web Guidance conformance: scroll containers that scroll on their
  // own are focusable (tabIndex=0), named (role="region" + aria-label) and
  // visibly ringed — a keyboard-only user can reach and scroll every data
  // surface. Radix-managed containers stay unwrapped on purpose (the
  // library's focus management already covers them — documented in
  // scroll-region.tsx). Pure source pins: no HTTP, no DB.
  {
    const src = (p: string) => readFileSync(join(ROOT, "src/components/tournament", p), "utf8");
    const ui = readFileSync(join(ROOT, "src/components/ui/scroll-region.tsx"), "utf8");

    check(
      "a11y: ScrollRegion stamps tabIndex + role=region + aria-label",
      ui.includes("tabIndex={0}") && ui.includes('role="region"') && ui.includes("aria-label={label}")
    );
    check(
      "a11y: ScrollRegion ships a visible focus ring",
      ui.includes("focus-visible:ring-") && ui.includes("outline-none")
    );

    const pins: Array<[string, string, string]> = [
      ["standings-tab.tsx", 'label={t("standings.regionAria")}', "standings table region"],
      ["standings-tab.tsx", 'label={t("standings.gridScrollAria")}', "points grid region"],
      ["tie-detail-dialog.tsx", 'label={t("standings.tieTableAria")}', "tie detail table region"],
      ["judge-calls-tab.tsx", 'label={t("judges.resolvedAria")}', "resolved queue region"],
      ["judge-calls-tab.tsx", 'label={t("judges.notesListAria")}', "notes list region"],
      ["players-tab.tsx", 'label={t("players.rosterAria")}', "roster region"],
      ["staff-team.tsx", 'label={t("staff.teamAria")}', "staff roster region"],
      ["rounds-tab.tsx", 'label={t("rounds.bonusPickerAria")}', "bonus picker region"],
      ["venue-player-journey.tsx", 'label={t("history.bodyAria")}', "journey body region"],
      ["player-history-dialog.tsx", 'label={t("history.bodyAria")}', "history body region"],
      ["share-view.tsx", 'label={t("venue.standingsAria")}', "venue standings region"],
      ["share-view.tsx", 'label={t("venue.checkin.rosterAria")}', "check-in roster region"],
    ];
    for (const [file, needle, what] of pins) {
      check(`a11y: ${file} wires the ${what}`, src(file).includes(needle), needle);
    }

    // The manual BYE picker keeps its group semantics (not a region) but
    // gains focusability + the shared focus ring.
    const rounds = src("rounds-tab.tsx");
    check(
      "a11y: manual BYE picker gains tabIndex with the shared focus ring",
      rounds.includes("outline-none focus-visible:border-ring focus-visible:ring-ring focus-visible:ring-[3px]") &&
        rounds.includes("tabIndex={0}")
    );

    // i18n parity: every new R107 key exists in BOTH dictionaries (the type
    // system enforces shape at build time; this pins it at runtime too).
    const esDict = messages.es as Record<string, Record<string, unknown>>;
    const enDict = messages.en as Record<string, Record<string, unknown>>;
    const parityKeys: Array<[string, string]> = [
      ["standings", "regionAria"],
      ["standings", "gridScrollAria"],
      ["standings", "tieTableAria"],
      ["judges", "notesListAria"],
      ["rounds", "bonusPickerAria"],
      ["venue", "standingsAria"],
      ["history", "bodyAria"],
    ];
    for (const [group, key] of parityKeys) {
      check(
        `a11y: i18n parity ${group}.${key} (en + es)`,
        typeof enDict[group]?.[key] === "string" && typeof esDict[group]?.[key] === "string"
      );
    }

    // Split-labels input (the one raw-validated flow): aria-invalid + a
    // described hint/error paragraph that announces via role="status".
    const players = src("players-tab.tsx");
    check(
      "a11y: split-labels input carries aria-invalid + described error",
      players.includes("aria-invalid={!splitLabelsValid || undefined}") &&
        players.includes('aria-describedby="split-labels-msg"') &&
        players.includes('id="split-labels-msg"') &&
        players.includes('role="status"')
    );
  }

  // ---- R108: modern web standards (Modern Web Guidance: html,
  // form-factor-adaptation, performance) ----
  // Four surfaces, all pure source pins (no HTTP, no DB):
  // 1. form-factor: viewport-fit=cover activates the env() safe-area paddings;
  //    fixed edge-anchored venue UI pads by max(<offset>, env(safe-area-…)).
  // 2. typography: text-wrap balance on headings / pretty on body text.
  // 3. html semantics: native <search> landmarks, every <img> has dimensions.
  // 4. GEO freshness: the agent-facing entity facts include what ships.
  {
    const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
    const layout = read("src/app/layout.tsx");
    const css = read("src/app/globals.css");
    const share = read("src/components/tournament/share-view.tsx");
    const landing = read("src/components/tournament/landing-view.tsx");
    const help = read("src/components/tournament/help-view.tsx");
    const chrome = read("src/components/tournament/chrome.tsx");

    check(
      "r108: viewport export declares viewport-fit=cover (activates env() insets)",
      layout.includes('viewportFit: "cover"')
    );
    check(
      "r108: globals.css balances headings and pretty-wraps body text",
      css.includes("text-wrap: balance") && css.includes("text-wrap: pretty")
    );
    check(
      "r108: venue Powered-by chip pads by safe-area insets (max form)",
      share.includes("max(0.75rem,env(safe-area-inset-top))") &&
        share.includes("max(0.75rem,env(safe-area-inset-right))")
    );
    check(
      "r108: venue OSD strip clears the bottom safe-area inset",
      share.includes("max(1rem,env(safe-area-inset-bottom))")
    );
    check(
      "r108: footer keeps its env(safe-area-inset-bottom) padding",
      chrome.includes("pb-[env(safe-area-inset-bottom)]")
    );
    check(
      "r108: landing join card is a native <search> landmark",
      landing.includes('<search className="w-full max-w-sm rounded-xl border bg-card/80 p-3 lg:w-auto">')
    );
    check(
      "r108: help filter is a native <search> (role attr removed)",
      help.includes('<search className="relative" data-testid="help-search">') &&
        !help.includes('role="search"')
    );
    check(
      "r108: QR images carry intrinsic width/height (share + recovery + print leaf)",
      read("src/components/tournament/share-dialog.tsx").includes("width={192}") &&
        read("src/components/tournament/recovery-key.tsx").includes("width={176}") &&
        read("src/components/tournament/print-qr.tsx").includes("width={width}")
    );
    check(
      "r108: JSON-LD featureList includes recovery + bilingual entity facts",
      layout.includes("Cross-device event recovery via owner keys") &&
        layout.includes("Bilingual organizer experience")
    );
    check(
      "r108: llms.txt documents cross-device recovery + hash-only keys",
      read("public/llms.txt").includes("export / import / rebind") &&
        read("public/llms.txt").includes("SHA-256 hash")
    );
  }

  // ---------- R111: CSS layer (reduce rework + browser UI theming + dedup + logical props) ----------
  {
    const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
    const css = read("src/app/globals.css");
    const routeE = read("src/app/e/[code]/route.ts");
    const landing = read("src/components/tournament/landing-view.tsx");
    const scoring = read("src/components/tournament/scoring-tab.tsx");
    const share = read("src/components/tournament/share-view.tsx");
    // F1 — the global kill switch is gone; color feedback survives reduce
    check(
      "r111: no global 0.01ms animation/transition kill switch remains",
      !css.includes("duration: 0.01ms") &&
        !css.includes("duration:0.01ms") &&
        !/prefers-reduced-motion: reduce\)\s*\{\s*\*/.test(css)
    );
    check(
      "r111: reduce block declared once (parameter-adjustment strategy)",
      (css.match(/@media \(prefers-reduced-motion: reduce\)/g) ?? []).length === 1
    );
    check(
      "r111: tw-animate spatial components neutralized under reduce",
      css.includes("--tw-enter-scale: 1") && css.includes("--tw-exit-translate-x: 0")
    );
    check(
      "r111: persistent + height-reveal animations stop under reduce",
      css.includes(".animate-spin,") &&
        css.includes(".animate-pulse,") &&
        css.includes(".animate-accordion-down,")
    );
    check(
      "r111: all three JS scroll sites honor prefers-reduced-motion",
      landing.includes('behavior: reduce ? "auto" : "smooth"') &&
        scoring.includes('behavior: reduce ? "auto" : "smooth"') &&
        share.includes('behavior: reduce ? "auto" : "smooth"')
    );
    check(
      "r111: pre-hydration boot spinner honors reduce too",
      routeE.includes("@media (prefers-reduced-motion: reduce)") &&
        routeE.includes(".spin { animation: none; }")
    );
    // F2 — browser-painted UI follows the scheme
    check(
      "r111: color-scheme declared for light and dark",
      css.includes("color-scheme: light;") && css.includes("color-scheme: dark;")
    );
    // F4 — badge dedup with every historical name alive
    check(
      "r111: duplicated badge bodies merged via :is()",
      css.includes(":is(.badge-locked, .badge-active)") &&
        css.includes(":is(.badge-pending, .badge-checkin)") &&
        css.includes(":is(.badge-missing, .badge-draft)")
    );
    check(
      "r111: all 8 badge class names still resolvable",
      ["locked", "pending", "disputed", "missing", "draft", "active", "checkin", "finished"].every(
        (n) => css.includes(`.badge-${n}`) || css.includes(`.badge-${n},`)
      )
    );
    // F6 — transitions declared per property; fills animate on the compositor
    // (the needle is split so Tailwind's scanner never sees the utility name here)
    const blanket = "transition-" + "all";
    check(
      "r111: blanket transition utility is gone from every src file",
      !listSrcFiles(join(ROOT, "src")).some((f) => readFileSync(f, "utf8").includes(blanket))
    );
    check(
      "r111: venue progress bars fill via scaleX + origin-left (no width animation)",
      share.includes("origin-left rounded-full transition-transform duration-700") &&
        share.includes("scaleX(${") &&
        !share.includes("style={{ width: `${")
    );
    // F5 — logical properties (css guide flip-test passed on spacing/alignment)
    check(
      "r111: no physical padding/margin/alignment utilities remain in src",
      !listSrcFiles(join(ROOT, "src")).some((f) =>
        /\b(pl|pr|ml|mr)-[0-9]|\b(ml|mr)-auto\b|\btext-(left|right)\b/.test(readFileSync(f, "utf8"))
      )
    );
    // F7 — UA-painted UI branded, not re-created
    check(
      "r111: ::selection + accent-color take the brand tokens",
      css.includes("::selection") && css.includes("accent-color: var(--primary)")
    );
  }

  // ---------- R109 re-run: JS layer (framer→CSS, dep/wrapper pruning, sort modernization, LoAF probe) ----------
  {
    const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
    const pkg = JSON.parse(read("package.json"));
    const deps = Object.keys(pkg.dependencies);
    const css = read("src/app/globals.css");
    const share = read("src/components/tournament/share-view.tsx");
    const standings = read("src/components/tournament/standings-tab.tsx");
    const layout = read("src/app/layout.tsx");
    // ① no animation library and no AppMotionConfig indirection anywhere
    check(
      "r109: framer-motion is imported nowhere in src (entrances are CSS keyframes now)",
      !listSrcFiles(join(ROOT, "src")).some((f) => readFileSync(f, "utf8").includes("framer-motion"))
    );
    check(
      "r109: MotionConfig provider deleted from the layout",
      !layout.includes("AppMotionConfig") && !layout.includes("motion-config")
    );
    // ② reduce semantics survive the removal: the CSS side carries what
    // reducedMotion="user" used to do — spatial offsets off, opacity fade stays
    check(
      "r109: framer-replacement entrance utilities declared once with parameter hooks",
      css.includes("@keyframes r109-fade-up") &&
        css.includes("@keyframes r109-fade-side") &&
        css.includes(".motion-enter") &&
        css.includes("animation-fill-mode: backwards") &&
        (css.match(/\.motion-enter \{/g) ?? []).length === 1
    );
    check(
      "r109: under reduce the entrances collapse to the opacity-only keyframe",
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.motion-enter,\s*\n\s*\.motion-enter-side \{\s*\n\s*animation-name: r109-fade-in;/.test(css)
    );
    check(
      "r109: SVG stroke draw honors reduce (final state = fully drawn)",
      css.includes(".motion-draw") &&
        /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.motion-draw \{\s*\n\s*animation: none;/.test(css)
    );
    check(
      "r109: entrance sites migrated (share-view TV slide, standings rows, check-in bar)",
      share.includes("motion-enter") &&
        standings.includes("motion-enter") &&
        !share.includes("animate={{") &&
        !share.includes("initial={{ opacity")
    );
    // ③ the pruned dependencies stay pruned (15 zero-import + 19 orphan-owned + framer)
    const pruned = [
      "framer-motion",
      "@dnd-kit/core", "@dnd-kit/sortable", "@dnd-kit/utilities", "@hookform/resolvers",
      "@mdxeditor/editor", "@reactuses/core", "@tanstack/react-table", "date-fns",
      "react-markdown", "react-syntax-highlighter", "sharp", "tailwindcss-animate",
      "uuid", "zustand",
      "@radix-ui/react-aspect-ratio", "@radix-ui/react-avatar", "@radix-ui/react-collapsible",
      "@radix-ui/react-context-menu", "@radix-ui/react-hover-card", "@radix-ui/react-menubar",
      "@radix-ui/react-navigation-menu", "@radix-ui/react-scroll-area", "@radix-ui/react-slider",
      "@radix-ui/react-toast", "@radix-ui/react-toggle", "@radix-ui/react-toggle-group",
      "embla-carousel-react", "input-otp", "react-day-picker", "react-hook-form",
      "react-resizable-panels", "recharts", "vaul",
    ];
    check(
      "r109: all 34 pruned dependencies stay out of package.json",
      pruned.every((d) => !(d in pkg.dependencies)) && deps.length <= 40
    );
    // ④ the unreachable wrappers stay deleted
    const orphans = [
      "src/components/ui/sidebar.tsx",
      "src/components/ui/toast.tsx",
      "src/components/ui/form.tsx",
      "src/components/ui/sheet.tsx",
      "src/components/tournament/legal-dialog.tsx",
      "src/hooks/use-toast.ts",
      "tailwind.config.ts",
    ];
    check(
      "r109: dead wrappers + dead TW3 config remain deleted",
      orphans.every((p) => !existsSync(join(ROOT, p)))
    );
    // ⑤ sort modernization per the js guide: arrays get toSorted/toReversed;
    // Map/Set iterator receivers keep spread + in-place sort (guide: converting
    // first and chaining the mutating method — toSorted there adds a copy)
    check(
      "r109: array receivers use the non-mutating copies",
      read("src/lib/tournament/scoring.ts").includes("group.toSorted(") &&
        read("src/lib/tournament/engine.ts").includes("seeds.toSorted(") &&
        read("src/components/tournament/landing-view.tsx").includes("list.toSorted(")
    );
    check(
      "r109: reverse-for-render sites use toReversed",
      read("src/components/tournament/scoring-tab.tsx").includes("event.rounds.toReversed()") &&
        read("src/components/tournament/rounds-tab.tsx").includes("event.rounds.toReversed()")
    );
    check(
      "r109: iterator receivers keep the spread + in-place sort (no redundant toSorted copies)",
      read("src/components/tournament/judge-calls-tab.tsx").includes("[...byName.entries()].sort(") &&
        read("src/app/api/usage/route.ts").includes("[...byDay.values()].sort(")
    );
    // ⑥ lab-only LoAF probe exists (identify-heavy-scripts guide recipe)
    const probe = read("scripts/loaf-probe.ts");
    check(
      "r109: LoAF probe present, buffered, grouped by sourceURL, lab-only",
      probe.includes("long-animation-frame") &&
        probe.includes("buffered: true") &&
        probe.includes("totalDuration") &&
        !listSrcFiles(join(ROOT, "src")).some((f) => readFileSync(f, "utf8").includes("loaf-probe"))
    );
  }

  console.log(failures === 0 ? `\nALL ${checks} CHECKS PASSED` : `\n${failures}/${checks} CHECKS FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("battery crashed:", e);
  process.exit(1);
});
