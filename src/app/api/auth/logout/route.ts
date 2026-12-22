// POST /api/auth/logout — clear the organizer session cookie (PROD-002).
//
// Idempotent by design: signing out with no session still clears the cookie
// and answers ok, so a stale UI state can always recover honestly.

import { NextRequest } from "next/server";
import { ok } from "@/lib/tournament/api";
import { clearSessionCookie } from "@/lib/organizer-auth";

export async function POST(_req: NextRequest) {
  const res = ok({ signedIn: false });
  clearSessionCookie(res);
  return res;
}
