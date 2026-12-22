// Shared classifier for Prisma/database-layer failures (deploy hardening).
//
// Before this module, a production DB failure on an unguarded route bubbled
// out of the handler as an EMPTY-BODY 500 — the organizer saw a dead spinner
// with zero diagnostics, and the only trace was server-side. The classifier
// turns known Prisma error codes into honest, client-safe JSON failures
// (ok:false + a stable `code` field) while the raw error still goes to the
// server log via console.error for the operator.
//
//   P1000…P1017  → DB_UNAVAILABLE   database unreachable (Supabase paused,
//                                    wrong/missing DATABASE_URL, pooler down)
//   P2021/P2022  → DB_SCHEMA_STALE  the deploy shipped models the database
//                                    lacks — the matching dated block from
//                                    scripts/supabase-init.sql was never run
//   anything else→ DB_ERROR         unexpected; the server log has it all

type PrismaLikeError = { code?: string };

export type DbFailure = {
  status: 500 | 503;
  code: "DB_UNAVAILABLE" | "DB_SCHEMA_STALE" | "DB_ERROR";
  message: string;
};

const UNREACHABLE = new Set([
  "P1000", // authentication failed against the database
  "P1001", // can't reach the database server
  "P1002", // timed out fetching a new connection
  "P1003", // database does not exist
  "P1008", // operations timed out
  "P1012", // required env var missing / malformed connection URL
  "P1013", // unknown database host
  "P1015", // schema push failed
  "P1017", // server closed the connection unexpectedly
]);

const SCHEMA_STALE = new Set([
  "P2021", // the table does not exist in the current database
  "P2022", // the column does not exist in the current database
]);

export function classifyDbError(err: unknown): DbFailure {
  const code = (err as PrismaLikeError)?.code ?? "";
  if (UNREACHABLE.has(code)) {
    return {
      status: 503,
      code: "DB_UNAVAILABLE",
      message: "The database is temporarily unreachable. Please try again in a moment.",
    };
  }
  if (SCHEMA_STALE.has(code)) {
    return {
      status: 503,
      code: "DB_SCHEMA_STALE",
      message:
        "The database is missing tables this version needs. The operator must apply the latest block from scripts/supabase-init.sql (see DEPLOY.md).",
    };
  }
  return {
    status: 500,
    code: "DB_ERROR",
    message: "Something went wrong on the server. Please try again.",
  };
}
