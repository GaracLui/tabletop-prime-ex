// API envelope + validation helpers for the tournament API.
// Pattern inspired by the tabletop-prime-ex audit recommendations:
// one consistent envelope, zod-validated bodies, fail-closed guards.

import { NextResponse } from "next/server";
import { z } from "zod";

export function ok<T>(data: T, status = 200, cacheControl?: string) {
  return NextResponse.json(
    { ok: true as const, data },
    // R76 perf: public poll endpoints (venue screens) ship a short edge-cache
    // window so Vercel's CDN absorbs the 10–15 s polling heartbeat instead of
    // every screen re-entering the function. Only used by unauthenticated,
    // un-personalized GETs (no cookies, no per-user variation in this app).
    cacheControl ? { status, headers: { "Cache-Control": cacheControl } } : { status }
  );
}

export function fail(error: string, status = 400, details?: string[], code?: string) {
  return NextResponse.json(
    code ? { ok: false as const, error, details, code } : { ok: false as const, error, details },
    { status }
  );
}

// ---------- R81 conditional GET (public poll endpoints) ----------
// The venue screen polls the by-code payload every 15 s per open screen, and
// the journey dialog does the same while open. Between results almost every
// poll is byte-identical — so the routes serialize the envelope ONCE per
// micro-cache window, hash it into a strong ETag, and answer an unchanged
// poll with a body-less 304. A venue TV on conference Wi-Fi goes from
// re-downloading tens of KB every heartbeat to a header round-trip.

/** Content-derived strong ETag for a serialized response body.
 * Two independent 32-bit FNV-style lanes (different multiply constants and
 * mixing: xor-multiply vs add-multiply) packed with the byte length — cheap
 * (one pass, no allocation) and far beyond collision range for payloads that
 * are identical byte-for-byte anyway. Quoted per RFC 9110 strong etag syntax. */
export function etagOf(body: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
  }
  return `"${body.length.toString(36)}.${h1.toString(36)}.${h2.toString(36)}"`;
}

/** Ship a prepared JSON body with its content-derived ETag. A request whose
 * If-None-Match equals the current etag gets a body-less 304 carrying the
 * same cache-control — the client replays its stored copy and nothing moves
 * over the wire. Comparison is exact-string on purpose: `*` or etag lists
 * never match, so a caller can only 304 when it already holds THIS body. */
export function preparedOk(
  body: string,
  etag: string,
  opts: { cacheControl?: string; hit?: boolean; ifNoneMatch?: string | null } = {}
): Response {
  if (opts.ifNoneMatch && opts.ifNoneMatch.trim() === etag) {
    // 304s are never cache-fillers: only the validators the client should keep.
    const headers: Record<string, string> = { ETag: etag };
    if (opts.cacheControl) headers["Cache-Control"] = opts.cacheControl;
    if (opts.hit !== undefined) headers["x-cache"] = opts.hit ? "HIT" : "MISS";
    return new Response(null, { status: 304, headers });
  }
  const headers: Record<string, string> = { "Content-Type": "application/json", ETag: etag };
  if (opts.cacheControl) headers["Cache-Control"] = opts.cacheControl;
  if (opts.hit !== undefined) headers["x-cache"] = opts.hit ? "HIT" : "MISS";
  return new Response(body, { status: 200, headers });
}

/** Conditional-GET wrapper for the authenticated organizer polls (R82): the
 * workspace refetches event detail / standings / judge-calls on fixed
 * intervals, and between actions almost every response is byte-identical.
 * Serializes the envelope once, stamps a content-derived strong ETag, and
 * answers a matching If-None-Match with a body-less 304. No cache-control is
 * set — authed responses were never edge-cacheable — and the etag is derived
 * per-request, so viewer-varying payloads (owner-key flags on detail/list)
 * are automatically correct per device. */
export function conditionalOk(req: Request, data: unknown): Response {
  const body = JSON.stringify({ ok: true as const, data });
  return preparedOk(body, etagOf(body), { ifNoneMatch: req.headers.get("if-none-match") });
}

/** Shared scoring-rules validation — identical shape on create (presets)
 * and edit, so a preset can never smuggle in rules a PATCH would reject. */
export const scoringRulesSchema = z.object({
  /** 2–12 entries; index 0 = points for 1st place. Integers 0–100. */
  placementPoints: z
    .array(z.coerce.number().int().min(0).max(100))
    .min(2, "Provide points for at least 1st and 2nd place.")
    .max(12),
  byePoints: z.coerce.number().int().min(0).max(50),
  /** Event-default BYE award mode: a fixed consolation, or the floor of each
   *  BYE player's average across their locked countable rounds. */
  byeAwardMode: z.enum(["fixed", "average"]).default("fixed"),
  /** Applied left to right after total points; empty = ties stay ties. */
  tiebreakers: z
    .array(
      z.enum([
        "wins",
        "gamePoints",
        "tablePoints",
        "tiebreakPoints",
        "vpPercentage",
        "headToHead",
        "margin",
        "buchholz",
        "tableStrength",
        "bestPlacement",
        "dropWorstRound",
      ])
    )
    .max(5)
    .default([]),
  /** Points for tied placements at a table: each takes top placement's
   *  points, or the covered range is pooled and split evenly. */
  tiedPlacementPolicy: z.enum(["each", "split"]).default("each"),
  /** Which point components count toward the total — at least one. Disabled
   *  components stay recorded (history, exports, tiebreakers) but don't score. */
  components: z
    .object({
      position: z.boolean(),
      game: z.boolean(),
      bonus: z.boolean(),
    })
    .default({ position: true, game: true, bonus: true })
    .refine((c) => c.position || c.game || c.bonus, {
      message: "At least one point component must count toward the total.",
    }),
  /** Judge-call queue escalation (minutes). Cosmetics only — accepted any
   *  time, even on frozen events. Urgent must sit strictly above warn or the
   *  escalation ladder is incoherent. */
  judgeSla: z
    .object({
      warnMinutes: z.coerce.number().int().min(1).max(240),
      urgentMinutes: z.coerce.number().int().min(2).max(240),
    })
    .default({ warnMinutes: 3, urgentMinutes: 8 })
    .refine((s) => s.urgentMinutes > s.warnMinutes, {
      message: "The urgent threshold must be greater than the warning threshold.",
    }),
});

const CODE_CHARSET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no confusable chars (0/O, 1/I/L)

/** CSPRNG 6-char event code with collision retry (audit S9.4: never proceed on collision). */
export async function generateEventCode(): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    const code = Array.from(bytes, (b) => CODE_CHARSET[b % CODE_CHARSET.length]).join("");
    const existing = await (await import("@/lib/db")).db.event.findUnique({ where: { eventCode: code } });
    if (!existing) return code;
  }
  throw new Error("Could not allocate a unique event code — please retry.");
}

/** Simple in-memory rate limiter (per-IP, fixed window). Audit S7 baseline.
 *  Hardened (R48 security sweep): expired buckets are pruned opportunistically
 *  and the map is capped — keys derive from spoofable headers, so an attacker
 *  rotating them must never grow memory without bound. */
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
const RATE_BUCKET_CAP = 20_000;

function pruneRateBuckets(now: number): void {
  if (rateBuckets.size < 1024) return; // nothing worth a sweep yet
  for (const [k, b] of rateBuckets) {
    if (now > b.resetAt) rateBuckets.delete(k);
  }
}

export function rateLimit(key: string, limit = 30, windowMs = 60_000): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    if (rateBuckets.size >= RATE_BUCKET_CAP) pruneRateBuckets(now);
    if (rateBuckets.size >= RATE_BUCKET_CAP) {
      // Still full of live buckets: drop the OLDEST window so a new key can
      // always be served (attackers rotate keys; honest callers rarely hit
      // this path — the cap exists to bound memory, not to throttle them).
      let oldestKey: string | null = null;
      let oldestAt = Infinity;
      for (const [k, b] of rateBuckets) {
        if (b.resetAt < oldestAt) {
          oldestAt = b.resetAt;
          oldestKey = k;
        }
      }
      if (oldestKey) rateBuckets.delete(oldestKey);
    }
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

/** Non-consuming check: has this bucket's budget ALREADY been spent within
 *  the current window? Used by the auth guards to reject over-budget
 *  attempts BEFORE the expensive scrypt/DB work (a failed-verification flood
 *  must not turn into a hash-computation DoS), while genuine successes are
 *  never throttled — the consuming rateLimit() only runs after a failure. */
export function rateBudgetExhausted(key: string, limit = 30): boolean {
  const bucket = rateBuckets.get(key);
  return bucket !== undefined && Date.now() <= bucket.resetAt && bucket.count >= limit;
}

export function clientKey(req: Request, scope: string): string {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  return `${scope}:${ip}`;
}

/** Size-capped JSON body reader for request handlers. `req.json()` buffers the
 *  whole body unbounded — a public endpoint parsing a 100 MB body is a memory
 *  DoS. Content-Length short-circuits the worst cases; the post-read length
 *  check catches chunked bodies that lie about their size. Max 256 KB by
 *  default: every schema in this app is far below that. */
export async function readJson(req: Request, maxBytes = 256 * 1024): Promise<unknown> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new PayloadTooLargeError();
  }
  const text = await req.text();
  if (text.length > maxBytes) throw new PayloadTooLargeError();
  return JSON.parse(text);
}

export class PayloadTooLargeError extends Error {
  constructor() {
    super("Request body too large.");
    this.name = "PayloadTooLargeError";
  }
}

/**
 * Standings-countable scores with their round metadata, already normalized:
 * - exhibition rounds (isBonus && countsTowardStandings === false) are
 *   excluded — they are played and recorded, but never touch standings or
 *   Swiss seeding;
 * - a DISPUTED table contributes its CONFIRMED result (kept intact in
 *   placementsJson while the challenge sits in disputedPlacementsJson, R92)
 *   mapped to state "LOCKED" so every consumer — computeStandings, bye
 *   averages, seeding, CSV — treats the provisional original as counting
 *   exactly once, in exactly the same way. Legacy DISPUTED rows (pre-R92,
 *   proposal-less) stay excluded, matching their historical behavior.
 * Single source of truth so standings, CSV export, pairing and share views agree.
 */
export async function fetchStandingsScores(eventId: string): Promise<
  Array<{ state: string; placementsJson: string | null; round: number }>
> {
  const { db } = await import("@/lib/db");
  const rows = await db.tableScore.findMany({
    where: { eventId, state: { in: ["LOCKED", "DISPUTED"] } },
    select: {
      state: true,
      placementsJson: true,
      disputedPlacementsJson: true,
      round: true,
      pairing: { select: { round: { select: { isBonus: true, countsTowardStandings: true } } } },
    },
  });
  return rows
    .filter((s) => !(s.pairing.round.isBonus && !s.pairing.round.countsTowardStandings))
    .filter((s) => s.state === "LOCKED" || s.disputedPlacementsJson != null)
    .map((s) => ({
      // Disputed tables count with their still-standing confirmed result.
      state: s.state === "DISPUTED" ? "LOCKED" : s.state,
      placementsJson: s.placementsJson,
      round: s.round,
    }));
}
