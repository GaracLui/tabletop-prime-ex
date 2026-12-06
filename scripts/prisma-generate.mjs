// TableTop Prime — postinstall Prisma client generator.
//
// Picks the Prisma schema by connection protocol so ONE codebase builds in
// BOTH worlds without manual flags:
//   - Vercel build (DATABASE_URL = postgresql://…) → prisma/schema.postgres.prisma
//   - Sandbox / local dev (DATABASE_URL = file:…, or unset → default) → prisma/schema.prisma
//
// Why: the generated @prisma/client is bound to the provider at generate
// time — a sqlite-bound client rejects postgres:// URLs at runtime and vice
// versa. `bun run db:generate` regenerates the sqlite client locally after
// running the migration script (which needs the postgres-bound client).
import { execSync } from "node:child_process";

const url = process.env.DATABASE_URL ?? "";
const isPg = /^postgres(ql)?:\/\//.test(url);
const schema = isPg ? "prisma/schema.postgres.prisma" : "prisma/schema.prisma";

console.log(`[postinstall] prisma generate --schema ${schema} (${isPg ? "postgresql" : "sqlite"})`);
execSync(`npx --no-install prisma generate --schema ${schema}`, { stdio: "inherit" });
