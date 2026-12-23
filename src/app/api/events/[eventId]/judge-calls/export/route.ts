// GET /api/events/[eventId]/judge-calls/export — CSV download of the
// judge-call history (open + resolved) with its notes threads. The post-event
// audit: which tables called, who handled it, how long it took, what was
// decided — plus a per-staff load summary (round 39): who took how many
// calls, and a wait-time histogram (round 42): how long tables actually
// waited for a judge, bucketed, with average/median/longest. Open calls are
// deliberately EXCLUDED from the histogram (their wait is still moving);
// they get their own honest line instead. Organizer-gated like the results
// export (?passcode= fallback for plain downloads), with the same
// formula-injection protection. R60: ?lang=es|en localizes the output
// (the client helper passes the app's language) + UTF-8 BOM for Excel.

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { csvRow } from "@/lib/tournament/csv";
import { clientKey, fail, rateBudgetExhausted, rateLimit } from "@/lib/tournament/api";
import { resolveOwnerKeyHash, verifyPasscode } from "@/lib/tournament/auth";
import { messages, type Lang } from "@/lib/i18n/messages";
import { bumpOrganizerActivity, bumpUsage } from "@/lib/usage";

type RouteParams = { params: Promise<{ eventId: string }> };

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    return await judgeCallsCsvBody(req, eventId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[export:judge-calls]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function judgeCallsCsvBody(req: NextRequest, eventId: string) {

  // Output language (?lang=es|en, default en) — mirrors the results export.
  const lang: Lang = new URL(req.url).searchParams.get("lang") === "es" ? "es" : "en";
  const m = messages[lang].csv;
  const callStatusLabel = (s: string) => (s === "OPEN" ? m.callOPEN : s === "RESOLVED" ? m.callRESOLVED : s);

  const event = await db.event.findUnique({
    where: { id: eventId },
    select: { id: true, name: true, eventCode: true, passcodeHash: true },
  });
  if (!event) return fail("Event not found.", 404);

  // Protected events keep this CSV behind the passcode too (same contract as
  // the results export): header first, ?passcode= query as download fallback.
  // R48 security sweep: this was the ONLY passcode surface without a
  // brute-force budget (every other endpoint allowed 10 fails/min) — a
  // scripted ?passcode= guesser could run unthrottled. Same contract now:
  // peek-first early 429, failures-only increment, successes never throttled.
  if (event.passcodeHash) {
    const headerPass = req.headers.get("x-organizer-passcode");
    const queryPass = new URL(req.url).searchParams.get("passcode");
    const provided = headerPass ?? (queryPass ? queryPass : null);
    const failKey = clientKey(req, `export-auth-fail:${event.id}`);
    if (!provided) return fail("This event is passcode protected.", 401, undefined, "ORGANIZER_AUTH_REQUIRED");
    if (rateBudgetExhausted(failKey, 10)) {
      return fail("Too many attempts — wait a minute and try again.", 429, undefined, "ORGANIZER_RATE_LIMITED");
    }
    if (!verifyPasscode(provided, event.passcodeHash)) {
      if (!rateLimit(failKey, 10, 60_000)) {
        return fail("Too many attempts — wait a minute and try again.", 429, undefined, "ORGANIZER_RATE_LIMITED");
      }
      return fail("That passcode is not correct.", 401, undefined, "ORGANIZER_AUTH_INVALID");
    }
  }

  const calls = await db.judgeCall.findMany({
    where: { eventId },
    orderBy: { createdAt: "desc" },
    include: { notes: { orderBy: { createdAt: "asc" } } },
  });

  const lines: string[] = [];
  lines.push(csvRow([
    m.jCalledAt,
    m.jTable,
    m.jRound,
    m.jStatus,
    m.jWaited,
    m.jResolution,
    m.jAssignee,
    m.jVerified,
    m.jNotes,
    m.jTableMessage,
    m.jNotesThread,
  ]));

  const now = Date.now();
  for (const c of calls) {
    const created = c.createdAt.getTime();
    const resolved = c.resolvedAt ? c.resolvedAt.getTime() : null;
    // Open calls report their LIVE wait; resolved calls report the wait that
    // mattered (call → resolution) and the full resolution span.
    const waitS = Math.max(0, Math.round(((resolved ?? now) - created) / 1000));
    const resolutionS = resolved !== null ? Math.max(0, Math.round((resolved - created) / 1000)) : "";
    const thread = c.notes
      .map((n) => `${n.author}: ${n.text} (${n.createdAt.toISOString()})`)
      .join(" | ");

    lines.push(csvRow([
      c.createdAt.toISOString(),
      c.tableNumber,
      c.round,
      callStatusLabel(c.status),
      waitS,
      resolutionS,
      c.assignee ?? "",
      c.assigneeId ? m.yes : "",
      c.notes.length,
      c.message ?? "",
      thread,
    ]));
  }

  // Per-staff load summary (round 39) — the same arithmetic as the queue's
  // on-screen load chips: open/resolved per assignee, busiest first, with the
  // unassigned bucket last so nothing hides. Verified claims count calls whose
  // assignee was a signed-in staff member (typed names are not verifiable
  // without staff accounts, so this is 0 for most events — honest zero).
  const load = new Map<string, { open: number; resolved: number; verified: number }>();
  const bump = (name: string, key: "open" | "resolved", verified: boolean) => {
    const row = load.get(name) ?? { open: 0, resolved: 0, verified: 0 };
    row[key] += 1;
    if (verified) row.verified += 1;
    load.set(name, row);
  };
  let unassignedOpen = 0;
  let unassignedResolved = 0;
  for (const c of calls) {
    const key = c.status === "OPEN" ? "open" : "resolved";
    if (c.assignee) bump(c.assignee, key, c.assigneeId !== null);
    else if (key === "open") unassignedOpen += 1;
    else unassignedResolved += 1;
  }
  const loadRows = [...load.entries()].sort(
    (a, b) => b[1].open - a[1].open || b[1].resolved - a[1].resolved || a[0].localeCompare(b[0])
  );

  if (calls.length > 0) {
    lines.push("");
    lines.push(csvRow([m.jAssignee, m.jOpenCalls, m.jResolvedCalls, m.jVerifiedClaims]));
    for (const [name, row] of loadRows) {
      lines.push(csvRow([name, row.open, row.resolved, row.verified]));
    }
    if (unassignedOpen > 0 || unassignedResolved > 0) {
      lines.push(csvRow([m.jUnassigned, unassignedOpen, unassignedResolved, 0]));
    }
  }

  // Wait-time histogram (round 42) — service responsiveness at a glance.
  // Resolved calls only: a call's honest wait is call → resolution; open
  // calls are still counting up, so they are reported separately below.
  const resolvedWaits = calls
    .filter((c) => c.resolvedAt !== null)
    .map((c) => Math.max(0, Math.round((c.resolvedAt!.getTime() - c.createdAt.getTime()) / 1000)))
    .sort((a, b) => a - b);

  if (resolvedWaits.length > 0) {
    const buckets: Array<{ label: string; min: number; max: number }> = [
      { label: "0-60 s", min: 0, max: 60 },
      { label: "1-2 min", min: 61, max: 120 },
      { label: "2-5 min", min: 121, max: 300 },
      { label: "5-15 min", min: 301, max: 900 },
      { label: "15-30 min", min: 901, max: 1800 },
      { label: "30+ min", min: 1801, max: Number.POSITIVE_INFINITY },
    ];
    const sum = resolvedWaits.reduce((acc, w) => acc + w, 0);
    const mid = Math.floor(resolvedWaits.length / 2);
    const median =
      resolvedWaits.length % 2 === 1
        ? resolvedWaits[mid]
        : Math.round((resolvedWaits[mid - 1] + resolvedWaits[mid]) / 2);

    lines.push("");
    lines.push(csvRow([m.jHistogramTitle]));
    lines.push(csvRow([m.jBucket, m.jResolvedCalls]));
    for (const b of buckets) {
      const n = resolvedWaits.filter((w) => w >= b.min && w <= b.max).length;
      lines.push(csvRow([b.label, n]));
    }
    lines.push(csvRow([m.jAvgWait, Math.round(sum / resolvedWaits.length)]));
    lines.push(csvRow([m.jMedianWait, median]));
    lines.push(csvRow([m.jLongestWait, resolvedWaits[resolvedWaits.length - 1]]));

    const openNow = calls.filter((c) => c.status === "OPEN");
    if (openNow.length > 0) {
      const longestOpen = Math.max(
        ...openNow.map((c) => Math.max(0, Math.round((now - c.createdAt.getTime()) / 1000)))
      );
      lines.push(csvRow([m.jOpenLive, openNow.length]));
      lines.push(csvRow([m.jLongestOpen, longestOpen]));
    }
  }

  const csv = "\uFEFF" + lines.join("\r\n");
  const safeName = event.name.replace(/[^a-z0-9\-_ ]/gi, "").trim().replace(/\s+/g, "-").toLowerCase() || "event";

  // R87: usage counter — fail-open, counted on a successful download only.
  await bumpUsage("csv_download", { lang });
  await bumpOrganizerActivity(resolveOwnerKeyHash(req));

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${event.eventCode}-${safeName}-judge-calls.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
