// POST /api/events/[eventId]/groups/assign — auto-distribute players into pools.
//
// R72 groups/pools UX: tagging 39 players into "A" (20) / "B" (19) one by one
// is the worst part of running a pooled night. This endpoint does it in one
// honest, reviewable shot:
//   · snake mode — roster order snaked across pools (A,B,B,A…): keeps the
//     pasted/imported order fair (strongest seed can't land next to itself)
//     and balances counts automatically (20/19 falls out of 39).
//   · random mode — Fisher-Yates shuffle first, then the same snake: balanced
//     counts with no order memory.
// scope "ungrouped" fills only the open pool (mid-event additions join the
// split without disturbing tagged players); scope "all" re-tags everyone
// (re-balancing a lopsided split). Explicit labels ride in `labels` — so
// "Roja/Azul" works as well as "A/B".

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, PayloadTooLargeError, rateLimit, readJson } from "@/lib/tournament/api";
import { requireOrganizer } from "@/lib/tournament/auth";
import { serializePlayer } from "@/lib/tournament/serialize";

type RouteParams = { params: Promise<{ eventId: string }> };

/** Default labels: A…L (the UI offers 2–12 pools). */
function defaultLabels(n: number): string[] {
  return Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i));
}

/** Fisher-Yates, non-cryptographic by design: this is a draft helper, not a
 *  secret. Deterministic-per-fetch is fine — the organizer sees the result
 *  before pairings are generated and can re-roll. */
function shuffled<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Snake walk: index → pool slot (A,B,C,C,B,A…). Balanced counts for any N,
 *  and consecutive roster entries never share a pool when 2 < pools < N. */
function poolIndexFor(i: number, pools: number): number {
  const row = Math.floor(i / pools);
  const col = i % pools;
  return row % 2 === 0 ? col : pools - 1 - col;
}

const assignSchema = z.object({
  pools: z.coerce.number().int().min(1).max(12),
  mode: z.enum(["snake", "random"]).default("snake"),
  scope: z.enum(["ungrouped", "all"]).default("ungrouped"),
  labels: z
    .array(z.string().trim().min(1).max(40))
    .min(1)
    .max(12)
    .optional(),
});

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  if (!rateLimit(clientKey(req, "groups:assign"), 60)) {
    return fail("Too many requests — try again in a minute.", 429);
  }
  try {
    return await assignGroupsBody(req, eventId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[groups:assign]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function assignGroupsBody(req: NextRequest, eventId: string) {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { id: true, status: true, passcodeHash: true } });
  if (!event) return fail("Event not found.", 404);
  const denied = await requireOrganizer(req, event);
  if (denied) return denied;
  // Same roster-closed rule as players POST: a finished event's groups are
  // part of its record — re-splitting it would rewrite every podium.
  if (event.status === "FINISHED") return fail("This event has finished — the roster is closed.", 409, undefined, "ROSTER_CLOSED");

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }

  const parsed = assignSchema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }
  const { pools, mode, scope } = parsed.data;

  // Explicit labels must match the pool count exactly — a silent mismatch
  // would either invent labels or drop a pool the organizer asked for.
  const labels = parsed.data.labels ? [...new Set(parsed.data.labels)] : defaultLabels(pools);
  if (labels.length !== pools) {
    return fail(`Need exactly ${pools} label(s) for ${pools} pool(s).`, 422, undefined, "LABEL_COUNT_MISMATCH");
  }

  const players = await db.player.findMany({
    where: { eventId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, group: true, dropped: true },
  });
  // Dropped players never participate in a split — they left, and tagging
  // them would pollute the pool counts every screen shows. Scope "ungrouped"
  // fills the open pool only; "all" re-tags everyone still active.
  const targets = players.filter((p) => !p.dropped && (scope === "all" || p.group === null));
  if (targets.length === 0) {
    return fail(
      scope === "all" ? "The roster is empty." : "Every player already has a group — switch the scope to re-balance everyone.",
      409,
      undefined,
      "NO_PLAYERS_IN_SCOPE"
    );
  }
  if (pools > targets.length) {
    return fail(
      `${pools} pools is more than the ${targets.length} player(s) in scope.`,
      409,
      undefined,
      "POOLS_EXCEED_PLAYERS"
    );
  }

  const ordered = mode === "random" ? shuffled(targets) : targets;
  // One transaction: a half-tagged roster (some players moved, others not)
  // would misrepresent the split in every screen that reads it.
  await db.$transaction(
    ordered.map((p, i) =>
      db.player.update({ where: { id: p.id }, data: { group: labels[poolIndexFor(i, pools)] } })
    )
  );

  const updated = await db.player.findMany({ where: { eventId }, orderBy: { name: "asc" } });
  const counts = labels.map((label) => ({
    label,
    count: updated.filter((p) => p.group === label).length,
  }));

  return ok({ updated: targets.length, pools: counts, players: updated.map(serializePlayer) });
}
