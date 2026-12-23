// GET    /api/events/[eventId] — full aggregate (event + players + rounds + pairings + scores)
// PATCH  /api/events/[eventId] — edit event settings
// DELETE /api/events/[eventId] — delete event (cascade)

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { clientKey, conditionalOk, fail, ok, PayloadTooLargeError, rateLimit, readJson, scoringRulesSchema } from "@/lib/tournament/api";
import { hashPasscode, requireOrganizer, resolveOwnerKeyHash } from "@/lib/tournament/auth";
import { serializeEventDetail } from "@/lib/tournament/serialize";
import { parseScoringRules } from "@/lib/tournament/types";
import { invalidateEventCache } from "@/lib/micro-cache";

type RouteParams = { params: Promise<{ eventId: string }> };

async function loadEvent(eventId: string) {
  return db.event.findUnique({
    where: { id: eventId },
    include: {
      players: { orderBy: { createdAt: "asc" } },
      rounds: {
        orderBy: { number: "asc" },
        include: { pairings: { orderBy: { tableNumber: "asc" }, include: { score: true } } },
      },
    },
  });
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    const event = await loadEvent(eventId);
    if (!event) return fail("Event not found.", 404);
    // Viewer-aware ownership flags (claimed/owned booleans only — never the hash).
    // R82: conditional GET — the workspace polls this every 30 s; unchanged
    // polls are a body-less 304. The etag covers the viewer-varying flags.
    return conditionalOk(req, serializeEventDetail(event, resolveOwnerKeyHash(req)));
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[event:get]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    gameName: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    // Optional Spanish variant (R69) — same limits as the default description.
    descriptionEs: z.string().trim().max(2000).nullable().optional(),
    totalRounds: z.coerce.number().int().min(1).max(12).optional(),
    minPlayersPerTable: z.coerce.number().int().min(2).max(12).optional(),
    maxPlayersPerTable: z.coerce.number().int().min(2).max(12).optional(),
    published: z.boolean().optional(),
    // Light organizer auth: set (string, 6–64 chars) or clear (null).
    organizerPasscode: z.string().trim().min(6, "Passcode needs at least 6 characters.").max(64).nullable().optional(),
    // Public origin for the venue QR/link — null clears it back to "this
    // device's address". Validated as a real http(s) URL (no query/hash junk)
    // so a typo can never print dead QR posters.
    publicBaseUrl: z
      .string()
      .trim()
      .max(200)
      .nullable()
      .optional()
      .refine(
        (v) => {
          if (v === null || v === undefined || v === "") return true;
          try {
            const u = new URL(v);
            return (u.protocol === "https:" || u.protocol === "http:") && !u.search && !u.hash;
          } catch {
            return false;
          }
        },
        { message: "Enter a full address starting with http:// or https:// (no query strings)." }
      ),
    scoringRules: scoringRulesSchema.optional(),
  })
  .refine((b) => b.minPlayersPerTable === undefined || b.maxPlayersPerTable === undefined || b.maxPlayersPerTable >= b.minPlayersPerTable, {
    message: "Max players per table must be ≥ min players per table.",
  });

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  // Deploy hardening: settings edits touch six queries end-to-end; unclassified
  // DB failures here escaped as Vercel's empty-body 500 mid-edit.
  try {
    const event = await db.event.findUnique({ where: { id: eventId } });
    if (!event) return fail("Event not found.", 404);

    // Fail-closed guard: a protected event requires the passcode for ANY patch
    // (including passcode changes — removing/rotating the lock needs the key).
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
    const b = parsed.data;

    // Honest guards: settings that affect pairing can't change mid-tournament.
    const roundCount = await db.round.count({ where: { eventId } });
    if ((b.minPlayersPerTable !== undefined || b.maxPlayersPerTable !== undefined) && roundCount > 0) {
      return fail("Table size settings can no longer change — rounds have already been paired.", 409, undefined, "TABLE_SIZES_LOCKED");
    }
    if (b.totalRounds !== undefined && b.totalRounds < event.currentRound) {
      return fail(`Total rounds cannot be lower than the current round (${event.currentRound}).`, 409, undefined, "ROUNDS_BELOW_CURRENT");
    }
    // Bonus rounds are numbered after the regular schedule (totalRounds+1, +2…).
    // Lowering totalRounds below an existing bonus round number would collide.
    if (b.totalRounds !== undefined) {
      const maxRound = await db.round.aggregate({ where: { eventId }, _max: { number: true } });
      if (maxRound._max.number && b.totalRounds < maxRound._max.number) {
        return fail(
          `Total rounds cannot be lower than ${maxRound._max.number} — a bonus round already uses that number.`,
          409,
          undefined,
          "ROUNDS_BELOW_BONUS"
        );
      }
    }

    // Honest guard with a carve-out: point VALUES (placementPoints, byePoints)
    // freeze once any table is confirmed — retroactive changes would silently
    // rewrite history. But the tiebreaker chain and the tied-placement policy
    // are standings-side only: the chain re-orders equals without touching a
    // single recorded point, and the policy only shapes how FUTURE tables
    // translate placements into points. Both stay editable mid-event.
    if (b.scoringRules !== undefined) {
      const lockedCount = await db.tableScore.count({ where: { eventId, state: "LOCKED", tableNumber: { not: 0 } } });
      if (lockedCount > 0) {
        const incoming = b.scoringRules;
        const stored = parseScoringRules(event.scoringRulesJson);
        const samePoints =
          stored.byePoints === incoming.byePoints &&
          stored.placementPoints.length === incoming.placementPoints.length &&
          stored.placementPoints.every((v, i) => v === incoming.placementPoints[i]);
        if (!samePoints) {
          return fail(
            "Placement and BYE points are locked — at least one table has confirmed results, and changing point values would rewrite recorded scores. The tiebreaker chain and tie policy stay editable. To change point values, reopen and unconfirm the locked tables first.",
            409,
            undefined,
            "RULES_LOCKED"
          );
        }
      }
    }

    const updated = await db.event.update({
      where: { id: eventId },
      data: {
        ...(b.name !== undefined && { name: b.name }),
        ...(b.gameName !== undefined && { gameName: b.gameName }),
        ...(b.description !== undefined && { description: b.description }),
        ...(b.descriptionEs !== undefined && { descriptionEs: b.descriptionEs }),
        ...(b.totalRounds !== undefined && { totalRounds: b.totalRounds }),
        ...(b.minPlayersPerTable !== undefined && { minPlayersPerTable: b.minPlayersPerTable }),
        ...(b.maxPlayersPerTable !== undefined && { maxPlayersPerTable: b.maxPlayersPerTable }),
        ...(b.published !== undefined && { published: b.published }),
        // Normalize: "" stores as null; trailing slash stripped (QR URLs stay clean).
        ...(b.publicBaseUrl !== undefined && {
          publicBaseUrl: b.publicBaseUrl === null || b.publicBaseUrl === ""
            ? null
            : b.publicBaseUrl.replace(/\/+$/, ""),
        }),
        ...(b.organizerPasscode !== undefined && {
          passcodeHash: b.organizerPasscode === null ? null : hashPasscode(b.organizerPasscode),
        }),
        ...(b.scoringRules !== undefined && { scoringRulesJson: JSON.stringify(b.scoringRules) }),
      },
      include: {
        players: { orderBy: { createdAt: "asc" } },
        rounds: {
          orderBy: { number: "asc" },
          include: { pairings: { orderBy: { tableNumber: "asc" }, include: { score: true } } },
        },
      },
    });

    // R76 perf: this PATCH covers the venue-visible settings — most critically
    // the publish toggle, where "standings appear/disappear NOW" is the product
    // contract (the QA battery asserts it with zero delay). Drop the public
    // micro-cache entries for this code so the next poll recomputes fresh.
    invalidateEventCache(event.eventCode);

    return ok(serializeEventDetail(updated, resolveOwnerKeyHash(req)));
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[event:patch]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { eventId } = await params;
  try {
    const event = await db.event.findUnique({ where: { id: eventId }, select: { eventCode: true, passcodeHash: true, ownerKeyHash: true } });
    if (!event) return fail("Event not found.", 404);

    // Ownership guard (account layer): a CLAIMED event may only be deleted by
    // the owning device or with the organizer passcode/staff code — a leaked
    // event id can no longer destroy someone else's tournament. Unclaimed
    // events keep the previous behavior (passcode when protected).
    const viewerOwnerHash = resolveOwnerKeyHash(req);
    const isOwner = !!event.ownerKeyHash && viewerOwnerHash === event.ownerKeyHash;
    if (event.ownerKeyHash && !isOwner) {
      if (event.passcodeHash) {
        // Second-device organizers delete with the passcode instead of the key.
        const denied = await requireOrganizer(req, { id: eventId, passcodeHash: event.passcodeHash });
        if (denied) {
          return fail(
            "This event belongs to another organizer device — delete it from the device that created (or claimed) it, or send its passcode.",
            403,
            undefined,
            "EVENT_NOT_OWNER"
          );
        }
      } else {
        // Unprotected + claimed: the owner key is the only credential that exists.
        if (!rateLimit(clientKey(req, `owner-delete:${eventId}`), 10, 60_000)) {
          return fail("Too many attempts — wait a minute and try again.", 429, undefined, "RATE_LIMITED");
        }
        return fail(
          "This event belongs to another organizer device — delete it from the device that created (or claimed) it.",
          403,
          undefined,
          "EVENT_NOT_OWNER"
        );
      }
    } else if (!event.ownerKeyHash) {
      const denied = await requireOrganizer(req, { id: eventId, passcodeHash: event.passcodeHash });
      if (denied) return denied;
    }
    try {
      await db.event.delete({ where: { id: eventId } });
      // The deleted event's by-code URL must 404 on the very next request, not
      // for up to one TTL window (battery: "cleanup: event 404").
      invalidateEventCache(event.eventCode);
      return ok({ deleted: true });
    } catch (err) {
      // Deploy hardening: this catch used to answer 404 for EVERYTHING — a
      // schema-drift failure masqueraded as "event not found". P2025 (the
      // delete raced a concurrent delete) keeps the honest 404; every other
      // DB failure is classified.
      if ((err as { code?: string }).code === "P2025") return fail("Event not found.", 404);
      const failure = classifyDbError(err);
      console.error("[event:delete]", err);
      return fail(failure.message, failure.status, undefined, failure.code);
    }
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[event:delete]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
