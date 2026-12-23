// POST /api/events/[eventId]/scores — submit, confirm (lock), reopen, or reset a table's score
//
// State machine (mirrors tabletop-prime-ex, simplified for no-auth):
//   MISSING --submit--> PENDING_CONFIRM
//   PENDING_CONFIRM --submit--> PENDING_CONFIRM (data updated)
//   PENDING_CONFIRM --confirm--> LOCKED
//   LOCKED --submit (changed data)--> DISPUTED (incoming data stored for
//     review in disputedPlacementsJson; the CONFIRMED result in
//     placementsJson is never destroyed and keeps counting toward standings
//     until the desk approves the challenge — R92)
//   LOCKED --submit (same data)--> LOCKED (no-op)
//   LOCKED/DISPUTED --submit (original data again)--> LOCKED (dispute withdrawn)
//   DISPUTED --submit--> DISPUTED (proposal updated, original still counting)
//   DISPUTED --confirm--> LOCKED (dispute accepted: proposal replaces the result)
//   LOCKED --confirm--> LOCKED (no-op — no double usage bump)
//   LOCKED/DISPUTED --reopen--> PENDING_CONFIRM (proposal discarded, edit from
//     the confirmed result)
//   PENDING_CONFIRM --reset--> MISSING (withdraw a submitted score; needed to
//     unlock seat edits for the round again)

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, fail, ok, PayloadTooLargeError, rateLimit, readJson } from "@/lib/tournament/api";
import { requireOrganizerOrScorer, resolveOwnerKeyHash, scorerOrganizerOnly } from "@/lib/tournament/auth";
import { bumpOrganizerActivity, bumpUsage } from "@/lib/usage";
import { invalidateEventCache } from "@/lib/micro-cache";
import { rescorePlacements, scoreTable, validatePlacementInput } from "@/lib/tournament/scoring";
import { parseScoringRules, type Placement } from "@/lib/tournament/types";

type RouteParams = { params: Promise<{ eventId: string }> };

const schema = z.object({
  pairingId: z.string().min(1),
  action: z.enum(["submit", "confirm", "reopen", "reset"]),
  placements: z
    .array(
      z.object({
        playerId: z.string().min(1),
        // Ties allowed (shared victory) — competition ranking is enforced
        // by validatePlacementInput, not here.
        placement: z.coerce.number().int().min(0).max(16),
        // Finite-only is not enough: 1e308 survives Number.isFinite and two
        // such rows overflow the standings total to Infinity (JSON null).
        // 1e6 is far beyond any real game's game-points/bonus scale.
        gamePoints: z.coerce.number().min(0).max(1_000_000).default(0),
        bonus: z.coerce.number().min(0).max(1_000_000).default(0),
        // In-game secondary stat for standings tiebreakers (default 0).
        tiebreakPoints: z.coerce.number().min(0).max(10000).default(0),
      })
    )
    .optional(),
  note: z.string().trim().max(500).optional().nullable(),
});

/** Raw-data fingerprint: only what the score-taker actually entered. Derived
 *  fields (basePoints/total) are excluded on purpose — a tie-policy change
 *  re-scores stored rows, and resubmitting the SAME raw data must stay a
 *  no-op on a LOCKED table instead of manufacturing a dispute. */
const rawKey = (p: {
  playerId: string;
  placement: number;
  gamePoints: number;
  bonus: number;
  tiebreakPoints?: number;
}) => `${p.playerId}\u0000${p.placement}\u0000${p.gamePoints}\u0000${p.bonus}\u0000${p.tiebreakPoints ?? 0}`;

const sameRawData = (
  a: Array<{ playerId: string; placement: number; gamePoints: number; bonus: number; tiebreakPoints?: number }>,
  b: Array<{ playerId: string; placement: number; gamePoints: number; bonus: number; tiebreakPoints?: number }>
) => JSON.stringify(a.map(rawKey).sort()) === JSON.stringify(b.map(rawKey).sort());

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  if (!rateLimit(clientKey(req, "scores:post"), 120)) {
    return fail("Too many requests — slow down a little.", 429);
  }
  try {
    return await scoreBody(req, eventId);
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[scores:post]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

async function scoreBody(req: NextRequest, eventId: string) {
  const event = await db.event.findUnique({ where: { id: eventId } });
  if (!event) return fail("Event not found.", 404);
  // Authority: master passcode (full control) OR a staff identity with the
  // score-runner grant (submit/reset only — confirm/reopen stay organizer-
  // only so PENDING_CONFIRM keeps its meaning as the desk's review step).
  const gate = await requireOrganizerOrScorer(req, event);
  if (gate.denied) return gate.denied;
  const { identity, isStaffRunner } = gate;
  if (event.status === "FINISHED") return fail("This event has finished — scores are frozen.", 409, undefined, "SCORES_FROZEN");

  // Attribution: verified staff writes are stamped "who entered this".
  const attribution = identity ? { enteredBy: identity.name, enteredById: identity.id } : {};

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }
  const { action, pairingId, note } = parsed.data;

  // Score runners collect results from the floor; the review/lock decisions
  // (confirm, reopen) stay with the organizer — honest 403, not a surprise 401.
  if (isStaffRunner && (action === "confirm" || action === "reopen")) {
    return scorerOrganizerOnly();
  }

  const pairing = await db.pairing.findFirst({
    where: { id: pairingId, eventId },
    include: { score: true, round: true },
  });
  if (!pairing) return fail("Table not found in this event.", 404);

  // Fail-closed: no score actions on BYE tables (already auto-locked).
  if (pairing.tableNumber === 0) return fail("BYE seats are scored automatically.", 409, undefined, "BYE_AUTO_SCORED");

  const seatedIds: string[] = (() => {
    try {
      const arr = JSON.parse(pairing.playerIdsJson);
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  })();

  const existing = pairing.score;
  const existingPlacements = existing ? parsePlacements(existing.placementsJson) : [];
  const rules = parseScoringRules(event.scoringRulesJson);

  if (action === "submit") {
    if (!parsed.data.placements) {
      return fail("placements[] is required for submit.", 422);
    }
    // Fail-closed validation against the ACTUAL seated players (audit S3 fix).
    const errors = validatePlacementInput(parsed.data.placements, seatedIds);
    if (errors.length > 0) return fail(errors[0].message, 422, errors.map((e) => e.message), "SCORE_VALIDATION");

    // Tie-aware: base points honor the event's tied-placement policy and
    // tie groups are computed across the whole table at once.
    const placements: Placement[] = scoreTable(
      parsed.data.placements.map((p) => ({
        playerId: p.playerId,
        placement: p.placement,
        gamePoints: p.gamePoints,
        bonus: p.bonus ?? 0,
        tiebreakPoints: p.tiebreakPoints ?? 0,
      })),
      rules
    );

    if (existing?.state === "LOCKED" || existing?.state === "DISPUTED") {
      // The CONFIRMED result is sacred while a dispute is open: the incoming
      // payload is stored SEPARATELY (disputedPlacementsJson) so a mistyped
      // resubmission can never destroy the only copy of a locked result, and
      // the original keeps counting toward standings until the desk approves
      // the challenge (R92 — the old code overwrote placementsJson, which
      // silently pulled the table out of the standings mid-event).
      if (sameRawData(existingPlacements, parsed.data.placements)) {
        if (existing.state === "LOCKED") {
          return ok(serialize(existing, rules)); // no-op resubmission of identical data
        }
        // Resubmitting the CONFIRMED data while disputed = dispute withdrawn.
        const withdrawn = await db.tableScore.update({
          where: { id: existing.id },
          data: { state: "LOCKED", disputedPlacementsJson: null, note: note ?? existing.note, ...attribution },
        });
        await invalidateEventCache(event.eventCode);
        return ok(serialize(withdrawn, rules));
      }
      const proposedJson = JSON.stringify(placements);
      if (
        existing.state === "DISPUTED" &&
        existing.disputedPlacementsJson &&
        sameRawData(parsePlacements(existing.disputedPlacementsJson), parsed.data.placements)
      ) {
        return ok(serialize(existing, rules)); // identical challenge already under review
      }
      const updated = await db.tableScore.update({
        where: { id: existing.id },
        data: {
          state: "DISPUTED",
          disputedPlacementsJson: proposedJson,
          note: note ?? existing.note,
          ...attribution,
        },
      });
      await invalidateEventCache(event.eventCode);
      return ok(serialize(updated, rules));
    }

    if (existing) {
      const updated = await db.tableScore.update({
        where: { id: existing.id },
        data: {
          state: "PENDING_CONFIRM",
          placementsJson: JSON.stringify(placements),
          note: note ?? existing.note,
          ...attribution,
        },
      });
      await invalidateEventCache(event.eventCode);
      return ok(serialize(updated, rules));
    }

    const created = await db.tableScore.create({
      data: {
        pairingId: pairing.id,
        eventId,
        tableNumber: pairing.tableNumber,
        round: pairing.round.number,
        state: "PENDING_CONFIRM",
        placementsJson: JSON.stringify(placements),
        note: note ?? null,
        ...attribution,
      },
    });
    return ok(serialize(created, rules), 201);
  }

  if (action === "confirm") {
    if (!existing || existing.state === "MISSING" || !existing.placementsJson) {
      return fail("Nothing to confirm yet — submit the table's results first.", 409, undefined, "NOTHING_TO_CONFIRM");
    }
    if (existing.state === "LOCKED") {
      return ok(serialize(existing, rules)); // already locked — no-op, no double usage bump
    }
    // Disputed: confirming ACCEPTS the challenge — the reviewed proposal
    // replaces the confirmed result. A legacy DISPUTED row (pre-R92 format,
    // no separate proposal) just locks what it holds.
    const applyProposal =
      existing.state === "DISPUTED" && existing.disputedPlacementsJson ? { placementsJson: existing.disputedPlacementsJson, disputedPlacementsJson: null } : {};
    const updated = await db.tableScore.update({
      where: { id: existing.id },
      data: { state: "LOCKED", note: note ?? existing.note, ...applyProposal },
    });
    await invalidateEventCache(event.eventCode);
    // R87: usage counter — fail-open, only after the LOCK transition landed.
    await bumpUsage("table_locked");
    await bumpOrganizerActivity(resolveOwnerKeyHash(req));
    return ok(serialize(updated, rules));
  }

  // action === "reopen" | "reset"
  if (!existing || existing.state === "MISSING") {
    return fail(
      action === "reset" ? "This table has no submitted score to reset." : "This table has no score to reopen.",
      409,
      undefined,
      "NOTHING_TO_REOPEN"
    );
  }

  if (action === "reset") {
    // Honest guardrail: reset is for withdrawing a submitted (pending) score.
    // Confirmed/disputed tables must go through reopen first — an audit trail
    // of a locked table never just vanishes.
    if (existing.state !== "PENDING_CONFIRM") {
      return fail(
        existing.state === "LOCKED"
          ? "This table is confirmed — reopen it before resetting."
          : "This table has a disputed score — resolve it before resetting.",
        409,
        undefined,
        existing.state === "LOCKED" ? "RESET_NEEDS_REOPEN" : "RESET_NEEDS_RESOLVE"
      );
    }
    await db.tableScore.delete({ where: { id: existing.id } });
    await invalidateEventCache(event.eventCode);
    return ok({
      id: existing.id,
      pairingId: existing.pairingId,
      tableNumber: existing.tableNumber,
      round: existing.round,
      state: "MISSING",
      placements: [],
      note: null,
      updatedAt: new Date().toISOString(),
    });
  }

  const updated = await db.tableScore.update({
    where: { id: existing.id },
    // Reopening a dispute discards the proposal — the desk edits from the
    // confirmed result, which is still intact in placementsJson.
    data: { state: "PENDING_CONFIRM", disputedPlacementsJson: null },
  });
  await invalidateEventCache(event.eventCode);
  return ok(serialize(updated, rules));
}

function serialize(
  s: NonNullable<Awaited<ReturnType<typeof db.tableScore.findFirst>>>,
  rules: ReturnType<typeof parseScoringRules>
): unknown {
  return {
    id: s.id,
    pairingId: s.pairingId,
    tableNumber: s.tableNumber,
    round: s.round,
    state: s.state,
    // Re-derive totals under the CURRENT rules so score cards always agree
    // with the standings after a mid-event tie-policy change.
    placements: rescorePlacements(parsePlacements(s.placementsJson), rules),
    // R92 dispute review: the original confirmed result is what `placements`
    // shows (it keeps counting); the challenged proposal rides alongside so
    // the desk can compare both before confirming.
    disputed: !!s.disputedPlacementsJson,
    disputedPlacements: s.disputedPlacementsJson
      ? rescorePlacements(parsePlacements(s.disputedPlacementsJson), rules)
      : null,
    note: s.note,
    enteredBy: s.enteredBy ?? null,
    updatedAt: s.updatedAt.toISOString(),
  };
}

function parsePlacements(json: string | null): Placement[] {
  if (!json) return [];
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}
