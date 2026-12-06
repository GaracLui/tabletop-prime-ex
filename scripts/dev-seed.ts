// TableTop Prime — R105 dev-seed: self-healing sandbox fixtures.
//
// The Nov 12 sandbox restore wiped the gitignored SQLite DB (worklog Task 64):
// four real events lost, no backups. This file is TRACKED, so it survives
// every restore, and `ensure-dev-env.sh` runs it before each dev start. It
// recreates the four protected event shells with their ORIGINAL codes, so
// printed QRs, share links, the landing finder baseline, and every hygiene
// check keep working after any wipe.
//
// SAFETY CONTRACT (the red line, enforced twice):
//   - create-if-missing ONLY: every row is looked up by eventCode first and
//     skipped if it exists. This script NEVER updates, never deletes, never
//     overwrites an existing event — the organizer's real rows are untouchable.
//   - schema bootstrap: if the DB file/tables are missing (fresh sandbox), it
//     runs `prisma db push` first; an unchanged schema makes that a no-op.
//
// FIDELITY, HONESTLY (documented facts only, worklog Tasks 57–64):
//   V4AYW5 "Demo — Catan City Cup"    FULL restore — it IS the built-in demo
//                                     (same name/description/3 rounds/3–4
//                                     tables + the deterministic DEMO_NAMES
//                                     roster of 12, all checked in, DRAFT).
//   WNW2JN "Swap Demo"                ACTIVE round 2 of 3 shell — roster and
//                                     scores were lost, nothing invented.
//   WPQQCW "BYE Test"                 ACTIVE shell — 5 players once; round
//                                     progress undocumented, not invented.
//   U39PP8 "Friday Night Catan Club"  ACTIVE round 3 of 4 shell, ownerKeyHash
//                                     NULL so it stays listed + claimable;
//                                     roster lost. (Task 64 resolved the old
//                                     "hidden by a visibility flag" reading:
//                                     it was absent from that device's list
//                                     because it was OWNER-KEYED — `published`
//                                     is venue-standings visibility and stays
//                                     at its default.)
// The three non-demo shells carry a bilingual description note explaining the
// restore — the app's honest-empty-states philosophy applies to its own
// fixtures: missing data shows as missing, never as fake.

import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { DEMO_NAMES } from "../src/lib/demo-names";

const prisma = new PrismaClient();

const LOST_NOTE_EN =
  "Development mirror restored after the Nov 12 sandbox wipe. The event code is preserved so printed QRs and share links keep resolving — the original roster and scores were lost; rebuild them from the organizer's records.";
const LOST_NOTE_ES =
  "Espejo de desarrollo restaurado tras el wipe del sandbox del 12/11. El código se preservó para que los QR impresos y los links sigan resolviendo — la lista y los resultados originales se perdieron; reconstruilos desde los registros del organizador.";

type SeedEvent = {
  eventCode: string;
  name: string;
  gameName: string;
  description: string;
  descriptionEs?: string;
  totalRounds: number;
  minPlayersPerTable: number;
  maxPlayersPerTable: number;
  status: string;
  currentRound: number;
  published: boolean;
  demoPlayers?: number;
  note: string;
};

const EVENTS: SeedEvent[] = [
  {
    eventCode: "V4AYW5",
    name: "Demo — Catan City Cup",
    gameName: "Catan",
    description: "Sample event preloaded with 12 demo players. Pair round 1 to explore the flow.",
    descriptionEs: "Evento de ejemplo con 12 jugadores demo. Emparejá la ronda 1 para explorar el flujo.",
    totalRounds: 3,
    minPlayersPerTable: 3,
    maxPlayersPerTable: 4,
    status: "DRAFT",
    currentRound: 0,
    published: true,
    demoPlayers: 12,
    note: "full demo restore (built-in fixture)",
  },
  {
    // gameName not documented before the wipe — display-only placeholder.
    eventCode: "WNW2JN",
    name: "Swap Demo",
    gameName: "Catan",
    description: LOST_NOTE_EN,
    descriptionEs: LOST_NOTE_ES,
    totalRounds: 3,
    minPlayersPerTable: 3,
    maxPlayersPerTable: 4,
    status: "ACTIVE",
    currentRound: 2,
    published: true,
    note: "shell — was ACTIVE r2/3, 7 players, roster lost",
  },
  {
    // Round progress not documented — totals left at schema defaults.
    eventCode: "WPQQCW",
    name: "BYE Test",
    gameName: "Catan",
    description: LOST_NOTE_EN,
    descriptionEs: LOST_NOTE_ES,
    totalRounds: 4,
    minPlayersPerTable: 3,
    maxPlayersPerTable: 4,
    status: "ACTIVE",
    currentRound: 1,
    published: true,
    note: "shell — was ACTIVE, 5 players, progress undocumented",
  },
  {
    eventCode: "U39PP8",
    name: "Friday Night Catan Club",
    gameName: "Catan",
    description: LOST_NOTE_EN,
    descriptionEs: LOST_NOTE_ES,
    totalRounds: 4,
    minPlayersPerTable: 3,
    maxPlayersPerTable: 4,
    status: "ACTIVE",
    currentRound: 3,
    published: true,
    note: "shell — was ACTIVE r3/4, owner-keyed (so listed there); claimable here, roster lost",
  },
];

async function ensureTables(): Promise<void> {
  try {
    await prisma.event.count();
  } catch {
    console.log("[dev-seed] DB missing — bootstrapping schema (prisma db push)…");
    execSync("bunx prisma db push --skip-generate --accept-data-loss", { stdio: "inherit" });
  }
}

async function main(): Promise<void> {
  await ensureTables();
  let created = 0;
  let skipped = 0;
  for (const e of EVENTS) {
    const existing = await prisma.event.findUnique({ where: { eventCode: e.eventCode } });
    if (existing) {
      console.log(`[dev-seed] ${e.eventCode} exists — skipped (never touched)`);
      skipped += 1;
      continue;
    }
    const createdEvent = await prisma.event.create({
      data: {
        eventCode: e.eventCode,
        name: e.name,
        gameName: e.gameName,
        description: e.description,
        descriptionEs: e.descriptionEs,
        totalRounds: e.totalRounds,
        minPlayersPerTable: e.minPlayersPerTable,
        maxPlayersPerTable: e.maxPlayersPerTable,
        status: e.status,
        currentRound: e.currentRound,
        published: e.published,
        // ownerKeyHash stays NULL: every seeded event is listed and claimable.
        ...(e.demoPlayers
          ? {
              players: {
                create: DEMO_NAMES.slice(0, e.demoPlayers).map((name) => ({ name })),
              },
            }
          : {}),
      },
    });
    console.log(`[dev-seed] ${e.eventCode} created (${e.note}) id=${createdEvent.id}`);
    created += 1;
  }
  const total = await prisma.event.count();
  console.log(`[dev-seed] done: ${created} created, ${skipped} skipped, ${total} events in DB`);
}

main()
  .then(() => prisma.$disconnect())
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[dev-seed] FAILED (non-fatal for dev boot):", err instanceof Error ? err.message : err);
    void prisma.$disconnect();
    process.exit(1);
  });
