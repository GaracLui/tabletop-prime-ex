import { PrismaClient } from '@prisma/client'

// Dev-server HMR keeps one PrismaClient in a global across module reloads.
// That singleton is created at import time — when `prisma db:push` regenerates
// the client while the dev server is already running, the cached instance is
// missing the new models (e.g. `db.judgeCall` undefined → 500s).
// Guard: if the cached client lacks a current model, drop it and rebuild.

const SCHEMA_PROBE = 'usageDaily' as const

function createClient() {
  return new PrismaClient({
    log: ['query'],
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
