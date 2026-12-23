// POST /api/events/by-code/[code]/judge-calls — public "call a judge" endpoint.
//
// Fail-closed guards:
// - 404 unknown code · 429 rate limited · 422 table not seated this round
// - 409 duplicate open call for the same table
// - Only while the event is ACTIVE (venue queues open when play is running).

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { PayloadTooLargeError, fail, ok, rateLimit, clientKey, readJson } from "@/lib/tournament/api";
import { invalidateEventCache } from "@/lib/micro-cache";
import { bumpUsage } from "@/lib/usage";

type RouteParams = { params: Promise<{ code: string }> };

const bodySchema = z.object({
  tableNumber: z.coerce.number().int().min(1).max(99),
  message: z.string().trim().max(200).optional().nullable(),
});

export async function POST(req: NextRequest, { params }: RouteParams) {
  if (!rateLimit(clientKey(req, "judge-call"), 12, 60_000)) {
    return fail("Too many judge calls from this device — a judge is on the way.", 429, undefined, "CALL_RATE_LIMITED");
  }

  const { code } = await params;
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,10}$/.test(normalized)) return fail("No event with that code.", 404, undefined, "CODE_NOT_FOUND");

  try {
    return await openJudgeCallBody(req, normalized);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[judge-call:open]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function openJudgeCallBody(req: NextRequest, normalized: string) {
  const event = await db.event.findUnique({
    where: { eventCode: normalized },
    select: { id: true, status: true, currentRound: true },
  });
  if (!event) return fail("No event with that code.", 404, undefined, "CODE_NOT_FOUND");
  if (event.status !== "ACTIVE") {
    return fail("Judge calls are open only while the event is running.", 409, undefined, "CALLS_CLOSED");
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }
  const { tableNumber } = parsed.data;

  // The table must be seated in the CURRENT round — no stale/ghost calls.
  const currentRound = await db.round.findUnique({
    where: { eventId_number: { eventId: event.id, number: event.currentRound } },
    include: { pairings: { select: { tableNumber: true } } },
  });
  if (!currentRound || !currentRound.pairings.some((p) => p.tableNumber === tableNumber)) {
    return fail(`Table ${tableNumber} is not seated in the current round.`, 422, undefined, "TABLE_NOT_SEATED");
  }

  // One open call per table — the queue stays honest, not spammy.
  const existing = await db.judgeCall.findFirst({
    where: { eventId: event.id, tableNumber, status: "OPEN" },
  });
  if (existing) {
    return fail(`Table ${tableNumber} already has an open call — a judge is on the way.`, 409, undefined, "CALL_ALREADY_OPEN");
  }

  const call = await db.judgeCall.create({
    data: {
      eventId: event.id,
      tableNumber,
      round: event.currentRound,
      message: parsed.data.message?.trim() ? parsed.data.message.trim() : null,
    },
  });
  // R76: the venue screen's open-call count must move on the next poll.
  invalidateEventCache(normalized);

  // R87: usage counter — fail-open, venue-side activity (no organizer identity).
  await bumpUsage("judge_call_opened");

  return ok(
    {
      id: call.id,
      tableNumber: call.tableNumber,
      round: call.round,
      message: call.message,
      status: call.status,
      createdAt: call.createdAt.toISOString(),
    },
    201
  );
}
