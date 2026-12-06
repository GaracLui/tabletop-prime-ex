// TableTop Prime — one-shot migration: sandbox SQLite → Supabase Postgres.
//
// Carries over EVERY event with its identity intact:
//   - eventCode preserved        → printed QR codes / share links keep resolving
//   - passcodeHash preserved     → organizer passcodes keep working
//   - ownerKeyHash forced to NULL → owner keys are per-origin browser keys, so
//     imported events arrive "unclaimed" (listed everywhere, claimable from
//     the workspace on the new domain) instead of invisible.
//
// ── HOW TO RUN (from the sandbox or any machine with bun) ──────────────────
//   1. bun run db:generate:pg          ← binds @prisma/client to Postgres
//   2. DATABASE_URL="<supabase POOLED url>" \
//      DIRECT_URL="<supabase DIRECT url>" \
//      bun scripts/migrate-to-postgres.ts
//   3. bun run db:generate             ← restore the sqlite client for sandbox dev
//
// Idempotence/safety:
//   - Refuses to run when the Postgres DB already has events (pass --force to
//     delete-and-reimport ONLY the event ids present in the SQLite source).
//   - Source DB is opened READ-ONLY; the sandbox data can never be mutated.
/// <reference types="bun-types" />
import { Database } from "bun:sqlite";
import { PrismaClient } from "@prisma/client";

const FORCE = process.argv.includes("--force");
const pgUrl = process.env.DATABASE_URL ?? "";

if (!/^postgres(ql)?:\/\//.test(pgUrl)) {
  console.error(
    "✗ DATABASE_URL must be the Supabase Postgres URL (postgresql://…).\n" +
      "  Hint: DATABASE_URL='<pooled 6543 url>' DIRECT_URL='<direct 5432 url>' bun scripts/migrate-to-postgres.ts",
  );
  process.exit(1);
}

const sqlitePath = process.env.SQLITE_PATH ?? "/home/z/my-project/db/custom.db";
const lite = new Database(sqlitePath, { readonly: true });
const pg = new PrismaClient();

type Row = Record<string, unknown>;

const q = <T = Row>(sql: string): T[] => lite.query(sql).all() as T[];

// Prisma stores SQLite DateTime as TEXT; normalize to a real Date either way.
const dt = (v: unknown): Date | null => {
  if (typeof v !== "string" || !v) return null;
  const iso = v.includes("T") ? v : v.replace(" ", "T");
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`;
  const d = new Date(zoned);
  return Number.isNaN(d.getTime()) ? null : d;
};
// SQLite booleans come back as 0/1.
const bool = (v: unknown): boolean => v === 1 || v === true || v === "1";
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

async function main() {
  // 0. Probe the binding — a sqlite-bound client cannot talk to Postgres.
  try {
    await pg.$queryRaw`SELECT 1`;
  } catch {
    console.error(
      "✗ The generated Prisma client is not bound to Postgres.\n" +
        "  Run:  bun run db:generate:pg   (then re-run this script; restore sqlite afterwards with `bun run db:generate`)",
    );
    process.exit(1);
  }

  const events = q("SELECT * FROM \"Event\" ORDER BY \"createdAt\"");
  console.log(`Source: ${sqlitePath} — ${events.length} event(s)`);

  const existing = await pg.event.count();
  if (existing > 0 && !FORCE) {
    console.error(
      `✗ Target Postgres already holds ${existing} event(s). Refusing to mix.\n` +
        "  Fresh database expected. To replace only the ids present in SQLite, re-run with --force.",
    );
    process.exit(1);
  }
  if (existing > 0 && FORCE) {
    const ids = events.map((e) => String(e.id));
    const gone = await pg.event.deleteMany({ where: { id: { in: ids } } });
    console.log(`--force: deleted ${gone.count} colliding event(s) from target (cascade)`);
  }

  let imported = 0;
  for (const e of events) {
    const eventId = String(e.id);
    const hadOwner = !!e.ownerKeyHash;
    await pg.event.create({
      data: {
        id: eventId,
        name: String(e.name),
        gameName: String(e.gameName),
        description: str(e.description),
        totalRounds: Number(e.totalRounds),
        minPlayersPerTable: Number(e.minPlayersPerTable),
        maxPlayersPerTable: Number(e.maxPlayersPerTable),
        status: String(e.status),
        currentRound: Number(e.currentRound),
        eventCode: String(e.eventCode),
        published: bool(e.published),
        publicBaseUrl: str(e.publicBaseUrl),
        passcodeHash: str(e.passcodeHash),
        ownerKeyHash: null, // per-origin key — arrives unclaimed on the new domain
        scoringRulesJson: String(e.scoringRulesJson),
        roundStartedAt: dt(e.roundStartedAt),
        roundDurationMin: num(e.roundDurationMin),
        createdAt: dt(e.createdAt) ?? new Date(),
        updatedAt: dt(e.updatedAt) ?? new Date(),
      },
    });

    await pg.player.createMany({
      data: q("SELECT * FROM \"Player\" WHERE \"eventId\" = ?").filter((p) => p.eventId === eventId).map((p) => ({
        id: String(p.id),
        name: String(p.name),
        checkedIn: bool(p.checkedIn),
        dropped: bool(p.dropped),
        eventId,
        createdAt: dt(p.createdAt) ?? new Date(),
      })),
    });

    await pg.staffMember.createMany({
      data: q("SELECT * FROM \"StaffMember\" WHERE \"eventId\" = ?").filter((s) => s.eventId === eventId).map((s) => ({
        id: String(s.id),
        eventId,
        name: String(s.name),
        role: String(s.role),
        canEnterScores: bool(s.canEnterScores),
        codeHash: String(s.codeHash),
        active: bool(s.active),
        createdAt: dt(s.createdAt) ?? new Date(),
      })),
    });

    await pg.round.createMany({
      data: q("SELECT * FROM \"Round\" WHERE \"eventId\" = ?").filter((r) => r.eventId === eventId).map((r) => ({
        id: String(r.id),
        number: Number(r.number),
        format: String(r.format ?? "SWISS"),
        pairingMethod: str(r.pairingMethod),
        isBonus: bool(r.isBonus),
        label: str(r.label),
        countsTowardStandings: bool(r.countsTowardStandings),
        minPerTableOverride: num(r.minPerTableOverride),
        maxPerTableOverride: num(r.maxPerTableOverride),
        byePointsOverride: num(r.byePointsOverride),
        byeAwardModeOverride: str(r.byeAwardModeOverride),
        eventId,
      })),
    });

    await pg.pairing.createMany({
      data: q("SELECT * FROM \"Pairing\" WHERE \"eventId\" = ?").filter((p) => p.eventId === eventId).map((p) => ({
        id: String(p.id),
        roundId: String(p.roundId),
        tableNumber: Number(p.tableNumber),
        playerIdsJson: String(p.playerIdsJson),
        eventId,
      })),
    });

    await pg.tableScore.createMany({
      data: q("SELECT * FROM \"TableScore\" WHERE \"eventId\" = ?").filter((s) => s.eventId === eventId).map((s) => ({
        id: String(s.id),
        pairingId: String(s.pairingId),
        eventId,
        tableNumber: Number(s.tableNumber),
        round: Number(s.round),
        state: String(s.state ?? "MISSING"),
        placementsJson: str(s.placementsJson),
        note: str(s.note),
        enteredBy: str(s.enteredBy),
        enteredById: str(s.enteredById),
        updatedAt: dt(s.updatedAt) ?? new Date(),
      })),
    });

    await pg.judgeCall.createMany({
      data: q("SELECT * FROM \"JudgeCall\" WHERE \"eventId\" = ?").filter((j) => j.eventId === eventId).map((j) => ({
        id: String(j.id),
        eventId,
        tableNumber: Number(j.tableNumber),
        round: Number(j.round),
        message: str(j.message),
        status: String(j.status ?? "OPEN"),
        assignee: str(j.assignee),
        assigneeId: str(j.assigneeId),
        createdAt: dt(j.createdAt) ?? new Date(),
        resolvedAt: dt(j.resolvedAt),
      })),
    });

    await pg.judgeCallNote.createMany({
      data: q(
        'SELECT n.* FROM "JudgeCallNote" n JOIN "JudgeCall" j ON j.id = n."callId" WHERE j."eventId" = ?',
      ).map((n) => ({
        id: String(n.id),
        callId: String(n.callId),
        author: String(n.author),
        authorId: str(n.authorId),
        text: String(n.text),
        createdAt: dt(n.createdAt) ?? new Date(),
      })),
    });

    imported++;
    console.log(`✓ ${String(e.eventCode)} — "${String(e.name)}"${hadOwner ? "  (owner key dropped → unclaimed)" : ""}`);
  }

  const counts = {
    events: await pg.event.count(),
    players: await pg.player.count(),
    rounds: await pg.round.count(),
    pairings: await pg.pairing.count(),
    scores: await pg.tableScore.count(),
    judgeCalls: await pg.judgeCall.count(),
    staff: await pg.staffMember.count(),
  };
  console.log("\nImport complete:", JSON.stringify(counts, null, 2));
  if (imported !== events.length) {
    console.error(`✗ expected ${events.length}, imported ${imported}`);
    process.exit(1);
  }
}

main()
  .catch((err) => {
    console.error("✗ Migration failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    lite.close();
    await pg.$disconnect();
  });
