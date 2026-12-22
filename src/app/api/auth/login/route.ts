// POST /api/auth/login — sign in to an organizer account (PROD-002).
//
// Brute-force discipline mirrors the staff-code and passcode guards
// (tournament/auth.ts): failed verifications from one client+email consume a
// shared budget, and once the budget is exhausted further guesses are
// refused WITHOUT any scrypt/DB work. Successful sign-ins never consume
// budget — a real organizer signing in and out repeatedly is never throttled.

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, rateBudgetExhausted, rateLimit, readJson } from "@/lib/tournament/api";
import { verifyPasscode } from "@/lib/tournament/auth";
import {
  accountsConfigured,
  normalizeAccountEmail,
  setSessionCookie,
  signSessionToken,
} from "@/lib/organizer-auth";

const loginSchema = z.object({
  email: z.string().trim().min(3).max(254).email("Provide a valid email address."),
  password: z.string().min(1, "Enter your password.").max(200),
});

export async function POST(req: NextRequest) {
  if (!accountsConfigured()) {
    return fail("Organizer accounts are not configured on this deployment.", 503, undefined, "AUTH_DISABLED");
  }
  if (!rateLimit(clientKey(req, "auth:login"), 30)) {
    return fail("Too many requests — try again in a minute.", 429, undefined, "RATE_LIMITED");
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch {
    return fail("Invalid JSON body.", 400);
  }
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`), "VALIDATION");
  }

  const email = normalizeAccountEmail(parsed.data.email);
  const failKey = clientKey(req, `login-fail:${email}`);
  // Peek before the expensive work — an exhausted budget is answered with a
  // cheap 429 (same early-reject rationale as requireOrganizer).
  if (rateBudgetExhausted(failKey, 10)) {
    return fail("Too many attempts — wait a minute and try again.", 429, undefined, "AUTH_RATE_LIMITED");
  }

  // Deploy hardening: the findUnique was unguarded — a paused/stale database
  // answered Vercel's empty-body 500 with zero diagnostics (same incident
  // signature as GET /api/events). Classified now, like the other auth
  // routes; brute-force budget accounting is untouched.
  try {
    const account = await db.organizerAccount.findUnique({
      where: { email },
      select: { id: true, email: true, displayName: true, passwordHash: true },
    });
    if (account && verifyPasscode(parsed.data.password, account.passwordHash)) {
      const res = ok({ account: { id: account.id, email: account.email, displayName: account.displayName } });
      setSessionCookie(res, signSessionToken(account.id));
      return res;
    }

    // Only FAILED verifications consume the brute-force budget.
    if (!rateLimit(failKey, 10)) {
      return fail("Too many attempts — wait a minute and try again.", 429, undefined, "AUTH_RATE_LIMITED");
    }
    return fail("That email and password don't match an account.", 401, undefined, "AUTH_INVALID");
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[auth:login]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
