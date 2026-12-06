// Light organizer auth — event passcode (audit S-series "fail-closed" theme).
//
// Design: opt-in per event. `passcodeHash === null` → no protection (all
// previous behavior preserved). When set, every MUTATING endpoint requires the
// `x-organizer-passcode` header to verify. Reads stay open: the venue screen,
// QR share page and standings displays need them (single-organizer sandbox —
// this is deliberately lighter than the original repo's Supabase RLS layer).
//
// Hashing: scrypt (node:crypto) with a 16-byte random salt, stored as
// "salt:hash" hex. Comparison is timing-safe. Verification failures are
// rate-limited per event+IP to blunt brute-force attempts.

import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { clientKey, fail, rateBudgetExhausted, rateLimit } from "./api";

const KEY_LEN = 32;

export function hashPasscode(passcode: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(passcode.normalize("NFKC"), salt, KEY_LEN);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPasscode(passcode: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  try {
    const expected = Buffer.from(hashHex, "hex");
    const actual = scryptSync(passcode.normalize("NFKC"), Buffer.from(saltHex, "hex"), expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

const HEADER = "x-organizer-passcode";

/**
 * Organizer guard for mutating endpoints. Returns a fail Response when the
 * request may NOT proceed, or null when the caller is allowed through:
 * - event has no passcode → allowed (feature is opt-in);
 * - event is protected → header must verify against the master passcode
 *   OR against an active ORGANIZER-role staff member's personal code
 *   (multi-organizer: co-organizers unlock with their own code, revocable
 *   individually without rotating the master).
 */
export async function requireOrganizer(
  req: Request,
  event: { passcodeHash: string | null; id: string }
): Promise<NextResponse | null> {
  if (!event.passcodeHash) return null; // opt-in: unlocked event

  const failKey = clientKey(req, `auth-fail:${event.id}`);
  const provided = req.headers.get(HEADER);
  if (!provided) {
    return organizerAuthRequired();
  }
  // Cheap pre-check BEFORE the expensive work: once this event+IP's failure
  // budget is spent, further guesses get a 429 without any scrypt/DB cost
  // (a wrong-passcode flood must not become a hash-computation DoS). The
  // consuming increment below still runs only on FAILED verifications, so
  // a legitimate caller is never throttled for succeeding — though after
  // ten failures from this IP even a correct code waits out the ≤60s window.
  if (rateBudgetExhausted(failKey, 10)) {
    return fail("Too many attempts — wait a minute and try again.", 429, undefined, "ORGANIZER_RATE_LIMITED");
  }
  if (verifyPasscode(provided, event.passcodeHash)) {
    return null;
  }
  // Master passcode didn't match — try active ORGANIZER staff codes.
  const organizers = await db.staffMember.findMany({
    where: { eventId: event.id, active: true, role: "ORGANIZER" },
    select: { codeHash: true },
  });
  for (const member of organizers) {
    if (verifyPasscode(provided, member.codeHash)) return null;
  }
  // Only FAILED verifications count against the brute-force budget.
  // Successful organizer actions must never be throttled — a real event
  // easily does a dozen mutations per minute (score, confirm, pair…).
  if (!rateLimit(failKey, 10, 60_000)) {
    return fail("Too many attempts — wait a minute and try again.", 429, undefined, "ORGANIZER_RATE_LIMITED");
  }
  return organizerAuthInvalid();
}

function organizerAuthRequired() {
  return fail(
    "This event is passcode protected. Send the x-organizer-passcode header to make changes.",
    401,
    undefined,
    "ORGANIZER_AUTH_REQUIRED"
  );
}

function organizerAuthInvalid() {
  return fail("That passcode is not correct.", 401, undefined, "ORGANIZER_AUTH_INVALID");
}

export { HEADER as ORGANIZER_PASSCODE_HEADER, organizerAuthRequired, organizerAuthInvalid };

// ---------------------------------------------------------------------------
// Staff code generation — SINGLE source for both create and reset. History:
// the original 4-digit version (9k keyspace) also carried modulo bias
// (65536 % 9000 ≠ 0, low values ~8× likelier). The R48 sweep shipped the
// rejection-sampled 6-digit form on the CREATE route, but the reset path in
// staff/[staffId] kept a stale copy — a reset silently downgraded the
// credential to the weak keyspace. Living here means that can't happen again:
// staff names/ids are public (sign-in picker), so the code IS the credential
// and the keyspace matters against the shared 10-failed-verifications/min
// budget. Existing members keep their (hashed) old codes; verifyPasscode is
// generic over the stored format.
// ---------------------------------------------------------------------------

/** CSPRNG 6-digit staff code (100000–999999), rejection-sampled (no modulo
 * bias): values are drawn from the largest 2^32 multiple below the range
 * mapping, so every code is exactly equally likely. */
export function generateStaffCode(): string {
  const bytes = new Uint8Array(4);
  const max = 900_000; // 100000..999999
  const limit = Math.floor(0x1_0000_0000 / max) * max; // largest 2^32 multiple
  for (;;) {
    crypto.getRandomValues(bytes);
    const n = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
    if (n < limit) return String(100_000 + (n % max));
  }
}

// ---------------------------------------------------------------------------
// Device ownership — the account layer's listing half.
//
// Every browser generates one high-entropy owner key (stored in localStorage,
// auto-attached as x-owner-key). Events created by a device are stamped with a
// SHA-256 hash of that key; the "Your events" list answers only with
// unclaimed (legacy) events plus events owned by the calling device, and
// deleting a claimed event requires the owner key or the passcode. Unlike the
// passcode this is not a secret shared with staff — it never leaves the
// organizer's own browser except as this hashed-equivalent header.
//
// Hashing: plain SHA-256 (deterministic, so the list can look equality) —
// safe precisely because the input is 122 bits of CSPRNG output, not a
// human-chosen secret; brute-force is not a realistic path.
// ---------------------------------------------------------------------------

export const OWNER_KEY_HEADER = "x-owner-key";

/** SHA-256 hex of a device owner key. */
export function hashOwnerKey(key: string): string {
  return createHash("sha256").update(key.normalize("NFKC")).digest("hex");
}

/** Read + validate the owner key header. Accepts 16–128 chars of url-safe
 * token material (UUIDs and hex both fit); anything else is treated as
 * absent so a corrupted client never poisons stored hashes. */
export function resolveOwnerKeyHash(req: Request): string | null {
  const raw = req.headers.get(OWNER_KEY_HEADER);
  if (!raw) return null;
  const key = raw.trim();
  if (key.length < 16 || key.length > 128 || !/^[A-Za-z0-9_-]+$/.test(key)) return null;
  return hashOwnerKey(key);
}

// ---------------------------------------------------------------------------
// Staff identity (named accounts) — attribution + judge-call authority.
//
// The client sends x-staff-id + x-staff-code on requests made by a signed-in
// staff member. Verification is server-side against the scrypt-hashed code,
// so claims/notes/score stamps become authoritative rather than typed-in
// strings. Unlike the organizer passcode, a verified staff identity is also
// an AUTHORITY for judge-call queue actions (claim/resolve/notes) — that is
// the whole point: judges work calls from their own phones without holding
// the master passcode.
// ---------------------------------------------------------------------------

export const STAFF_ID_HEADER = "x-staff-id";
export const STAFF_CODE_HEADER = "x-staff-code";

export type StaffIdentity = {
  id: string;
  name: string;
  role: string;
  /** Score-runner grant — may submit/reset (pending) table scores. */
  canEnterScores: boolean;
};

/**
 * Resolve the staff identity carried by the request.
 * Returns:
 * - StaffIdentity  → headers present and verified (authoritative);
 * - null           → no staff headers at all (anonymous / passcode-only call);
 * - "invalid"      → headers present but wrong (unknown id, inactive member,
 *                    or bad code) — callers guarding BY identity must fail;
 * - "rate-limited" → too many failed verifications from this client.
 */
export async function resolveStaffIdentity(
  req: Request,
  eventId: string
): Promise<StaffIdentity | null | "invalid" | "rate-limited"> {
  const id = req.headers.get(STAFF_ID_HEADER);
  const code = req.headers.get(STAFF_CODE_HEADER);
  if (!id && !code) return null;
  if (!id || !code) return "invalid";

  const failKey = clientKey(req, `staff-fail:${eventId}`);
  // Peek before the DB+scrypt work — same early-reject rationale as the
  // organizer guard above (over-budget guesses are cheap to refuse).
  if (rateBudgetExhausted(failKey, 10)) return "rate-limited";

  const member = await db.staffMember.findFirst({
    where: { id, eventId, active: true },
    select: { id: true, name: true, role: true, codeHash: true, canEnterScores: true },
  });
  if (member && verifyPasscode(code, member.codeHash)) {
    return { id: member.id, name: member.name, role: member.role, canEnterScores: member.canEnterScores };
  }
  // Only failed verifications consume the brute-force budget.
  if (!rateLimit(failKey, 10, 60_000)) {
    return "rate-limited";
  }
  return "invalid";
}

function staffAuthInvalid() {
  return fail(
    "That staff code is not valid — sign in again or continue without a staff account.",
    401,
    undefined,
    "STAFF_AUTH_INVALID"
  );
}

function staffRateLimited() {
  return fail("Too many attempts — wait a minute and try again.", 429, undefined, "STAFF_RATE_LIMITED");
}

/**
 * Gate for judge-call queue actions: an organizer passcode OR any verified
 * staff member (judge or organizer role) may proceed. Returns null when
 * allowed; when allowed via staff, `identity` is non-null so the route can
 * stamp authoritative attribution.
 */
export async function requireOrganizerOrStaff(
  req: Request,
  event: { passcodeHash: string | null; id: string }
): Promise<{ denied: NextResponse; identity: null } | { denied: null; identity: StaffIdentity | null }> {
  const identity = await resolveStaffIdentity(req, event.id);
  if (identity === "invalid") return { denied: staffAuthInvalid(), identity: null };
  if (identity === "rate-limited") return { denied: staffRateLimited(), identity: null };
  if (identity) return { denied: null, identity };
  const denied = await requireOrganizer(req, event);
  if (denied) return { denied, identity: null };
  return { denied: null, identity: null };
}

function staffNotScorer() {
  return fail(
    "This staff account can't enter scores — the organizer grants score entry per member.",
    403,
    undefined,
    "STAFF_NOT_SCORER"
  );
}

function scorerOrganizerOnly() {
  return fail(
    "Confirming, reopening and locking results stay with the organizer — submit the table and the desk takes it from there.",
    403,
    undefined,
    "SCORER_ORGANIZER_ONLY_ACTION"
  );
}

/** Whether this identity may enter scores: organizer role always, judges by
 * the explicit score-runner grant. */
function mayEnterScores(identity: StaffIdentity): boolean {
  return identity.role === "ORGANIZER" || identity.canEnterScores;
}

/**
 * Gate for score actions (submit / confirm / reopen / reset). Authority order
 * matters: the master passcode always wins (an organizer who ALSO carries a
 * grant-less staff identity must never be blocked by their own staff sign-in),
 * then a verified staff identity with the score-runner grant, then deny.
 *
 * - Unprotected event (no passcode): open to everyone as before — the staff
 *   identity, when present, only contributes attribution.
 * - Protected event: passcode OR scorer identity. A signed-in staff member
 *   WITHOUT the grant gets an honest 403 (not a generic 401) so the runner
 *   knows exactly what's missing. Confirm/reopen stay organizer-only for
 *   staff (PENDING_CONFIRM is the organizer's review step).
 *
 * When allowed via staff, `identity` is non-null for attribution stamping.
 * `isStaffRunner` marks the restricted (submit/reset-only) authority.
 */
export async function requireOrganizerOrScorer(
  req: Request,
  event: { passcodeHash: string | null; id: string }
): Promise<
  | { denied: NextResponse; identity: null; isStaffRunner: false }
  | { denied: null; identity: StaffIdentity | null; isStaffRunner: boolean }
> {
  // 1) Master passcode path (also covers unprotected events).
  if (!event.passcodeHash) {
    const identity = await resolveStaffIdentity(req, event.id);
    // A WRONG staff code on an open event is still worth surfacing honestly
    // (stale identity after a code reset) — but never blocks the action.
    return { denied: null, identity: identity && identity !== "invalid" && identity !== "rate-limited" ? identity : null, isStaffRunner: false };
  }

  const provided = req.headers.get(HEADER);
  if (provided && verifyPasscode(provided, event.passcodeHash)) {
    return { denied: null, identity: null, isStaffRunner: false };
  }

  // Multi-organizer: a co-organizer's PERSONAL code rides the same
  // organizer-passcode header (stored as the session credential by the lock
  // screen) — it must unlock score actions too, with attribution.
  if (provided) {
    const organizers = await db.staffMember.findMany({
      where: { eventId: event.id, active: true, role: "ORGANIZER" },
      select: { id: true, name: true, codeHash: true },
    });
    for (const member of organizers) {
      if (verifyPasscode(provided, member.codeHash)) {
        return {
          denied: null,
          identity: { id: member.id, name: member.name, role: "ORGANIZER", canEnterScores: true },
          isStaffRunner: false,
        };
      }
    }
  }

  // 2) Staff identity path (score runners sign in with x-staff headers).
  const identity = await resolveStaffIdentity(req, event.id);
  if (identity === "rate-limited") return { denied: staffRateLimited(), identity: null, isStaffRunner: false };
  if (identity && identity !== "invalid") {
    if (!mayEnterScores(identity)) return { denied: staffNotScorer(), identity: null, isStaffRunner: false };
    return { denied: null, identity, isStaffRunner: identity.role !== "ORGANIZER" };
  }

  // 3) Neither credential worked. A WRONG staff code gets the staff message
  // (the device was signed in — "sign in again" is the honest instruction);
  // otherwise the standard organizer wording, required vs invalid.
  if (identity === "invalid") return { denied: staffAuthInvalid(), identity: null, isStaffRunner: false };
  if (!provided) return { denied: organizerAuthRequired(), identity: null, isStaffRunner: false };
  if (!rateLimit(clientKey(req, `auth-fail:${event.id}`), 10, 60_000)) {
    return { denied: fail("Too many attempts — wait a minute and try again.", 429, undefined, "ORGANIZER_RATE_LIMITED"), identity: null, isStaffRunner: false };
  }
  return { denied: organizerAuthInvalid(), identity: null, isStaffRunner: false };
}

export { staffAuthInvalid, staffRateLimited, staffNotScorer, scorerOrganizerOnly };
