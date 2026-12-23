// GET /api/auth/me — the current organizer account, or null (PROD-002).
//
// The client's single source of truth for "who is signed in". Returns
// { account: null } — never an error — for anonymous visitors, expired
// tokens and unconfigured deployments alike, so the UI can render one
// honest state without special-casing configuration errors.

import { NextRequest } from "next/server";
import { classifyDbError } from "@/lib/db-errors";
import { fail, ok } from "@/lib/tournament/api";
import { accountsConfigured, resolveSessionAccount } from "@/lib/organizer-auth";

export async function GET(req: NextRequest) {
  try {
    // { account: null } stays the answer for every AUTH state (anonymous,
    // expired, unconfigured) — but a DB-layer failure is NOT an auth state:
    // swallowing it here would sign every signed-in organizer out visually
    // during an outage. Classified, like the rest of the account layer.
    const account = accountsConfigured() ? await resolveSessionAccount(req) : null;
    return ok({ account });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[auth:me]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
