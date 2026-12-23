// GET /api/events/by-code/[code]/resolve — lightweight code→event lookup for
// the landing "Join by code" box.
//
// Deliberately NOT the venue payload: the share route computes standings,
// BYE averages and round grids — pure waste when the caller only needs to
// know WHERE to go. This answers one indexed query with the minimal shape
// the landing box needs, then hands off to the workspace, whose existing
// authority model (organizer / staff / lock screen) takes over unchanged.
//
// Fail-closed by design (the audit's S-series pattern):
// - Unknown code → 404, never a fallback event.
// - Only boolean ownership flags leave the server — never the hash.
//
// R83 conditional GET: the response carries a content-derived strong ETag and
// If-None-Match is answered with a body-less 304. Per-request etag (R82's
// conditionalOk) rather than the R76 micro-cache — the payload varies per
// viewer through the `owned` flag, so a shared cache entry could lie to a
// different device. The lookup is one indexed query and the body is a few
// hundred bytes, so hashing per request costs nothing; repeat joins of the
// same code (back-navigation, retyping, recent-codes re-entry) stop at 304.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, conditionalOk, fail, rateLimit } from "@/lib/tournament/api";
import { resolveOwnerKeyHash } from "@/lib/tournament/auth";

type RouteParams = { params: Promise<{ code: string }> };

export async function GET(req: NextRequest, { params }: RouteParams) {
  if (!rateLimit(clientKey(req, "code-resolve"), 30, 60_000)) {
    return fail("Too many requests — slow down for a moment.", 429);
  }

  const { code } = await params;
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,10}$/.test(normalized)) {
    return fail("That event code doesn't look right.", 404);
  }

  try {
    const event = await db.event.findUnique({
      where: { eventCode: normalized },
      select: {
        id: true,
        name: true,
        gameName: true,
        status: true,
        // Same semantics as serializeEventSummary: playerCount = ALL roster
        // rows (dropped included); passcodeProtected is the !!hash boolean.
        _count: { select: { players: true } },
        passcodeHash: true,
        published: true,
        ownerKeyHash: true,
      },
    });
    if (!event) return fail("No event with that code. Double-check the characters.", 404);

    const viewerOwnerHash = resolveOwnerKeyHash(req);
    return conditionalOk(req, {
      id: event.id,
      name: event.name,
      gameName: event.gameName,
      status: event.status,
      playerCount: event._count.players,
      passcodeProtected: !!event.passcodeHash,
      published: event.published,
      owned: viewerOwnerHash !== null && event.ownerKeyHash === viewerOwnerHash,
    });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[code:resolve]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
