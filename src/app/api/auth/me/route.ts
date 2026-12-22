// GET /api/auth/me — the current organizer account, or null (PROD-002).
//
// The client's single source of truth for "who is signed in". Returns
// { account: null } — never an error — for anonymous visitors, expired
// tokens and unconfigured deployments alike, so the UI can render one
// honest state without special-casing configuration errors.

import { NextRequest } from "next/server";
import { ok } from "@/lib/tournament/api";
import { accountsConfigured, resolveSessionAccount } from "@/lib/organizer-auth";

export async function GET(req: NextRequest) {
  const account = accountsConfigured() ? await resolveSessionAccount(req) : null;
  return ok({ account });
}
