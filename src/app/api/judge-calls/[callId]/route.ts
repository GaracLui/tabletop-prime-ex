// PATCH  /api/judge-calls/[callId] — { action: "resolve" | "reopen" | "assign" | "release" }
// DELETE /api/judge-calls/[callId] — dismiss (permanently remove) a call.
//
// "assign"/"release" are the claim carve-out: staff put their name on a call
// so two judges don't walk to the same table. Claims are AUTHORITATIVE when
// made by a signed-in staff member (x-staff-id/x-staff-code verified — the
// server stamps the account id + verified name); a typed name without a
// staff account still works for unlocked events, flagged unverified.
// Authority: organizer passcode OR any verified staff member (judge role
// included) — that is the point of staff accounts: judges work calls from
// their own phones. Dismiss (DELETE) stays organizer-only.

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, PayloadTooLargeError, rateLimit, readJson } from "@/lib/tournament/api";
import { requireOrganizer, requireOrganizerOrStaff } from "@/lib/tournament/auth";
import { invalidateEventCache } from "@/lib/micro-cache";

type RouteParams = { params: Promise<{ callId: string }> };

const patchSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("resolve") }),
  z.object({ action: z.literal("reopen") }),
  // assignee optional: a verified staff identity provides the name server-side.
  z.object({ action: z.literal("assign"), assignee: z.string().trim().min(1).max(40).optional() }),
  z.object({ action: z.literal("release") }),
]);

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { callId } = await params;
  try {
    return await judgeActionBody(req, callId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[judge-call:action]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function judgeActionBody(req: NextRequest, callId: string) {
  // R92: every sibling mutation route throttles per-IP; queue actions were
  // the gap — on an unlocked event these are anonymous DB writes.
  if (!rateLimit(clientKey(req, "judge:action"), 90)) {
    return fail("Too many requests — slow down a little.", 429);
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, [
      "action: must be resolve, reopen, assign (with optional assignee: 1–40 chars) or release",
    ]);
  }

  const call = await db.judgeCall.findUnique({ where: { id: callId } });
  if (!call) return fail("Judge call not found — it may have been dismissed.", 404);

  // Queue actions: organizer passcode OR any verified staff member.
  const event = await db.event.findUnique({ where: { id: call.eventId }, select: { id: true, eventCode: true, passcodeHash: true } });
  if (!event) return fail("Event not found.", 404);
  const gate = await requireOrganizerOrStaff(req, event);
  if (gate.denied) return gate.denied;
  const staff = gate.identity;

  if (parsed.data.action === "resolve") {
    if (call.status === "RESOLVED") {
      return fail("This call is already resolved.", 409, undefined, "CALL_ALREADY_RESOLVED");
    }
    const updated = await db.judgeCall.update({
      where: { id: callId },
      data: { status: "RESOLVED", resolvedAt: new Date() },
      include: { notes: { select: { id: true } } },
    });
    // The venue payload ships the open-call count — keep the micro-cache honest.
    invalidateEventCache(event.eventCode);
    return ok(serialize(updated));
  }

  if (parsed.data.action === "reopen") {
    if (call.status === "OPEN") {
      return fail("This call is already open.", 409, undefined, "CALL_ALREADY_OPEN");
    }
    const updated = await db.judgeCall.update({
      where: { id: callId },
      data: { status: "OPEN", resolvedAt: null },
      include: { notes: { select: { id: true } } },
    });
    invalidateEventCache(event.eventCode);
    return ok(serialize(updated));
  }

  if (parsed.data.action === "assign") {
    if (call.status !== "OPEN") {
      return fail("Only open calls can be claimed.", 409, undefined, "CALL_NOT_OPEN");
    }
    // Verified staff claim beats any typed name — the server stamps the
    // signed-in member (authoritative attribution, shown with a badge).
    const claimName = staff ? staff.name : parsed.data.assignee;
    if (!claimName) {
      return fail("Provide an assignee name or sign in with a staff code.", 422);
    }
    const updated = await db.judgeCall.update({
      where: { id: callId },
      data: { assignee: claimName, assigneeId: staff ? staff.id : null },
      include: { notes: { select: { id: true } } },
    });
    return ok(serialize(updated));
  }

  // release
  if (call.status !== "OPEN") {
    return fail("Only open calls can be released.", 409, undefined, "CALL_NOT_OPEN");
  }
  const updated = await db.judgeCall.update({
    where: { id: callId },
    data: { assignee: null, assigneeId: null },
    include: { notes: { select: { id: true } } },
  });
  return ok(serialize(updated));
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { callId } = await params;
  if (!rateLimit(clientKey(req, "judge:action"), 90)) {
    return fail("Too many requests — slow down a little.", 429);
  }
  try {
    const call = await db.judgeCall.findUnique({ where: { id: callId }, select: { eventId: true } });
    if (!call) return fail("Judge call not found — it may have been dismissed already.", 404);

    const event = await db.event.findUnique({ where: { id: call.eventId }, select: { id: true, eventCode: true, passcodeHash: true } });
    if (!event) return fail("Event not found.", 404);
    const denied = await requireOrganizer(req, event);
    if (denied) return denied;

    try {
      await db.judgeCall.delete({ where: { id: callId } });
      invalidateEventCache(event.eventCode);
      return ok({ deleted: true });
    } catch (err) {
      // Same honesty rule as the event DELETE: P2025 (raced a concurrent
      // dismiss) keeps the 404; a DB-layer failure is classified, not lied about.
      if ((err as { code?: string }).code === "P2025") {
        return fail("Judge call not found — it may have been dismissed already.", 404);
      }
      throw err;
    }
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[judge-call:dismiss]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

function serialize(c: {
  id: string;
  tableNumber: number;
  round: number;
  message: string | null;
  status: string;
  assignee: string | null;
  assigneeId?: string | null;
  notes?: Array<{ id: string }>;
  createdAt: Date;
  resolvedAt: Date | null;
}) {
  return {
    id: c.id,
    tableNumber: c.tableNumber,
    round: c.round,
    message: c.message,
    status: c.status,
    assignee: c.assignee,
    // Verified claim: made by a signed-in staff member (badge in the queue).
    assigneeVerified: !!c.assigneeId,
    noteCount: c.notes?.length ?? 0,
    createdAt: c.createdAt.toISOString(),
    resolvedAt: c.resolvedAt ? c.resolvedAt.toISOString() : null,
  };
}
