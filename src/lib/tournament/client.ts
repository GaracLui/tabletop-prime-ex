// Typed API client for the tournament backend.
// Every endpoint answers { ok: true, data } or { ok: false, error, details? }.

import type {
  ApiEventDetail,
  ApiEventSummary,
  ApiPlayer,
  ApiRound,
  ApiTableScore,
} from "./serialize";
import type { ByeAwardMode, Standing, ScoreState, ScoringRules } from "./types";
import type { MovementPayload } from "./movement";

export interface ApiError extends Error {
  status?: number;
  details?: string[];
  /** Stable machine-readable error code (e.g. ORGANIZER_AUTH_REQUIRED) —
   * lets the client localize known server failures instead of passing English through. */
  code?: string;
}

// ---------- Organizer passcode (session-scoped, device-local) ----------
// The passcode never touches localStorage or cookies — sessionStorage only,
// so closing the tab locks the workspace again. Server stores a scrypt hash.

const passcodeKey = (eventId: string) => `ttprime:pass:${eventId}`;

export function getStoredPasscode(eventId: string): string | null {
  try {
    return sessionStorage.getItem(passcodeKey(eventId));
  } catch {
    return null;
  }
}

export function storePasscode(eventId: string, passcode: string): void {
  try {
    sessionStorage.setItem(passcodeKey(eventId), passcode);
  } catch {
    /* private mode etc. — auth will just re-prompt on every mutation */
  }
}

export function clearStoredPasscode(eventId: string): void {
  try {
    sessionStorage.removeItem(passcodeKey(eventId));
  } catch {
    /* ignore */
  }
}

// ---------- Staff identity (named accounts, session-scoped) ----------
// Same trust level as the passcode: sessionStorage only, closing the tab
// signs the staff member out. The 6-digit code lives here so every request
// can carry x-staff-id/x-staff-code for server-side verification.

export interface StaffIdentity {
  id: string;
  name: string;
  role: string; // JUDGE | ORGANIZER
  /** Score-runner grant — the scoring tab offers entry when true. */
  canEnterScores: boolean;
  code: string;
}

const staffKey = (eventId: string) => `ttprime:staff:${eventId}`;

/** Fired whenever the staff identity for an event changes (sign-in/out) so
 * mounted surfaces (workspace header, judge queue chip) re-read it. */
export const STAFF_IDENTITY_EVENT = "ttprime:staff-changed";

function notifyStaffChanged(eventId: string) {
  try {
    window.dispatchEvent(new CustomEvent(STAFF_IDENTITY_EVENT, { detail: { eventId } }));
  } catch {
    /* ignore */
  }
}

export function getStaffIdentity(eventId: string): StaffIdentity | null {
  try {
    const raw = sessionStorage.getItem(staffKey(eventId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StaffIdentity>;
    if (parsed && typeof parsed.id === "string" && typeof parsed.name === "string" && typeof parsed.code === "string") {
      return {
        id: parsed.id,
        name: parsed.name,
        role: parsed.role === "ORGANIZER" ? "ORGANIZER" : "JUDGE",
        canEnterScores: parsed.canEnterScores === true || parsed.role === "ORGANIZER",
        code: parsed.code,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function storeStaffIdentity(eventId: string, identity: StaffIdentity): void {
  try {
    sessionStorage.setItem(staffKey(eventId), JSON.stringify(identity));
  } catch {
    /* private mode etc. — the identity just won't persist */
  }
  notifyStaffChanged(eventId);
}

export function clearStaffIdentity(eventId: string): void {
  try {
    sessionStorage.removeItem(staffKey(eventId));
  } catch {
    /* ignore */
  }
  notifyStaffChanged(eventId);
}

/** Which event's passcode should accompany outgoing API calls.
 * The workspace sets this on mount and clears it on unmount, so
 * judge-call PATCH/DELETEs (event-id-less URLs) are covered too. */
let authEventId: string | null = null;

export function setAuthEventContext(eventId: string | null): void {
  authEventId = eventId;
}

/** Fired when the server answers ORGANIZER_AUTH_REQUIRED — the workspace
 * listens for this to drop back to the lock screen (passcode rotated or
 * removed elsewhere, sessionStorage evicted, another device, …). */
export const AUTH_REQUIRED_EVENT = "ttprime:auth-required";

// ---------- Device owner key (the account layer's listing half) ----------
// One high-entropy key per browser, in localStorage (NOT sessionStorage — the
// organizer's device identity persists across tabs/sessions, that's the
// point: "Your events" follows the device). Sent as x-owner-key on every
// API call; the server stores only a SHA-256 hash of it.

const OWNER_KEY_STORAGE = "ttprime:owner-key";

/** This browser's stable owner key — created on first use. */
export function getOwnerKey(): string {
  try {
    const existing = localStorage.getItem(OWNER_KEY_STORAGE);
    if (existing && existing.length >= 16) return existing;
  } catch {
    /* private mode etc. — fall through to an ephemeral per-session key */
  }
  let key: string;
  try {
    key = crypto.randomUUID();
  } catch {
    // Older browser without randomUUID — 16 CSPRNG bytes as hex.
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    key = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  try {
    localStorage.setItem(OWNER_KEY_STORAGE, key);
  } catch {
    /* ephemeral fallback: still functional for this page load */
  }
  return key;
}

// ---------- R104 recovery: pocket-key storage helpers ----------
// Import replaces this device's owner key (the ONLY write path besides
// getOwnerKey's first-use creation — getOwnerKey reads fresh every call, so
// the imported identity takes effect on the next request with no reload).
// The saved flag is a plain per-device boolean (no PII — it says nothing
// about which events exist) that drives the settings/landing "key saved?"
// state and the claim-time save ritual.

const RECOVERY_SAVED_STORAGE = "ttprime:recovery-key-saved";

/** Adopt a recovery key as this device's owner key. Callers must have
 * validated via parseRecoveryKey first. */
export function adoptOwnerKey(key: string): void {
  try {
    localStorage.setItem(OWNER_KEY_STORAGE, key);
  } catch {
    /* private-mode devices keep the ephemeral key — import is best-effort
       there, honestly the same limitation the device already has */
  }
}

/** Device-local boolean: the organizer confirmed saving their pocket key. */
export function markRecoveryKeySaved(): void {
  try {
    localStorage.setItem(RECOVERY_SAVED_STORAGE, "1");
  } catch {
    /* storage unavailable — the flag is a convenience, not a requirement */
  }
}

export function isRecoveryKeySaved(): boolean {
  try {
    return localStorage.getItem(RECOVERY_SAVED_STORAGE) === "1";
  } catch {
    return false;
  }
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  // Auth recovery: when a request was authorized by the session-stored
  // passcode and the server rejects it (stale/rotated elsewhere), the client
  // clears the stored code and asks the workspace to re-lock. Explicit
  // passcode checks (the /auth verify endpoint, per-call overrides) never
  // trigger this — a wrong typed passcode is just an inline error.
  const sessionPasscode = authEventId ? getStoredPasscode(authEventId) : null;
  const usedSessionAuth = !!(sessionPasscode && !url.endsWith("/auth"));
  const staff = authEventId ? getStaffIdentity(authEventId) : null;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (sessionPasscode) headers["x-organizer-passcode"] = sessionPasscode;
  // Signed-in staff: ride the verified identity along so judge-call claims,
  // notes and score submissions are attributed server-side.
  if (staff) {
    headers["x-staff-id"] = staff.id;
    headers["x-staff-code"] = staff.code;
  }
  // Device identity: every call carries the owner key so the events list can
  // be scoped to "this device" and creation/claim/delete can stamp/verify it.
  headers["x-owner-key"] = getOwnerKey();
  // R82: safe GETs go conditional. Same reasoning as the public poll endpoints
  // (see apiFetchConditional): the workspace polls event detail / standings /
  // judge-calls on fixed intervals, the server stamps content-derived strong
  // ETags, and an unchanged poll is a body-less 304 replaying the stored data.
  // Content-derived etags self-invalidate — any mutation that changes the
  // payload changes the etag, so an invalidate-triggered refetch either 304s
  // (content genuinely unchanged — correct) or comes back fresh.
  const isSafeGet = (init?.method ?? "GET").toUpperCase() === "GET" && init?.body === undefined;
  const storeKey = isSafeGet ? `get:${url}` : null;
  const stored = storeKey ? conditionalStore.get(storeKey) : undefined;
  if (stored) headers["If-None-Match"] = stored.etag;
  let res: Response;
  try {
    res = await fetch(url, {
      cache: "no-store",
      ...init,
      // init may carry its own headers (none today) — merge defensively
      headers: { ...headers, ...((init?.headers as Record<string, string> | undefined) ?? {}) },
    });
  } catch {
    const err = new Error("Network request failed — check your connection and retry.") as ApiError;
    throw err;
  }

  if (res.status === 304 && stored) {
    return stored.data as T;
  }

  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.ok !== true) {
    if (storeKey) conditionalStore.delete(storeKey);
    if (res.status === 401 && (json?.code === "ORGANIZER_AUTH_REQUIRED" || (json?.code === "ORGANIZER_AUTH_INVALID" && usedSessionAuth))) {
      if (authEventId) clearStoredPasscode(authEventId);
      window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT, { detail: { eventId: authEventId } }));
    }
    const err = new Error(json?.error || `Request failed (${res.status}).`) as ApiError;
    err.status = res.status;
    err.details = json?.details;
    err.code = json?.code;
    throw err;
  }
  if (storeKey) {
    const etag = res.headers.get("etag");
    if (etag) {
      if (conditionalStore.size >= CONDITIONAL_CAP) {
        conditionalStore.delete(conditionalStore.keys().next().value as string);
      }
      conditionalStore.set(storeKey, { etag, data: json.data });
    } else {
      conditionalStore.delete(storeKey);
    }
  }
  return json.data as T;
}

// ---------- R81 conditional GET (public poll endpoints) ----------
// The venue screen + journey dialog poll every 15 s. The server now stamps
// those responses with a content-derived strong ETag; we keep the last
// {etag, data} pair per endpoint and send If-None-Match. An unchanged poll
// comes back as a body-less 304 and we replay the stored object — same
// reference, so TanStack's structural sharing skips the re-render churn too.
// Content-derived etags are self-invalidating (any mutation that changes the
// payload changes the etag), so there is no client-side invalidation to get
// wrong. Anything unexpected — 429, 500, a deploy that reshapes the payload —
// drops the entry and the next poll is simply a full fetch. If a CDN strips
// the ETag header entirely, no entry is ever stored and behavior matches
// today's exactly: the optimization degrades to a no-op, never to staleness.
const CONDITIONAL_CAP = 48;
const conditionalStore = new Map<string, { etag: string; data: unknown }>();

async function apiFetchConditional<T>(url: string, storeKey: string): Promise<T> {
  const stored = conditionalStore.get(storeKey);
  let res: Response;
  try {
    res = await fetch(url, {
      cache: "no-store",
      headers: stored ? { "If-None-Match": stored.etag } : undefined,
    });
  } catch {
    const err = new Error("Network request failed — check your connection and retry.") as ApiError;
    throw err;
  }
  if (res.status === 304 && stored) {
    return stored.data as T;
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.ok !== true) {
    conditionalStore.delete(storeKey);
    const err = new Error(json?.error || `Request failed (${res.status}).`) as ApiError;
    err.status = res.status;
    err.details = json?.details;
    err.code = json?.code;
    throw err;
  }
  const etag = res.headers.get("etag");
  if (etag) {
    if (conditionalStore.size >= CONDITIONAL_CAP) {
      // Oldest-inserted key first (Map iteration order) — same memory-bound
      // posture as the server-side micro-cache cap.
      conditionalStore.delete(conditionalStore.keys().next().value as string);
    }
    conditionalStore.set(storeKey, { etag, data: json.data });
  } else {
    conditionalStore.delete(storeKey);
  }
  return json.data as T;
}

// ---------- Types ----------

export interface StandingsResponse {
  standings: Standing[];
  // R71 groups/pools ("llaves"): pool labels ("" = the open pool) with each
  // pool's OWN ranked rows (ranks computed within the label by the same
  // engine). Empty/null when the event is ungrouped — the classic one board.
  groups: string[];
  groupStandings: Record<string, Standing[]> | null;
  meta: {
    lockedTables: number;
    roundsPlayed: number[];
    includesDroppedResults: boolean;
    /** LOCKED tables in exhibition rounds — recorded, but never counted. */
    exhibitionTablesLocked: number;
  };
}

export interface RoundGenerationResult {
  roundId: string;
  roundNumber: number;
  format: string;
  /** R80 bracket: the cut that seeded the first elim round (null otherwise). */
  cutSize: number | null;
  /** R80 bracket: pools too small to bracket (they sat the round out). */
  skippedPools: string[];
  rematchCount: number;
  byes: number;
  /** R85: how many of those BYEs the organizer named by hand. */
  manualByes: number;
  minPerTable: number;
  maxPerTable: number;
  /** Effective BYE award mode for this round. */
  byeAwardMode: ByeAwardMode;
  /** SWISS only: the method this seating was built with ("adjacent" | "sequential"). */
  pairingMethod: string | null;
  /** Fixed mode: the consolation actually granted. Average mode: null — each
   *  BYE holder's award is their own (visible on the round card). */
  byePoints: number | null;
}

export interface BonusRoundResult {
  roundId: string;
  roundNumber: number;
  label: string;
  countsTowardStandings: boolean;
  tables: number;
  byes: number;
  rematchCount: number;
  /** Effective BYE award mode for this bonus round. */
  byeAwardMode: ByeAwardMode;
  /** Fixed mode: the consolation granted. Average mode: null. */
  byePoints: number | null;
}

// ---------- Events ----------

export const listEvents = () => apiFetch<ApiEventSummary[]>("/api/events");

export const createEvent = (body: {
  name: string;
  gameName: string;
  description?: string;
  totalRounds: number;
  minPlayersPerTable: number;
  maxPlayersPerTable: number;
  // Tournament presets ship scoring rules at create time (same validation as PATCH).
  scoringRules?: ScoringRules;
  // Duplicate-with-roster: names copied from the source event in one atomic create.
  playerNames?: string[];
}) => apiFetch<ApiEventSummary>("/api/events", { method: "POST", body: JSON.stringify(body) });

export const getEvent = (eventId: string) =>
  apiFetch<ApiEventDetail>(`/api/events/${eventId}`);

export const updateEvent = (
  eventId: string,
  body: Partial<{
    name: string;
    gameName: string;
    description: string | null;
    descriptionEs: string | null;
    totalRounds: number;
    minPlayersPerTable: number;
    maxPlayersPerTable: number;
    published: boolean;
    organizerPasscode: string | null;
    publicBaseUrl: string | null;
    scoringRules: ScoringRules;
  }>,
  opts?: { passcode?: string }
) =>
  apiFetch<ApiEventDetail>(`/api/events/${eventId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    ...(opts?.passcode && { headers: { "x-organizer-passcode": opts.passcode } }),
  });

export const deleteEvent = (eventId: string, opts?: { passcode?: string }) =>
  apiFetch<{ deleted: boolean }>(`/api/events/${eventId}`, {
    method: "DELETE",
    ...(opts?.passcode && { headers: { "x-organizer-passcode": opts.passcode } }),
  });

export const claimEvent = (eventId: string) =>
  apiFetch<{ claimed: boolean; already: boolean }>(`/api/events/${eventId}/claim`, {
    method: "POST",
  });

// ---------- R106 rebind: pull events from another device key ----------
// The merge half of the ownership layer (the import dialog ADOPTS a key;
// this MOVES the other key's events onto this device's own key). The raw
// previous key travels in the body as proof of ownership — the pocket
// envelope stays parsed client-side, exactly like the import flow.

export type RebindResult = { merged: number; same: boolean };

export const rebindEvents = (previousKey: string) =>
  apiFetch<RebindResult>("/api/owner/rebind", {
    method: "POST",
    body: JSON.stringify({ previousKey }),
  });

// ---------- Lifecycle ----------

export const setStatus = (eventId: string, status: string) =>
  apiFetch<{ status: string }>(`/api/events/${eventId}/lifecycle`, {
    method: "POST",
    body: JSON.stringify({ status }),
  });

// ---------- Round timer (venue countdown) ----------

export const setRoundTimer = (eventId: string, action: "start" | "stop", durationMin?: number) =>
  apiFetch<{ roundTimer: { startedAt: string; durationMin: number } | null }>(
    `/api/events/${eventId}/timer`,
    {
      method: "POST",
      body: JSON.stringify({ action, ...(durationMin !== undefined && { durationMin }) }),
    }
  );

// ---------- Players ----------

export const addPlayers = (
  eventId: string,
  body: { name?: string; names?: string[]; demo?: boolean; count?: number; group?: string }
) =>
  apiFetch<ApiPlayer[]>(`/api/events/${eventId}/players`, {
    method: "POST",
    body: JSON.stringify(body),
  });

export const updatePlayer = (
  eventId: string,
  playerId: string,
  body: { name?: string; checkedIn?: boolean; dropped?: boolean; group?: string | null }
) =>
  apiFetch<ApiPlayer>(`/api/events/${eventId}/players/${playerId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });

export const deletePlayer = (eventId: string, playerId: string) =>
  apiFetch<{ deleted: boolean }>(`/api/events/${eventId}/players/${playerId}`, { method: "DELETE" });

/** Batch present/absent for every non-dropped player (one round trip). */
export const checkInAllPlayers = (eventId: string, checkedIn: boolean) =>
  apiFetch<{ updated: number; checkedIn: boolean }>(`/api/events/${eventId}/players/check-in-all`, {
    method: "POST",
    body: JSON.stringify({ checkedIn }),
  });

/** R72 auto-split: distribute players into pools in one shot. Snake keeps the
 *  roster order fair (A,B,B,A…); random shuffles first. scope "ungrouped"
 *  fills only the open pool, "all" re-tags everyone. Returns the fresh roster
 *  + per-pool counts so the dialog can show the resulting split honestly. */
export const assignGroups = (
  eventId: string,
  body: { pools: number; mode: "snake" | "random"; scope: "ungrouped" | "all"; labels?: string[] }
) =>
  apiFetch<{
    updated: number;
    pools: Array<{ label: string; count: number }>;
    players: ApiPlayer[];
  }>(`/api/events/${eventId}/groups/assign`, {
    method: "POST",
    body: JSON.stringify(body),
  });

// ---------- Pairings ----------

/** Options for POST /pairings — every field optional except the format. */
export interface GenerateRoundOptions {
  format: "SWISS" | "ROUND_ROBIN" | "SINGLE_ELIM";
  sizes?: { min: number; max: number };
  byePoints?: number;
  byeAwardMode?: ByeAwardMode;
  pairingMethod?: "adjacent" | "sequential";
  /** R80 bracket: first elim round cut ("Top 8"). */
  cut?: number;
  /** R85: players named to sit this round out (manual BYEs). */
  byePlayerIds?: string[];
}

export const generateRound = (eventId: string, opts: GenerateRoundOptions) =>
  apiFetch<RoundGenerationResult>(`/api/events/${eventId}/pairings`, {
    method: "POST",
    body: JSON.stringify({
      format: opts.format,
      ...(opts.sizes && { minPerTable: opts.sizes.min, maxPerTable: opts.sizes.max }),
      ...(opts.cut !== undefined && { cut: opts.cut }),
      ...(opts.byePoints !== undefined && { byePoints: opts.byePoints }),
      ...(opts.byeAwardMode !== undefined && { byeAwardMode: opts.byeAwardMode }),
      ...(opts.pairingMethod !== undefined && { pairingMethod: opts.pairingMethod }),
      ...(opts.byePlayerIds && opts.byePlayerIds.length > 0 && { byePlayerIds: opts.byePlayerIds }),
    }),
  });

export const unpairRound = (eventId: string, round: number) =>
  apiFetch<{ unpaired: number }>(`/api/events/${eventId}/pairings?round=${round}`, { method: "DELETE" });

// ---------- Bonus rounds (labeled side rounds for a player subset) ----------

export const createBonusRound = (
  eventId: string,
  body: {
    label: string;
    playerIds: string[];
    format: "SWISS" | "ROUND_ROBIN";
    countsTowardStandings?: boolean;
    minPerTable?: number;
    maxPerTable?: number;
    /** Per-round BYE consolation override (omitted = event default). */
    byePoints?: number;
    /** Per-round BYE award mode override (omitted = event default). */
    byeAwardMode?: ByeAwardMode;
  }
) =>
  apiFetch<BonusRoundResult>(`/api/events/${eventId}/bonus-rounds`, {
    method: "POST",
    body: JSON.stringify(body),
  });

export const deleteBonusRound = (eventId: string, round: number) =>
  apiFetch<{ removed: number; label: string | null }>(
    `/api/events/${eventId}/bonus-rounds?round=${round}`,
    { method: "DELETE" }
  );

// ---------- Seat edits (manual organizer fixes for a paired round) ----------

export const swapSeats = (eventId: string, roundNumber: number, players: [string, string]) =>
  apiFetch<{ round: ApiRound }>(`/api/events/${eventId}/pairings`, {
    method: "PATCH",
    body: JSON.stringify({ roundNumber, players }),
  });

export interface SeatReplaceResult {
  round: ApiRound;
  /** Table whose seat changed — 0 when the replacement took over the BYE. */
  tableNumber: number;
  /** True when the replacement was this round's BYE holder and the replaced
   * player inherited the BYE (trade-places flow). */
  displacedToBye: boolean;
  removePlayerId: string;
  addPlayerId: string;
}

/** Seat replacement ("no-show fix"): a roster player not seated this round
 * takes over a seated player's place — regular seat or BYE alike. */
export const replaceSeat = (
  eventId: string,
  roundNumber: number,
  removePlayerId: string,
  addPlayerId: string
) =>
  apiFetch<SeatReplaceResult>(`/api/events/${eventId}/pairings`, {
    method: "PATCH",
    body: JSON.stringify({ roundNumber, replace: { removePlayerId, addPlayerId } }),
  });

// ---------- Scores ----------

export interface ScoreSubmitPayload {
  pairingId: string;
  placements: Array<{
    playerId: string;
    placement: number;
    gamePoints: number;
    bonus?: number;
    tiebreakPoints?: number;
  }>;
  note?: string;
}

export const submitScore = (eventId: string, payload: ScoreSubmitPayload) =>
  apiFetch<ApiTableScore>(`/api/events/${eventId}/scores`, {
    method: "POST",
    body: JSON.stringify({ action: "submit", ...payload }),
  });

export const confirmScore = (eventId: string, pairingId: string) =>
  apiFetch<ApiTableScore>(`/api/events/${eventId}/scores`, {
    method: "POST",
    body: JSON.stringify({ action: "confirm", pairingId }),
  });
export const reopenScore = (eventId: string, pairingId: string) =>
  apiFetch<ApiTableScore>(`/api/events/${eventId}/scores`, {
    method: "POST",
    body: JSON.stringify({ action: "reopen", pairingId }),
  });

/** Withdraw a submitted (pending) score — back to MISSING. Completes the
 * seat-editing workflow: a round becomes editable again once nothing is submitted. */
export const resetScore = (eventId: string, pairingId: string) =>
  apiFetch<ApiTableScore>(`/api/events/${eventId}/scores`, {
    method: "POST",
    body: JSON.stringify({ action: "reset", pairingId }),
  });

// ---------- Organizer auth (light passcode) ----------

export interface OrganizerAuthResult {
  valid: boolean;
  protected: boolean;
}

/** Ask the server whether a passcode unlocks this event (lock-screen check).
 * Rate-limited server-side; errors carry stable codes for localization. */
export const verifyOrganizerPasscode = (eventId: string, passcode: string) =>
  apiFetch<OrganizerAuthResult>(`/api/events/${eventId}/auth`, {
    method: "POST",
    body: JSON.stringify({ passcode }),
  });

// ---------- Staff accounts (named, per event) ----------

export interface ApiStaffMember {
  id: string;
  name: string;
  role: string; // JUDGE | ORGANIZER
  active: boolean;
  /** Score-runner grant (organizer role is always allowed). */
  canEnterScores: boolean;
  createdAt: string;
}

export interface ApiStaffNameEntry {
  id: string;
  name: string;
  role: string;
  /** Capability flag for the sign-in picker ("can enter scores" label). */
  canEnterScores: boolean;
}

export interface StaffVerifyResult {
  valid: boolean;
  name: string;
  role: string;
  /** May this member enter table scores (organizer role implies yes). */
  canEnterScores: boolean;
}

/** Organizer-only: full staff list (no codes, obviously). */
export const listStaff = (eventId: string) =>
  apiFetch<{ staff: ApiStaffMember[] }>(`/api/events/${eventId}/staff`);

/** Organizer-only: create a named member; the plain 6-digit code is in the
 * response exactly once — hand it to the member right away. */
export const addStaff = (
  eventId: string,
  body: { name: string; role: "JUDGE" | "ORGANIZER"; canEnterScores?: boolean }
) =>
  apiFetch<ApiStaffMember & { code: string }>(`/api/events/${eventId}/staff`, {
    method: "POST",
    body: JSON.stringify(body),
  });

/** Organizer-only: rename / change role / (de)activate / reset the code /
 * toggle the score-runner grant. */
export const updateStaff = (
  eventId: string,
  staffId: string,
  body: { name?: string; role?: "JUDGE" | "ORGANIZER"; active?: boolean; resetCode?: boolean; canEnterScores?: boolean }
) =>
  apiFetch<ApiStaffMember & { code?: string }>(`/api/events/${eventId}/staff/${staffId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });

export const deleteStaff = (eventId: string, staffId: string) =>
  apiFetch<{ deleted: boolean }>(`/api/events/${eventId}/staff/${staffId}`, { method: "DELETE" });

/** Public (no passcode): active members' names for the sign-in picker. */
export const listStaffNames = (eventId: string) =>
  apiFetch<{ staff: ApiStaffNameEntry[] }>(`/api/events/${eventId}/staff/names`);

/** Staff sign-in check: name + code against the server (rate-limited). */
export const verifyStaffCode = (eventId: string, staffId: string, code: string) =>
  apiFetch<StaffVerifyResult>(`/api/events/${eventId}/staff/verify`, {
    method: "POST",
    body: JSON.stringify({ staffId, code }),
  });

// ---------- Standings ----------

export const getStandings = (eventId: string) =>
  apiFetch<StandingsResponse>(`/api/events/${eventId}/standings`);

/** The app's current language, read from the same localStorage key the
 * LanguageProvider persists ("ttp-lang"). Server CSV routes can't see React
 * state, so download helpers pass the preference along as ?lang= — one source
 * of truth, and a direct fetch outside the provider still localizes. */
export function currentLang(): "en" | "es" {
  try {
    return localStorage.getItem("ttp-lang") === "es" ? "es" : "en";
  } catch {
    return "en";
  }
}

/** Direct download URL for the results CSV (injection-safe, server-side).
 * Pass excludeDropped to scope the export to active players only. The output
 * language follows the app's language preference (R60). */
export const exportCsvUrl = (eventId: string, opts?: { excludeDropped?: boolean }) => {
  const params = new URLSearchParams({ lang: currentLang() });
  if (opts?.excludeDropped) params.set("includeDropped", "false");
  return `/api/events/${eventId}/export?${params.toString()}`;
};

/** Fetch the results CSV with auth headers and trigger a browser download.
 * Unlike a plain <a download>, this keeps the organizer passcode attached and
 * surfaces 401/404/500 honestly instead of saving an error page as a file.
 * R92: the passcode header is only sent when one is actually stored — an
 * EMPTY header counts as "provided" server-side and produced "That passcode
 * is not correct." instead of the honest re-lock prompt. */
export async function downloadCsv(eventId: string, opts?: { excludeDropped?: boolean }): Promise<void> {
  const storedPasscode = authEventId ? getStoredPasscode(authEventId) : null;
  const res = await fetch(exportCsvUrl(eventId, opts), {
    headers: storedPasscode ? { "x-organizer-passcode": storedPasscode } : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    if (res.status === 401 && json?.code === "ORGANIZER_AUTH_REQUIRED") {
      window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT, { detail: { eventId: authEventId } }));
    }
    const err = new Error(json?.error || `Export failed (${res.status}).`) as ApiError;
    err.status = res.status;
    err.code = json?.code;
    throw err;
  }
  const blob = await res.blob();
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const filename = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? `results-${eventId}.csv`;
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Fetch the judge-call history CSV (queue + notes threads) with auth headers
 * and trigger a browser download. Same contract as downloadCsv: keeps the
 * organizer passcode attached, surfaces 401/404/500 honestly instead of
 * saving an error page as a file. */
export async function downloadJudgeCallsCsv(eventId: string): Promise<void> {
  const storedPasscode = authEventId ? getStoredPasscode(authEventId) : null;
  const res = await fetch(`/api/events/${eventId}/judge-calls/export?lang=${currentLang()}`, {
    headers: storedPasscode ? { "x-organizer-passcode": storedPasscode } : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    if (res.status === 401 && json?.code === "ORGANIZER_AUTH_REQUIRED") {
      window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT, { detail: { eventId: authEventId } }));
    }
    const err = new Error(json?.error || `Export failed (${res.status}).`) as ApiError;
    err.status = res.status;
    err.code = json?.code;
    throw err;
  }
  const blob = await res.blob();
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const filename = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? `judge-calls-${eventId}.csv`;
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------- Public share view (venue screen) ----------

export interface ShareViewResponse {
  event: {
    name: string;
    gameName: string;
    description: string | null;
    /** Optional Spanish variant (R69) — the venue renders it for es viewers. */
    descriptionEs: string | null;
    status: string;
    currentRound: number;
    totalRounds: number;
    eventCode: string;
    /** Public origin the QR should point at — null = this device's origin. */
    publicBaseUrl: string | null;
    /** Round countdown clock (null = no timer running). Clients compute the
     *  remaining time as startedAt + durationMin − now — zero server ticks. */
    roundTimer: { startedAt: string; durationMin: number } | null;
  };
  hasCurrentRound: boolean;
  tables: Array<{ tableNumber: number; players: string[]; scoreState: ScoreState; seeds: number[] | null }>;
  /** R80 bracket: present while the CURRENT round is a top-cut round. */
  bracket: { cutSize: number | null } | null;
  /** Regular-round BYE seats of the current round — shown as a "sitting out"
   *  line so the big screen explains missing faces during regular rounds. */
  currentByes: Array<{ player: string; points: number }>;
  bonusRounds: Array<{
    round: number;
    label: string;
    exhibition: boolean;
    /** BYE seats of this bonus round with their awarded consolation points. */
    byes: Array<{ player: string; points: number }>;
    tables: Array<{ tableNumber: number; players: string[]; scoreState: ScoreState; seeds: number[] | null }>;
  }>;
  published: boolean;
  standings: Standing[] | null;
  // R78 venue↔organizer parity: the same rank-movement chips the workspace
  // table shows, precomputed server-side over the identical input set.
  // Aggregate rank deltas only — nothing the published standings don't
  // already show. Null when unpublished or fewer than two locked rounds.
  movement: MovementPayload | null;
  // Per-pool movement matching groupStandings — a pool's chip always
  // describes the pool's own ranks, never the mixed board.
  groupMovement: Record<string, MovementPayload | null> | null;
  // R71: pool labels ("" = open pool) + each pool's own ranked rows for the
  // venue's podium tabs. Empty/null when the event is ungrouped or hidden.
  groups: string[];
  groupStandings: Record<string, Standing[]> | null;
  /** Last few confirmed results, newest first — present only when the
   *  organizer publishes standings (same visibility policy). `at` is the
   *  confirmation stamp (ISO) used for the ticker's per-row age display. */
  recent: Array<{ round: number; table: number; winners: string[]; shared: boolean; points: number; at: string }>;
  /** Scoring rules in effect — public provenance for the venue print sheet. */
  scoringRules: ScoringRules;
  /** Highest regular round that exists (0 before the first pairing). */
  lastRoundNumber: number;
  /** Kiosk self check-in roster — only present while the event is CHECK_IN. */
  checkIn: {
    players: Array<{ id: string; name: string; checkedIn: boolean; dropped: boolean }>;
  } | null;
  openJudgeCalls: number;
}

// R81: conditional GET — unchanged 15 s polls arrive as body-less 304s and
// the stored payload replays (see apiFetchConditional).
//
// R84 Lighthouse round: the layout's inline bootstrap fires the by-code fetch
// at HTML-parse time (before any JS chunk) and stashes the promise on
// window.__ttpPrefetch. The venue's first data read consumes it here instead
// of re-fetching — the payload is already in flight/arrived by the time React
// hydrates, which removes the entire API leg from the LCP waterfall. The
// response's ETag seeds the conditional store so the first poll (15 s later)
// is already 304-eligible. One-shot by construction: the stash is deleted
// before awaiting, and any failure (reject, 404, reshaped payload) falls
// through to the ordinary conditional fetch below.
type PrefetchStash = { code: string; promise: Promise<{ etag: string | null; body: unknown } | null> };

export const getShareView = async (rawCode: string) => {
  const code = rawCode.trim().toUpperCase();
  const w = window as Window & { __ttpPrefetch?: PrefetchStash };
  const boot = w.__ttpPrefetch;
  if (boot && boot.code === code) {
    delete w.__ttpPrefetch; // consume exactly once — later polls are conditional
    try {
      const pre = await boot.promise;
      const body = pre?.body as { ok?: boolean; data?: ShareViewResponse } | null | undefined;
      if (pre && body && body.ok === true && body.data) {
        if (pre.etag) {
          if (conditionalStore.size >= CONDITIONAL_CAP) {
            conditionalStore.delete(conditionalStore.keys().next().value as string);
          }
          conditionalStore.set(`share:${code}`, { etag: pre.etag, data: body.data });
        }
        return body.data;
      }
    } catch {
      // prefetch failed (offline blip, aborted) — the normal fetch below retries honestly
    }
  }
  return apiFetchConditional<ShareViewResponse>(`/api/events/by-code/${encodeURIComponent(code)}`, `share:${code}`);
};

// ---------- Public player journey (venue stats dialog, R75) ----------

/** One round of a player's public journey. Mirrors the organizer's
 *  PlayerHistoryRound, but the server only fills the numbers for LOCKED
 *  tables — pending rounds ride along as a state, never a score. */
export interface PublicJourneyRound {
  roundNumber: number;
  isBonus: boolean;
  label: string | null;
  countsTowardStandings: boolean;
  tableNumber: number;
  isBye: boolean;
  tablemates: Array<{ name: string }>;
  scoreState: ScoreState;
  placement: number | null;
  gamePoints: number | null;
  bonus: number | null;
  basePoints: number | null;
  total: number | null;
  cumulative: number | null;
}

export interface PublicJourneyResponse {
  player: { id: string; name: string };
  rounds: PublicJourneyRound[];
  stats: {
    roundsSeated: number;
    roundsLocked: number;
    wins: number;
    bestPlacement: number | null;
    points: number;
    avgPoints: number;
  };
}

export const getPublicPlayerJourney = (code: string, playerId: string) =>
  apiFetchConditional<PublicJourneyResponse>(
    `/api/events/by-code/${encodeURIComponent(code)}/players/${encodeURIComponent(playerId)}/journey`,
    `journey:${code}:${playerId}`
  );

// ---------- Join by code (landing) ----------

/** Minimal code→event lookup for the landing "Join by code" box. Boolean
 *  ownership flags only — the heavy venue payload stays a separate call. */
export interface EventResolve {
  id: string;
  name: string;
  gameName: string;
  status: string;
  playerCount: number;
  passcodeProtected: boolean;
  published: boolean;
  owned: boolean;
}

export const resolveEventByCode = (rawCode: string) => {
  // R83 conditional GET — the last public GET route joins share + journey.
  // Key on the normalized code so "abc" and "ABC" share one entry; the
  // payload's per-viewer `owned` flag is coherent because the store is
  // per-device and any ownership flip changes the body (and thus the etag).
  const code = rawCode.trim().toUpperCase();
  return apiFetchConditional<EventResolve>(
    `/api/events/by-code/${encodeURIComponent(code)}/resolve`,
    `resolve:${code}`
  );
};

export const createJudgeCall = (
  code: string,
  body: { tableNumber: number; message?: string | null }
) =>
  apiFetch<{ id: string; tableNumber: number; round: number; message: string | null; status: string; createdAt: string }>(
    `/api/events/by-code/${encodeURIComponent(code)}/judge-calls`,
    { method: "POST", body: JSON.stringify(body) }
  );

export interface SelfCheckInResult {
  checkedIn: boolean;
  /** True when the player was already checked in (idempotent no-op). */
  already: boolean;
  name: string;
}

/** Kiosk self check-in: a player taps their own name on the venue screen.
 * Public, rate-limited, only open while the event is in CHECK_IN. */
export const selfCheckIn = (code: string, playerId: string) =>
  apiFetch<SelfCheckInResult>(
    `/api/events/by-code/${encodeURIComponent(code)}/check-in`,
    { method: "POST", body: JSON.stringify({ playerId }) }
  );

// ---------- Judge-call queue (organizer) ----------

export interface ApiJudgeCall {
  id: string;
  tableNumber: number;
  round: number;
  message: string | null;
  status: string;
  assignee: string | null;
  /** True when the claim was made by a signed-in staff member (authoritative). */
  assigneeVerified: boolean;
  noteCount: number;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ApiJudgeNote {
  id: string;
  author: string;
  /** True when the note was posted by a signed-in staff member (authoritative). */
  authorVerified: boolean;
  text: string;
  createdAt: string;
}

export interface JudgeCallsResponse {
  open: ApiJudgeCall[];
  resolved: ApiJudgeCall[];
  counts: { open: number; resolved: number };
}

export const getJudgeCalls = (eventId: string) =>
  apiFetch<JudgeCallsResponse>(`/api/events/${eventId}/judge-calls`);

export const resolveJudgeCall = (callId: string) =>
  apiFetch<ApiJudgeCall>(`/api/judge-calls/${callId}`, { method: "PATCH", body: JSON.stringify({ action: "resolve" }) });

export const reopenJudgeCall = (callId: string) =>
  apiFetch<ApiJudgeCall>(`/api/judge-calls/${callId}`, { method: "PATCH", body: JSON.stringify({ action: "reopen" }) });

export const dismissJudgeCall = (callId: string) =>
  apiFetch<{ deleted: boolean }>(`/api/judge-calls/${callId}`, { method: "DELETE" });

/** Claim (assignee name) or release (null) an open call. When the device
 * holds a verified staff identity the server overrides the name with the
 * signed-in member and stamps the account id (authoritative claim). */
export const assignJudgeCall = (callId: string, assignee: string | null) =>
  apiFetch<ApiJudgeCall>(
    `/api/judge-calls/${callId}`,
    { method: "PATCH", body: JSON.stringify(assignee ? { action: "assign", assignee } : { action: "release" }) }
  );

export const getJudgeNotes = (callId: string) =>
  apiFetch<{ notes: ApiJudgeNote[] }>(`/api/judge-calls/${callId}/notes`);

export const addJudgeNote = (callId: string, author: string, text: string) =>
  apiFetch<ApiJudgeNote>(`/api/judge-calls/${callId}/notes`, { method: "POST", body: JSON.stringify({ author, text }) });

export const deleteJudgeNote = (callId: string, noteId: string) =>
  apiFetch<{ deleted: boolean }>(`/api/judge-calls/${callId}/notes/${noteId}`, { method: "DELETE" });

// Re-exports for component convenience (types defined in this file are
// exported at their definition — only imported ones are re-exported here)
export type {
  ApiEventDetail,
  ApiEventSummary,
  ApiPlayer,
  ApiRound,
  ApiTableScore,
  Standing,
};

// ---------- Organizer accounts (PROD-002 — the optional durable identity) ----------
// The session rides an HttpOnly cookie the server sets on register/login;
// every same-origin apiFetch carries it automatically. The account is the
// LISTING identity only — per-event authority stays with the passcode and
// staff codes, so these calls never need an event id.

export interface ApiAccount {
  id: string;
  email: string;
  displayName: string | null;
}

export const getAccount = () => apiFetch<{ account: ApiAccount | null }>("/api/auth/me");

export const registerAccount = (input: { email: string; password: string; displayName?: string }) =>
  apiFetch<{ account: ApiAccount }>("/api/auth/register", { method: "POST", body: JSON.stringify(input) });

export const loginAccount = (input: { email: string; password: string }) =>
  apiFetch<{ account: ApiAccount }>("/api/auth/login", { method: "POST", body: JSON.stringify(input) });

export const logoutAccount = () =>
  apiFetch<{ signedIn: boolean }>("/api/auth/logout", { method: "POST", body: JSON.stringify({}) });

/** Link every event THIS device owns (owner-key match) to the signed-in
 *  account. Idempotent server-side — re-linking reports 0. */
export const claimDeviceEvents = () =>
  apiFetch<{ linked: number }>("/api/auth/claim-events", { method: "POST", body: JSON.stringify({}) });
