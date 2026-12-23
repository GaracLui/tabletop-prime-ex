// PATCH  /api/events/[eventId]/staff/[staffId] — rename, change role,
//        activate/deactivate, or reset the code (organizer only).
// DELETE /api/events/[eventId]/staff/[staffId] — remove the account (organizer only).
//
// Deactivation (active: false) is the gentle alternative to deletion: past
// attributions keep their verified meaning, and the member can be re-enabled
// for next season. Deleting is permanent but stamps already on calls/notes/
// scores survive (they carry the name string + id, not a live FK requirement).

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, PayloadTooLargeError, rateLimit, readJson } from "@/lib/tournament/api";
import { generateStaffCode, hashPasscode, requireOrganizer } from "@/lib/tournament/auth";

type RouteParams = { params: Promise<{ eventId: string; staffId: string }> };

const patchSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  role: z.enum(["JUDGE", "ORGANIZER"]).optional(),
  active: z.boolean().optional(),
  resetCode: z.boolean().optional(),
  /** Score-runner grant — may submit/reset (pending) table scores. */
  canEnterScores: z.boolean().optional(),
});

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { eventId, staffId } = await params;
  if (!rateLimit(clientKey(req, "staff:patch"), 30, 60_000)) {
    return fail("Too many requests — slow down a little.", 429);
  }
  try {
    const event = await db.event.findUnique({ where: { id: eventId }, select: { id: true, passcodeHash: true } });
    if (!event) return fail("Event not found.", 404);
    const denied = await requireOrganizer(req, event);
    if (denied) return denied;

    let body: unknown;
    try {
      body = await readJson(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
      return fail("Invalid JSON body.", 400);
    }
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
    }

    const member = await db.staffMember.findFirst({ where: { id: staffId, eventId } });
    if (!member) return fail("Staff member not found.", 404, undefined, "STAFF_NOT_FOUND");

    const { resetCode, ...fields } = parsed.data;
    const data: Record<string, unknown> = { ...fields };
    let plainCode: string | undefined;
    if (resetCode) {
      plainCode = generateStaffCode();
      data.codeHash = hashPasscode(plainCode);
    }
    if (fields.name && fields.name !== member.name) {
      const clash = await db.staffMember.findFirst({
        where: { eventId, name: fields.name, active: true, id: { not: staffId } },
        select: { id: true },
      });
      if (clash) {
        return fail(`A staff member named “${fields.name}” already exists.`, 409, undefined, "STAFF_NAME_TAKEN");
      }
    }

    const updated = await db.staffMember.update({ where: { id: staffId }, data });
    return ok({
      id: updated.id,
      name: updated.name,
      role: updated.role,
      active: updated.active,
      canEnterScores: updated.canEnterScores,
      createdAt: updated.createdAt.toISOString(),
      ...(plainCode && { code: plainCode }),
    });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[staff:patch]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { eventId, staffId } = await params;
  try {
    const event = await db.event.findUnique({ where: { id: eventId }, select: { id: true, passcodeHash: true } });
    if (!event) return fail("Event not found.", 404);
    const denied = await requireOrganizer(req, event);
    if (denied) return denied;

    const member = await db.staffMember.findFirst({ where: { id: staffId, eventId }, select: { id: true } });
    if (!member) return fail("Staff member not found.", 404, undefined, "STAFF_NOT_FOUND");

    await db.staffMember.delete({ where: { id: staffId } });
    return ok({ deleted: true });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[staff:delete]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
