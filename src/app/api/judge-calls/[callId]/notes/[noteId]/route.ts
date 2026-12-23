// DELETE /api/judge-calls/[callId]/notes/[noteId] — remove a mis-typed note.
//
// Notes are the call's audit trail, so deletion is possible (typos happen).
// The organizer can delete any note; a verified staff member can delete
// their OWN notes (matched by stamped account id) — nobody silently
// rewrites a colleague's audit trail.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { fail, ok } from "@/lib/tournament/api";
import { resolveStaffIdentity, requireOrganizer } from "@/lib/tournament/auth";

type RouteParams = { params: Promise<{ callId: string; noteId: string }> };

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { callId, noteId } = await params;
  try {
    const call = await db.judgeCall.findUnique({ where: { id: callId }, select: { eventId: true } });
    if (!call) return fail("Judge call not found — it may have been dismissed.", 404);

    const event = await db.event.findUnique({ where: { id: call.eventId }, select: { id: true, passcodeHash: true } });
    if (!event) return fail("Event not found.", 404);

    const note = await db.judgeCallNote.findUnique({ where: { id: noteId }, select: { callId: true, authorId: true } });
    if (!note || note.callId !== callId) {
      return fail("Note not found — it may have been deleted already.", 404, undefined, "NOTE_NOT_FOUND");
    }

    // Staff path: the note's own verified author may remove it.
    const identity = await resolveStaffIdentity(req, call.eventId);
    if (identity === "invalid" || identity === "rate-limited") {
      return fail("That staff code is not valid — sign in again.", 401, undefined, "STAFF_AUTH_INVALID");
    }
    if (identity && note.authorId && identity.id === note.authorId) {
      await db.judgeCallNote.delete({ where: { id: noteId } });
      return ok({ deleted: true });
    }

    // Organizer path (also covers anonymous/unverified deletion on unlocked events).
    const denied = await requireOrganizer(req, event);
    if (denied) return denied;

    await db.judgeCallNote.delete({ where: { id: noteId } });
    return ok({ deleted: true });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[judge-notes:delete]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
