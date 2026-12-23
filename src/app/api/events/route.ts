// GET /api/events — "Your events": events owned by the calling device plus
//                     legacy/unclaimed events (player counts included)
// POST /api/events — create an event (zod-validated, CSPRNG event code)

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { classifyDbError } from "@/lib/db-errors";
import { PayloadTooLargeError, clientKey, conditionalOk, fail, generateEventCode, ok, rateLimit, readJson, scoringRulesSchema } from "@/lib/tournament/api";
import { resolveOwnerKeyHash } from "@/lib/tournament/auth";
import { accountsConfigured, resolveSessionAccount } from "@/lib/organizer-auth";
import { serializeEventSummary } from "@/lib/tournament/serialize";
import { bumpOrganizerActivity, bumpUsage } from "@/lib/usage";
import { FREE_PLAYER_LIMIT } from "@/lib/tiers";
import { tierEnforcementServer } from "@/lib/tier-config";

export async function GET(req: NextRequest) {
  // Deploy hardening: the landing list is the app's hottest DB-backed GET.
  // Unguarded, a database failure here left Vercel's empty-body 500 (zero
  // diagnostics on the client, nothing in the response to act on). Now the
  // Prisma error is classified into a stable code (DB_UNAVAILABLE /
  // DB_SCHEMA_STALE / DB_ERROR) so the client shows an honest message and
  // the operator's runbook (DEPLOY.md) names the fix.
  try {
    // Ownership scoping (the account layer's listing half): a device sees its
    // own claimed events + every unclaimed (legacy) event; a signed-in
    // organizer (PROD-002) additionally sees events linked to the account —
    // that is the recurring-league payoff: history follows the organizer, not
    // the browser. Without a key AND a session the answer is just the
    // unclaimed set — the list no longer enumerates the whole table to whoever
    // asks.
    const viewerOwnerHash = resolveOwnerKeyHash(req);
    // The accounts feature is config-gated (AUTH_SECRET): without it the
    // session cookie is unreadable anyway, so skip the DB lookup entirely.
    const account = accountsConfigured() ? await resolveSessionAccount(req) : null;
    const events = await db.event.findMany({
      where: {
        OR: [
          { ownerKeyHash: null },
          ...(viewerOwnerHash ? [{ ownerKeyHash: viewerOwnerHash }] : []),
          ...(account ? [{ organizerAccountId: account.id }] : []),
        ],
      },
      orderBy: { createdAt: "desc" },
      include: { players: { select: { checkedIn: true, dropped: true } } },
    });
    // R82: conditional GET — the landing list is refetched on every mount and
    // after each mutation; an unchanged device-scoped list is a body-less 304.
    return conditionalOk(req, events.map((e) => serializeEventSummary(e, viewerOwnerHash, account?.id ?? null)));
  } catch (err) {
    const failure = classifyDbError(err);
    console.error("[events:GET]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}

const createSchema = z
  .object({
    name: z.string().trim().min(1, "Event name is required.").max(80),
    gameName: z.string().trim().min(1, "Game name is required.").max(80),
    description: z.string().trim().max(2000).optional().nullable(),
    totalRounds: z.coerce.number().int().min(1).max(12).default(4),
    minPlayersPerTable: z.coerce.number().int().min(2).max(12).default(3),
    maxPlayersPerTable: z.coerce.number().int().min(2).max(12).default(4),
    // Tournament presets ship their own scoring rules at create time —
    // same validation as PATCH so a preset can't smuggle invalid rules in.
    scoringRules: scoringRulesSchema.optional(),
    // Duplicate-with-roster: names copied from a source event in one atomic
    // create (same shape/limits as the bulk add-players route).
    // R102: the ceiling is enforced AFTER parse (mode-aware, same as the
    // add-players route) instead of in zod — "block" 422s with the honest
    // message, "allow" records the breach and creates the event. The 100
    // cap stays as the transport sanity limit (the bulk add route's limit).
    playerNames: z.array(z.string().trim().min(1).max(40)).min(1).max(100).optional(),
  })
  .refine((b) => b.maxPlayersPerTable >= b.minPlayersPerTable, {
    message: "Max players per table must be ≥ min players per table.",
    path: ["maxPlayersPerTable"],
  });

export async function POST(req: NextRequest) {
  if (!rateLimit(clientKey(req, "events:create"), 20)) {
    return fail("Too many requests — try again in a minute.", 429, undefined, "RATE_LIMITED");
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return fail("Request body too large.", 413);
    return fail("Invalid JSON body.", 400);
  }

  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return fail("Validation failed.", 422, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`), "VALIDATION");
  }
  const b = parsed.data;
  // Device ownership: stamped on create so "Your events" can stay private.
  const ownerHash = resolveOwnerKeyHash(req);
  // PROD-002: when the creator is signed in, the event ALSO links to the
  // durable account (optional layer — anonymous creation is unchanged).
  // Config-gated like the GET side: no AUTH_SECRET → no session, no link.
  const sessionAccount = accountsConfigured() ? await resolveSessionAccount(req) : null;

  // Roster copy: normalize whitespace and dedupe case-insensitively within
  // the batch — same hygiene as the bulk add-players route. (No clash check
  // needed: the event doesn't exist yet.)
  const cleanedNames = (b.playerNames ?? []).map((n) => n.replace(/\s+/g, " ").trim()).filter(Boolean);
  const playerNames =
    cleanedNames.length > 0
      ? [...new Set(cleanedNames.map((n) => n.toLowerCase()))].map(
          (lower) => cleanedNames.find((n) => n.toLowerCase() === lower)!
        )
      : undefined;

  try {
    // Free-plan ceiling, mode-aware (R102): see the add-players route —
    // "block" rejects before anything touches the database, "allow" lets
    // the over-cap create through and records the breached slots.
    const nameCount = playerNames?.length ?? 0;
    if (nameCount > FREE_PLAYER_LIMIT) {
      if (tierEnforcementServer() === "block") {
        return fail(
          `Free plan holds up to ${FREE_PLAYER_LIMIT} players — list has ${nameCount}. Trim the list, or wait for Pro.`,
          422,
          undefined,
          "TIER_PLAYER_LIMIT"
        );
      }
      await bumpUsage("player_cap_breach", { n: nameCount - FREE_PLAYER_LIMIT });
    }
    const eventCode = await generateEventCode();
    const event = await db.event.create({
      data: {
        name: b.name,
        gameName: b.gameName,
        description: b.description || null,
        totalRounds: b.totalRounds,
        minPlayersPerTable: b.minPlayersPerTable,
        maxPlayersPerTable: b.maxPlayersPerTable,
        ...(b.scoringRules !== undefined && { scoringRulesJson: JSON.stringify(b.scoringRules) }),
        // Stamp device ownership at birth: the creating browser's key (hashed).
        // Null key → legacy/unclaimed event, listed everywhere as before.
        ...(ownerHash && { ownerKeyHash: ownerHash }),
        // Optional account link (PROD-002) — signed-in creators get their
        // events on every device for the life of the account.
        ...(sessionAccount && { organizerAccountId: sessionAccount.id }),
        eventCode,
        // Nested create keeps event + copied roster atomic (all or nothing).
        ...(playerNames && { players: { create: playerNames.map((name) => ({ name })) } }),
      },
      include: { players: { select: { checkedIn: true, dropped: true } } },
    });
    // R87: usage counters — fail-open, only after the create succeeded.
    await bumpUsage("event_created");
    await bumpOrganizerActivity(ownerHash);
    return ok(serializeEventSummary(event, ownerHash, sessionAccount?.id ?? null), 201);
  } catch (err) {
    // Deploy hardening: DB-layer failures (paused Supabase, schema drift) get
    // the honest classified 503 with a stable code — not a misleading
    // "please retry" 500 that hides an operator action.
    const failure = classifyDbError(err);
    console.error("[events:POST]", err);
    return fail(failure.message, failure.status, undefined, failure.code);
  }
}
