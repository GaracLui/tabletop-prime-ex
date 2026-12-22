// POST /api/auth/register — create an organizer account (PROD-002).
//
// Optional by design: anonymous, device-scoped events remain the default
// flow; this endpoint only mints the durable identity that lets "Your
// events" follow an organizer across devices. Email is the login key
// (lowercased), the password is scrypt-hashed with the same scheme as the
// per-event passcodes (hashPasscode), and the session is an HMAC-signed
// HttpOnly cookie (organizer-auth.ts).
//
// Config-gated: without AUTH_SECRET the deployment has no accounts at all —
// this endpoint 503s honestly instead of silently failing later.

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, rateLimit, readJson } from "@/lib/tournament/api";
import { hashPasscode } from "@/lib/tournament/auth";
import {
  accountsConfigured,
  normalizeAccountEmail,
  setSessionCookie,
  signSessionToken,
} from "@/lib/organizer-auth";

const registerSchema = z.object({
  email: z.string().trim().min(3).max(254).email("Provide a valid email address."),
  // Honest floor: 10 chars — long enough for passphrases, short enough that
  // browser password-manager suggestions (the guide's preferred path) pass.
  password: z.string().min(10, "Use at least 10 characters.").max(200),
  // Single optional name input (autocomplete="name") — never required.
  displayName: z.string().trim().min(1).max(60).optional(),
});

export async function POST(req: NextRequest) {
  if (!accountsConfigured()) {
    return fail("Organizer accounts are not configured on this deployment.", 503, undefined, "AUTH_DISABLED");
  }
  if (!rateLimit(clientKey(req, "auth:register"), 10)) {
    return fail("Too many requests — try again in a minute.", 429, undefined, "RATE_LIMITED");
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch {
    return fail("Invalid JSON body.", 400);
  }
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`), "VALIDATION");
  }

  const email = normalizeAccountEmail(parsed.data.email);
  try {
    const account = await db.organizerAccount.create({
      data: {
        email,
        passwordHash: hashPasscode(parsed.data.password),
        displayName: parsed.data.displayName || null,
      },
      select: { id: true, email: true, displayName: true },
    });
    // Sign-in on success — no separate login step after registering.
    const res = ok({ account }, 201);
    setSessionCookie(res, signSessionToken(account.id));
    return res;
  } catch (err) {
    // Unique constraint on email → the honest "already exists" conflict.
    if ((err as { code?: string }).code === "P2002") {
      return fail("An account with this email already exists — sign in instead.", 409, undefined, "EMAIL_TAKEN");
    }
    // Deploy hardening: a DB-layer failure (paused Supabase, schema drift)
    // surfaces as a classified 503 with a stable code instead of the
    // misleading generic "could not create the account" message.
    const failure = classifyDbError(err);
    console.error("[auth:register]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
