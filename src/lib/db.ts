import { PrismaClient } from '@prisma/client'

// Dev-server HMR keeps one PrismaClient in a global across module reloads.
// That singleton is created at import time — when `prisma db:push` regenerates
// the client while the dev server is already running, the cached instance is
// missing the new models (e.g. `db.judgeCall` undefined → 500s).
// Guard: if the cached client lacks a current model, drop it and rebuild.

const SCHEMA_PROBE = 'usageDaily' as const

function createClient() {
  return new PrismaClient({
    // Query logging is a dev tool. In production it floods the Vercel function
    // logs with one line per query, and Prisma's query event can carry
    // parameter values (owner-key hashes, emails) — so production stays at
    // error level and dev keeps the query trace.
    log: process.env.NODE_ENV === "production" ? ["error"] : ["query"],
  })
}

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient & { [SCHEMA_PROBE]?: unknown }
}

const cached = globalForPrisma.prisma
const db =
  cached && typeof cached[SCHEMA_PROBE] === 'object' && cached[SCHEMA_PROBE] !== null
    ? cached
    : (globalForPrisma.prisma = createClient())

export { db }
