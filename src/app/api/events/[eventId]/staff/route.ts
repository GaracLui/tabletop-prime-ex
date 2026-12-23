// GET  /api/events/[eventId]/staff — list the event's staff accounts (organizer only).
// POST /api/events/[eventId]/staff — create a named staff account (organizer only).
//
// The real account layer (priority ③): judges sign in on their own devices
// with name + personal 6-digit code and can then work the judge-call queue
// (claim/resolve/notes) without the organizer passcode; ORGANIZER-role codes
// also unlock the event (multi-organizer). The plain code is returned ONCE
// at creation/reset — only the scrypt hash is stored.
//
// Note: codes never need global uniqueness — verification is always
// (member id + code), and the organizer fallback loops members. Random 4
// digits are simply a friendly, guess-resistant hand-out code.

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, PayloadTooLargeError, rateLimit, readJson } from "@/lib/tournament/api";
import { generateStaffCode, hashPasscode, requireOrganizer } from "@/lib/tournament/auth";

type RouteParams = { params: Promise<{ eventId: string }> };

// Staff codes are minted by the SINGLE shared generator in auth.ts
// (CSPRNG 6-digit, rejection-sampled) — create and reset must never drift
// apart in keyspace strength again.

const createSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(40),
  role: z.enum(["JUDGE", "ORGANIZER"]).default("JUDGE"),
  /** Score-runner grant — may submit/reset (pending) table scores. */
  canEnterScores: z.boolean().default(false),
});

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    const event = await db.event.findUnique({ where: { id: eventId }, select: { id: true, passcodeHash: true } });
    if (!event) return fail("Event not found.", 404);
    const denied = await requireOrganizer(req, event);
    if (denied) return denied;

    const staff = await db.staffMember.findMany({
      where: { eventId },
      orderBy: [{ active: "desc" }, { createdAt: "asc" }],
      select: { id: true, name: true, role: true, active: true, canEnterScores: true, createdAt: true },
    });
    return ok({
      staff: staff.map((s) => ({
        id: s.id,
        name: s.name,
        role: s.role,
        active: s.active,
        canEnterScores: s.canEnterScores,
        createdAt: s.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[staff:list]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  if (!rateLimit(clientKey(req, "staff:create"), 30, 60_000)) {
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
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
    }

    // R92: name uniqueness is case-INSENSITIVE (SQLite has no NOCASE columns,
    // so — exactly like the player roster route — the comparison happens in
    // JS). The old `where: { name }` was case-sensitive and let "alice" and
    // "Alice" coexist as indistinguishable rows in the public sign-in picker.
    const activeStaff = await db.staffMember.findMany({
      where: { eventId, active: true },
      select: { name: true },
    });
    const lowerName = parsed.data.name.toLowerCase();
    const nameTaken = activeStaff.some((s) => s.name.toLowerCase() === lowerName);
    if (nameTaken) {
      return fail(`A staff member named “${parsed.data.name}” already exists.`, 409, undefined, "STAFF_NAME_TAKEN");
    }

    const code = generateStaffCode();
    const member = await db.staffMember.create({
      data: {
        eventId,
        name: parsed.data.name,
        role: parsed.data.role,
        canEnterScores: parsed.data.canEnterScores,
        codeHash: hashPasscode(code),
      },
    });

    return ok(
      {
        id: member.id,
        name: member.name,
        role: member.role,
        active: member.active,
        canEnterScores: member.canEnterScores,
        createdAt: member.createdAt.toISOString(),
        // Shown exactly once — the UI makes the organizer hand it to the member.
        code,
      },
      201
    );
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[staff:create]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
