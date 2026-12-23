// GET /api/events/[eventId]/judge-calls — organizer queue (open + recently resolved).
// Each call carries its assignee (claim state) and note count for the thread badge.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { conditionalOk, fail } from "@/lib/tournament/api";

type RouteParams = { params: Promise<{ eventId: string }> };

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    const event = await db.event.findUnique({ where: { id: eventId }, select: { id: true } });
    if (!event) return fail("Event not found.", 404);

    const calls = await db.judgeCall.findMany({
      where: { eventId },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
      include: { notes: { select: { id: true } } },
    });

    const open = calls.filter((c) => c.status === "OPEN");
    const resolved = calls.filter((c) => c.status === "RESOLVED");

    // R82: conditional GET — the judge queue polls this every 10 s; an unchanged
    // queue is a body-less 304.
    return conditionalOk(req, {
      open: open.map(serializeCall),
      resolved: resolved.slice(0, 20).map(serializeCall),
      counts: { open: open.length, resolved: resolved.length },
    });
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[judge-calls:list]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

function serializeCall(c: {
  id: string;
  tableNumber: number;
  round: number;
  message: string | null;
  status: string;
  assignee: string | null;
  assigneeId?: string | null;
  notes: Array<{ id: string }>;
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
    noteCount: c.notes.length,
    createdAt: c.createdAt.toISOString(),
    resolvedAt: c.resolvedAt ? c.resolvedAt.toISOString() : null,
  };
}
