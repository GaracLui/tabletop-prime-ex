-- TableTop Prime — Supabase initial schema
-- Generated with: bunx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.postgres.prisma --script
-- REGENERATE after any model change in prisma/schema.postgres.prisma (keep this file in sync).
-- Usage: Supabase dashboard → SQL Editor → paste entire file → Run. The full
-- DDL above is for EMPTY databases only; the incremental blocks at the bottom
-- are idempotent (IF NOT EXISTS) and safe to run on any live database.
--
-- INCREMENTAL MIGRATIONS (R69+): databases created BEFORE the dated block must
-- run every block at the bottom of this file in order — they only ADD missing
-- columns/tables and never touch existing rows.
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Event" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "gameName" TEXT NOT NULL,
    "description" TEXT,
    "descriptionEs" TEXT,
    "totalRounds" INTEGER NOT NULL DEFAULT 4,
    "minPlayersPerTable" INTEGER NOT NULL DEFAULT 3,
    "maxPlayersPerTable" INTEGER NOT NULL DEFAULT 4,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "currentRound" INTEGER NOT NULL DEFAULT 0,
    "eventCode" TEXT NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT true,
    "publicBaseUrl" TEXT,
    "passcodeHash" TEXT,
    "ownerKeyHash" TEXT,
    "organizerAccountId" TEXT,
    "tier" TEXT NOT NULL DEFAULT 'free',
    "scoringRulesJson" TEXT NOT NULL DEFAULT '{"placementPoints":[5,3,2,1],"byePoints":1,"tiebreakers":["wins","gamePoints"]}',
    "roundStartedAt" TIMESTAMP(3),
    "roundDurationMin" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Player" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "group" TEXT,
    "checkedIn" BOOLEAN NOT NULL DEFAULT true,
    "dropped" BOOLEAN NOT NULL DEFAULT false,
    "eventId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Player_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Round" (
    "id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'SWISS',
    "pairingMethod" TEXT,
    "cutSize" INTEGER,
    "isBonus" BOOLEAN NOT NULL DEFAULT false,
    "label" TEXT,
    "countsTowardStandings" BOOLEAN NOT NULL DEFAULT true,
    "minPerTableOverride" INTEGER,
    "maxPerTableOverride" INTEGER,
    "byePointsOverride" INTEGER,
    "byeAwardModeOverride" TEXT,
    "eventId" TEXT NOT NULL,

    CONSTRAINT "Round_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pairing" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "tableNumber" INTEGER NOT NULL,
    "playerIdsJson" TEXT NOT NULL,
    "seedsJson" TEXT,
    "eventId" TEXT NOT NULL,

    CONSTRAINT "Pairing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TableScore" (
    "id" TEXT NOT NULL,
    "pairingId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "tableNumber" INTEGER NOT NULL,
    "round" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'MISSING',
    "placementsJson" TEXT,
    "disputedPlacementsJson" TEXT,
    "note" TEXT,
    "enteredBy" TEXT,
    "enteredById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TableScore_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JudgeCall" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "tableNumber" INTEGER NOT NULL,
    "round" INTEGER NOT NULL,
    "message" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "assignee" TEXT,
    "assigneeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "JudgeCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JudgeCallNote" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "authorId" TEXT,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JudgeCallNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffMember" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'JUDGE',
    "canEnterScores" BOOLEAN NOT NULL DEFAULT false,
    "codeHash" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizerAccount" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "displayName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrganizerAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UsageDaily" (
    "metric" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "lang" TEXT NOT NULL DEFAULT '',
    "n" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UsageDaily_pkey" PRIMARY KEY ("metric","day","lang")
);

-- CreateTable
CREATE TABLE "UsageOrganizer" (
    "ownerHash" TEXT NOT NULL,
    "firstActiveAt" TIMESTAMP(3) NOT NULL,
    "lastActiveAt" TIMESTAMP(3) NOT NULL,
    "lastActiveDay" TEXT NOT NULL,
    "activeDays" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UsageOrganizer_pkey" PRIMARY KEY ("ownerHash")
);

-- CreateIndex
CREATE UNIQUE INDEX "Event_eventCode_key" ON "Event"("eventCode");

-- CreateIndex
CREATE INDEX "Event_status_idx" ON "Event"("status");

-- CreateIndex
CREATE INDEX "Event_ownerKeyHash_idx" ON "Event"("ownerKeyHash");

-- CreateIndex
CREATE INDEX "Event_organizerAccountId_idx" ON "Event"("organizerAccountId");

-- CreateIndex
CREATE INDEX "Player_eventId_idx" ON "Player"("eventId");

-- CreateIndex
CREATE INDEX "Player_eventId_group_idx" ON "Player"("eventId", "group");

-- CreateIndex
CREATE UNIQUE INDEX "Round_eventId_number_key" ON "Round"("eventId", "number");

-- CreateIndex
CREATE INDEX "Pairing_eventId_idx" ON "Pairing"("eventId");

-- CreateIndex
CREATE INDEX "Pairing_roundId_idx" ON "Pairing"("roundId");

-- CreateIndex
CREATE UNIQUE INDEX "TableScore_pairingId_key" ON "TableScore"("pairingId");

-- CreateIndex
CREATE INDEX "TableScore_eventId_idx" ON "TableScore"("eventId");

-- CreateIndex
CREATE INDEX "TableScore_eventId_round_idx" ON "TableScore"("eventId", "round");

-- CreateIndex
CREATE INDEX "JudgeCall_eventId_status_idx" ON "JudgeCall"("eventId", "status");

-- CreateIndex
CREATE INDEX "JudgeCallNote_callId_createdAt_idx" ON "JudgeCallNote"("callId", "createdAt");

-- CreateIndex
CREATE INDEX "StaffMember_eventId_idx" ON "StaffMember"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizerAccount_email_key" ON "OrganizerAccount"("email");

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_organizerAccountId_fkey" FOREIGN KEY ("organizerAccountId") REFERENCES "OrganizerAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Player" ADD CONSTRAINT "Player_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Round" ADD CONSTRAINT "Round_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pairing" ADD CONSTRAINT "Pairing_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "Round"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pairing" ADD CONSTRAINT "Pairing_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableScore" ADD CONSTRAINT "TableScore_pairingId_fkey" FOREIGN KEY ("pairingId") REFERENCES "Pairing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableScore" ADD CONSTRAINT "TableScore_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JudgeCall" ADD CONSTRAINT "JudgeCall_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JudgeCall" ADD CONSTRAINT "JudgeCall_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "StaffMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JudgeCallNote" ADD CONSTRAINT "JudgeCallNote_callId_fkey" FOREIGN KEY ("callId") REFERENCES "JudgeCall"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffMember" ADD CONSTRAINT "StaffMember_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================================================
-- INCREMENTAL MIGRATIONS — run ONLY on databases created before the date shown
-- (never re-run the full DDL above on an existing database).
-- ============================================================================
-- 2026-10-05 (R69): bilingual event descriptions.
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "descriptionEs" TEXT;
-- 2026-10-05 (R71): groups/pools ("llaves") — free-form label per player.
-- Players sharing a label seat only against each other and get their own
-- standings podium. NULL = the open pool (ungrouped players seat together).
ALTER TABLE "Player" ADD COLUMN IF NOT EXISTS "group" TEXT;
CREATE INDEX IF NOT EXISTS "Player_eventId_group_idx" ON "Player"("eventId", "group");

-- 2026-10-07 (R80): single-elimination bracket / top-cut rounds.
-- Round.format gains "SINGLE_ELIM" (TEXT column already exists); cutSize
-- marks the round that made the cut ("Top 8"); Pairing.seedsJson persists
-- each match's seeds so "(1) vs (8)" stays honest after standings move.
ALTER TABLE "Round" ADD COLUMN IF NOT EXISTS "cutSize" INTEGER;
ALTER TABLE "Pairing" ADD COLUMN IF NOT EXISTS "seedsJson" TEXT;

-- 2026-10-15 (R87): privacy-first usage instrumentation — cookieless,
-- aggregate-only funnel counters. No PII: UsageDaily stores integer
-- increments per (metric, UTC day, lang); UsageOrganizer stores a
-- double-hashed organizer identity (salted hash of the owner-key hash).
-- Databases provisioned before this date need ONLY this block.
CREATE TABLE IF NOT EXISTS "UsageDaily" (
    "metric" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "lang" TEXT NOT NULL DEFAULT '',
    "n" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UsageDaily_pkey" PRIMARY KEY ("metric","day","lang")
);

CREATE TABLE IF NOT EXISTS "UsageOrganizer" (
    "ownerHash" TEXT NOT NULL,
    "firstActiveAt" TIMESTAMP(3) NOT NULL,
    "lastActiveAt" TIMESTAMP(3) NOT NULL,
    "lastActiveDay" TEXT NOT NULL,
    "activeDays" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UsageOrganizer_pkey" PRIMARY KEY ("ownerHash")
);

-- ============================================================
-- 2026-10-17 — R92 logic-audit increment: dispute-safe table scores
-- Databases provisioned before this date need ONLY this block.
-- Disputed tables keep their CONFIRMED result in placementsJson (it keeps
-- counting toward standings) and store the challenged payload separately.
ALTER TABLE "TableScore" ADD COLUMN IF NOT EXISTS "disputedPlacementsJson" TEXT;

-- ============================================================================
-- 2026-12-21 — PROD-001/002 increment: plan tier + organizer accounts
-- Databases provisioned before this date need ONLY this block.
-- Adds Event.tier (free|pro plan gating, PROD-001) and the durable
-- OrganizerAccount identity (PROD-002) with its optional Event link.
-- Idempotent: IF NOT EXISTS everywhere; the FK add is constraint-guarded.
-- ============================================================================
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "organizerAccountId" TEXT;
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "tier" TEXT NOT NULL DEFAULT 'free';

CREATE TABLE IF NOT EXISTS "OrganizerAccount" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "displayName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrganizerAccount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "OrganizerAccount_email_key" ON "OrganizerAccount"("email");
CREATE INDEX IF NOT EXISTS "Event_organizerAccountId_idx" ON "Event"("organizerAccountId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'Event_organizerAccountId_fkey'
    ) THEN
        ALTER TABLE "Event" ADD CONSTRAINT "Event_organizerAccountId_fkey"
            FOREIGN KEY ("organizerAccountId") REFERENCES "OrganizerAccount"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
