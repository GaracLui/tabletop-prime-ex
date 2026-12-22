// GET /api/events/by-code/[code]/stream — venue-side SSE change feed (PROD-003).
//
// The ARCH-002 feed was id-scoped, but the venue surfaces the audit names —
// the public screen (share-view), the player journey dialog — only ever hold
// the event CODE, and the venue payload deliberately ships no internal ids
// (fail-closed posture: the id would also unlock the by-id aggregate, which
// does NOT enforce the publish toggle). So the venue gets its own door into
// the same feed: resolve code → id here, then delegate to the shared
// sseChangeFeed — identical signature, heartbeat and lifetime semantics, no
// duplicated protocol code.
//
// - Unknown code → 404 (same message shape as the venue payload route).
// - Publish flips are part of the signature (published flag), so a standings
//   publish/hide reaches every open screen the moment it happens.
// - No auth: a bare "something changed" signal only; the venue payload this
//   triggers is already public-by-code and publish-gated server-side.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { fail } from "@/lib/tournament/api";
import { sseChangeFeed } from "@/lib/tournament/live-feed";

type RouteParams = { params: Promise<{ code: string }> };

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { code } = await params;
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,10}$/.test(normalized)) {
    return fail("That event code doesn't look right.", 404);
  }
  const event = await db.event.findUnique({
    where: { eventCode: normalized },
    select: { id: true },
  });
  if (!event) return fail("Event not found.", 404);
  return sseChangeFeed(event.id);
}
