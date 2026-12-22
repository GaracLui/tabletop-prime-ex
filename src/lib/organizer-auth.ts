// PROD-002 — optional organizer accounts: sessions, hashing, cookie.
//
// Scope discipline (the audit's exact words: "Add optional organizer accounts
// while keeping zero-friction anonymous event creation"). Accounts are the
// durable LISTING identity only:
//   - creating/claiming an event while signed in links it to the account, so
//     "Your events" follows the organizer across devices (leagues/seasons);
//   - anonymous device-scoped events stay the default flow, untouched;
//   - per-event authority is UNCHANGED — the passcode and staff codes (auth.ts)
//     still decide who may mutate an event, because an account proves nothing
//     about a specific tournament. v1 deliberately ships no email verification
//     and no password reset: nothing requires an account, so losing one is
//     recoverable by simply creating another and re-linking the device.
//
// Sessions: HMAC-signed stateless tokens in an HttpOnly cookie
// (`v1.<accountId>.<expiresMs>.<hmac>`), 30-day sliding-free lifetime. No
// server-side session table — verification is two hashes and a DB existence
// check, and revocation happens implicitly at expiry. AUTH_SECRET signs the
// tokens; in production it is REQUIRED (every auth endpoint 503s without it —
// fail-closed); development falls back to a fixed string so the sandbox works
// with zero setup.
//
// Passwords reuse the per-event passcode scheme (scrypt "salt:hash",
// timing-safe compare — hashPasscode/verifyPasscode in tournament/auth.ts),
// with the same brute-force discipline: failed verifications consume a
// per-client budget BEFORE the expensive scrypt work.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export const ACCOUNT_COOKIE = "ttp_org";

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/** The signing secret, or null when the deployment has not configured one. */
function sessionSecret(): string | null {
  const raw = process.env.AUTH_SECRET?.trim();
  if (raw) return raw;
  // Dev fallback — sandbox/dev keeps working with zero setup; production
  // (NODE_ENV=production) never sees this branch.
  if (process.env.NODE_ENV !== "production") return "ttp-dev-only-insecure-session-secret";
  return null;
}

/** Whether the accounts feature is usable on this deployment. */
export function accountsConfigured(): boolean {
  return sessionSecret() !== null;
}

function hmacHex(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/** Mint a session token for an account id. Callers must gate on
 *  accountsConfigured() first (register/login do). */
export function signSessionToken(accountId: string): string {
  const secret = sessionSecret()!;
  const expires = Date.now() + SESSION_TTL_MS;
  const payload = `${accountId}.${expires}`;
  return `v1.${payload}.${hmacHex(secret, payload)}`;
}

/** Verify a session token → account id, or null (absent/malformed/expired/
 *  mis-signed all collapse to null — the caller treats it as anonymous). */
export function verifySessionToken(token: string): string | null {
  const secret = sessionSecret();
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  const [, accountId, expires, sig] = parts;
  if (!/^\d+$/.test(expires) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  if (Number(expires) < Date.now()) return null;
  const expected = Buffer.from(hmacHex(secret, `${accountId}.${expires}`), "hex");
  const actual = Buffer.from(sig, "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  return accountId;
}

export type SessionAccount = { id: string; email: string; displayName: string | null };

/** Resolve the signed-in account for a request (cookie-based). Null = the
 *  caller is anonymous — never an error, just the default flow. */
export async function resolveSessionAccount(
  req: Pick<NextRequest, "cookies">
): Promise<SessionAccount | null> {
  const token = req.cookies.get(ACCOUNT_COOKIE)?.value;
  if (!token) return null;
  const accountId = verifySessionToken(token);
  if (!accountId) return null;
  // Existence check: a deleted account invalidates outstanding tokens.
  return db.organizerAccount.findUnique({
    where: { id: accountId },
    select: { id: true, email: true, displayName: true },
  });
}

/** Attach the session cookie to a response (register/login). */
export function setSessionCookie(res: NextResponse, token: string): void {
  res.cookies.set({
    name: ACCOUNT_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

/** Clear the session cookie (logout — and best-effort on stale tokens). */
export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set({
    name: ACCOUNT_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

/** Canonical email form — the login key is lowercase+trimmed. */
export function normalizeAccountEmail(raw: string): string {
  return raw.trim().toLowerCase();
}
