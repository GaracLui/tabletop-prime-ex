// R76 performance pass — tiny in-process micro-cache for hot public reads.
//
// Why: the venue screen polls `GET /api/events/by-code/[code]` every 10–15 s
// per open screen, and every poll re-runs the full standings computation
// (rescore, average-BYE awards, group podiums, recent-results query). With a
// room full of venue screens the same event is recomputed dozens of times a
// minute for data that changed at most seconds ago. A 3-second micro-cache
// collapses those thundering polls into at most one computation per window,
// with a worst-case staleness of 3 s — imperceptible for a TV screen, and it
// also blunts accidental (or deliberate) poll storms before they hit Prisma.
//
// Semantics, deliberately boring:
// - Keyed by an explicit string (route composes it from the event code, plus
//   a version prefix so a response-shape change can never serve stale bytes
//   across a deploy).
// - In-flight dedup: N concurrent misses for the same key share one compute
//   promise (the venue screens poll in loose sync after a venue opens).
// - Everything that RESOLVES is stored — including domain-level "unknown
//   code" nulls, which also shields the DB from random-code probing (the
//   90/min rate limiter caps the fill rate; the cap bounds the memory).
//   Rejections (throws) are never stored, so a transient DB error can never
//   get pinned for the TTL.
// - Size-capped with oldest-entry eviction (same memory-bound posture as the
//   rate-limit buckets in api.ts); entries are small (one JSON-able object).
// - Per-process only. On serverless each warm instance keeps its own cache;
//   the short TTL plus the response's `s-maxage` edge header is what actually
//   cuts cross-instance load. Nothing here needs cross-instance coherence.
//
// IMPORTANT (learned the hard way in the R76 probe): route bundles in this
// runtime do NOT share module instances — `src/app/api/events/[eventId]` and
// `src/app/api/events/by-code/[code]` each got their own copy of a plain
// module-level Map, so write-path invalidation silently never reached the
// read path (the QA battery caught it: a journey fetch served a cached 200
// after unpublish). The maps therefore live on `globalThis` — the exact
// pattern src/lib/db.ts uses for the Prisma singleton — which IS process
// wide regardless of how route bundles carve up modules. That makes
// invalidateEventCache() effective across routes, which the visibility
// contracts (publish toggle, delete → 404) depend on.

type Entry = { expires: number; value: unknown };

type CacheState = {
  store: Map<string, Entry>;
  inflight: Map<string, Promise<unknown>>;
};

const CAP = 200;

const globalForCache = globalThis as unknown as { __ttPrimeShareCache?: CacheState };
const state: CacheState = (globalForCache.__ttPrimeShareCache ??= {
  store: new Map(),
  inflight: new Map(),
});

function evictIfNeeded(now: number) {
  const { store } = state;
  while (store.size >= CAP) {
    // Map iterates in insertion order: the first key is the oldest.
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
  // Belt-and-braces: drop expired entries opportunistically so a burst of
  // distinct codes cannot keep the map pinned at CAP full of dead entries.
  if (store.size >= CAP) {
    for (const [k, e] of store) {
      if (e.expires <= now) store.delete(k);
      if (store.size < CAP) break;
    }
  }
}

/**
 * Returns `{ value, hit }` — `hit` lets routes stamp an honest `x-cache`
 * header (used by QA + the E2E run to prove the cache is actually serving).
 */
export async function cached<T>(
  key: string,
  ttlMs: number,
  compute: () => Promise<T>
): Promise<{ value: T; hit: boolean }> {
  const now = Date.now();
  const entry = state.store.get(key) as Entry | undefined;
  if (entry && entry.expires > now) {
    // Refresh LRU-ish order so a hot venue code is never the eviction victim.
    state.store.delete(key);
    state.store.set(key, entry);
    return { value: entry.value as T, hit: true };
  }

  const pending = state.inflight.get(key);
  if (pending) return { value: (await pending) as T, hit: true };

  const promise = compute()
    .then((value) => {
      evictIfNeeded(Date.now());
      state.store.set(key, { expires: Date.now() + ttlMs, value });
      return value;
    })
    .finally(() => {
      state.inflight.delete(key);
    });
  state.inflight.set(key, promise);
  return { value: (await promise) as T, hit: false };
}

/**
 * Drop every cached read that belongs to one event code. Called from the
 * write paths that change what the venue screen may show — most importantly
 * the publish/unpublish toggle and event deletion, where "immediate" is the
 * contract (the QA battery asserts visibility flips with zero delay). Other
 * routine mutations (a confirmed score, a self check-in) also invalidate:
 * it is one Map scan, and it keeps the honest 3-second bound from ever
 * compounding with the venue's own polling interval.
 */
export function invalidateEventCache(eventCode: string) {
  const code = eventCode.toUpperCase();
  // v3/v2 (R81): the cached values became prepared response bodies with
  // content-derived ETags — a shape change, so the version prefixes move.
  const shareKey = `share:v3:${code}`;
  const journeyPrefix = `journey:v2:${code}:`;
  for (const key of [...state.store.keys()]) {
    if (key === shareKey || key.startsWith(journeyPrefix)) state.store.delete(key);
  }
}
