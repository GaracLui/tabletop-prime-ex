// GET  /api/judge-calls/[callId]/notes — staff notes thread (oldest first).
// POST /api/judge-calls/[callId]/notes — append a note { author, text }.
//
// Notes are the audit trail of a call: what rule was applied, what was
// decided, any score adjustment. Readable and writable by the organizer OR
// any verified staff member (judges work calls from their own phones);
// notes posted by a signed-in member are stamped with the verified name +
// account id (authoritative authorship shown with a badge).

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, PayloadTooLargeError, rateLimit, readJson } from "@/lib/tournament/api";
import { requireOrganizerOrStaff } from "@/lib/tournament/auth";

type RouteParams = { params: Promise<{ callId: string }> };

const postSchema = z.object({
  author: z.string().trim().min(1).max(40),
  text: z.string().trim().min(1).max(500),
});

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { callId } = await params;
  try {
    const call = await db.judgeCall.findUnique({ where: { id: callId }, select: { eventId: true } });
    if (!call) return fail("Judge call not found — it may have been dismissed.", 404);

    const event = await db.event.findUnique({ where: { id: call.eventId }, select: { id: true, passcodeHash: true } });
    if (!event) return fail("Event not found.", 404);
    const gate = await requireOrganizerOrStaff(req, event);
    if (gate.denied) return gate.denied;

    const notes = await db.judgeCallNote.findMany({
      where: { callId },
      orderBy: { createdAt: "asc" },
      take: 100,
    });

    return ok({ notes: notes.map(serializeNote) });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[judge-notes:list]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  if (!rateLimit(clientKey(req, "judge-note"), 30, 60_000)) {
    return fail("Too many notes in a row — slow down a little.", 429, undefined, "NOTE_RATE_LIMITED");
  }

  const { callId } = await params;

  try {
    const call = await db.judgeCall.findUnique({ where: { id: callId }, select: { eventId: true } });
    if (!call) return fail("Judge call not found — it may have been dismissed.", 404);

    const event = await db.event.findUnique({ where: { id: call.eventId }, select: { id: true, passcodeHash: true } });
    if (!event) return fail("Event not found.", 404);
    const gate = await requireOrganizerOrStaff(req, event);
    if (gate.denied) return gate.denied;
    const staff = gate.identity;

    let body: unknown;
    try {
      body = await readJson(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
      return fail("Invalid JSON body.", 400);
    }
    const parsed = postSchema.safeParse(body);
    if (!parsed.success) {
      return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
    }

    // Verified staff authorship beats the typed name — authoritative audit trail.
    const author = staff ? staff.name : parsed.data.author;
    const note = await db.judgeCallNote.create({
      data: {
        callId,
        author,
        authorId: staff ? staff.id : null,
        text: parsed.data.text,
      },
    });

    return ok(serializeNote(note), 201);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[judge-notes:add]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

function serializeNote(n: { id: string; author: string; authorId?: string | null; text: string; createdAt: Date }) {
  return {
    id: n.id,
    author: n.author,
    // Verified author: posted by a signed-in staff member (badge in the thread).
    authorVerified: !!n.authorId,
    text: n.text,
    createdAt: n.createdAt.toISOString(),
  };
}
