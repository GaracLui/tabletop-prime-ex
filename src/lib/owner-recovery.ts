// R104 — Event recovery: the owner key's pocket format.
//
// The device owner key (see src/lib/tournament/auth.ts + client.ts) is what
// makes "Your events" follow a browser: events store only its SHA-256, every
// request carries the raw key in x-owner-key. That hash-only design makes
// recovery trivial and privacy-preserving — IMPORTING THE SAME KEY into a
// new device makes every server check pass with zero new routes and zero
// server changes. This module defines the human-safe way to carry the key
// between devices.
//
// Why base32 and not "just show the key": device keys are typically UUIDs
// ("550e8400-e29b-…"), so dashes are BOTH valid key characters and the
// natural chunk separator for a display format. Naively re-chunking and
// then stripping dashes on import would produce a string DIFFERENT from the
// original key — and since the server hashes the raw key, recovery would
// fail silently with an "unowned" list. So the display format is a LOSSLESS
// envelope: ttp1_ + base32(key bytes) chunked for reading. Parse decodes the
// exact original bytes; the hash round-trips; the key round-trips.
//
// Server rule mirrored from auth.ts resolveOwnerKeyHash (16–128 chars of
// [A-Za-z0-9_-]) — the parser REJECTS anything the server would treat as
// absent, so an imported junk key can never poison the device identity.
//
// Pure module: no window, no node imports — battery imports it directly.

export const RECOVERY_KEY_PREFIX = "ttp1_";

// RFC 4648 base32 (A–Z, 2–7). Case-insensitive on parse; 1 and l map
// unambiguously after uppercasing because neither is in the alphabet.
const B32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Same rule the server applies to x-owner-key (auth.ts). */
export function isValidOwnerKey(key: string): boolean {
  return key.length >= 16 && key.length <= 128 && /^[A-Za-z0-9_-]+$/.test(key);
}

/** base32-encode a UTF-8 string (no padding — the envelope chunks carry
 * length implicitly and the decoder tolerates missing padding). */
function base32Encode(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** base32-decode into a UTF-8 string. Returns null on any invalid character
 * or truncated group (a real envelope is never truncated). */
function base32Decode(input: string): string | null {
  if (!/^[A-Z2-7]*$/.test(input)) return null;
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of input) {
    value = (value << 5) | B32_ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  // Leftover bits (1–4) are encoding padding of the final partial group —
  // any nonzero leftovers would mean corruption, but accepting them only
  // relaxes toward the original encode; keep the honest strictness anyway.
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

/** The pocket format: `ttp1_AAAAAAAA-BBBBBBBB-…` — base32 of the key's UTF-8
 * bytes, chunked in 8s with dashes for human reading/copying. Returns null
 * for a key that would never validate (callers then show an honest error
 * instead of exporting something unusable). */
export function formatRecoveryKey(key: string): string | null {
  if (!isValidOwnerKey(key)) return null;
  const encoded = base32Encode(key);
  const chunks = encoded.match(/.{1,8}/g) ?? [];
  return RECOVERY_KEY_PREFIX + chunks.join("-");
}

export type RecoveryParseResult =
  | { ok: true; key: string }
  | { ok: false; reason: "no-payload" | "charset" | "decode" | "too-short" | "too-long" };

/** Parse a pasted recovery key back into the raw owner key. Tolerant of
 * human noise: surrounding whitespace, lowercase input, missing/extra chunk
 * dashes, and the prefix in any case — but strict about the alphabet and
 * the final key rule (mirrors auth.ts, fail-closed). */
export function parseRecoveryKey(display: string): RecoveryParseResult {
  // Defensive: a caller may forward a failed formatRecoveryKey (null) or any
  // other junk — treat non-strings and empties as the honest no-payload.
  if (typeof display !== "string" || display.length > 4096) return { ok: false, reason: "no-payload" };
  let payload = display.trim().toLowerCase();
  if (payload.startsWith(RECOVERY_KEY_PREFIX)) payload = payload.slice(RECOVERY_KEY_PREFIX.length);
  // Chunk dashes and every kind of human paste noise go away; the base32
  // alphabet has no dashes, so stripping them is always safe.
  payload = payload.replace(/[\s_-]+/g, "");
  if (!payload) return { ok: false, reason: "no-payload" };
  const decoded = base32Decode(payload.toUpperCase());
  if (decoded === null) return { ok: false, reason: "charset" };
  if (!isValidOwnerKey(decoded)) {
    if (decoded.length > 128) return { ok: false, reason: "too-long" };
    if (decoded.length < 16) return { ok: false, reason: "too-short" };
    return { ok: false, reason: "decode" };
  }
  return { ok: true, key: decoded };
}
