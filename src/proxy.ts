import { NextResponse, type NextRequest } from "next/server";

/**
 * R56 — CSP v2: nonce-based script policy (the documented v1 → v2 path).
 *
 * v1 (R49) shipped a static policy from next.config headers() with script-src
 * 'unsafe-inline' 'unsafe-eval': it closed the exfil/tracking/plugin/base-uri
 * sinks, but ANY injected inline <script> would still run. v2 replaces
 * 'unsafe-inline' for scripts with a per-request nonce + 'strict-dynamic':
 *
 * - A fresh CSPRNG nonce is minted for EVERY request, forwarded to the render
 *   layer (Next reads the request-header CSP and nonces its own bootstrap and
 *   chunk scripts) and mirrored in the response header the browser enforces.
 *   An injected inline script cannot know the nonce — it dies.
 * - 'strict-dynamic' lets the nonced bootstrap pull same-origin chunks
 *   dynamically; per CSP3 it makes host allowlists ('self') and 'unsafe-inline'
 *   inert for scripts in THIS policy — the nonce is the only root of trust.
 * - 'unsafe-eval' stays in DEV ONLY (React Refresh / HMR); a production build
 *   drops it (it was only ever a next-dev requirement — see R49 worklog).
 * - style-src 'unsafe-inline' stays: Tailwind dev injection, procedural
 *   EventBanner gradients and style="" attributes (style-src-attr) need it.
 * - frame-ancestors stays UNSET on purpose: the venue screen's official
 *   ?embed=1 mode is framed on club websites.
 *
 * The static baseline headers (nosniff, Referrer-Policy, Permissions-Policy)
 * still live in next.config.ts — they are response constants and need no
 * per-request machinery.
 *
 * Note: a per-request nonce opts the page into dynamic rendering (the
 * framework disables full-route caching when one is present). Accepted: this
 * is a live, client-driven tool — nothing here benefits from full-page cache.
 */

/** Base64 of a CSPRNG UUID (128 random bits) — valid CSP nonce charset. */
function mintNonce(): string {
  return btoa(crypto.randomUUID()).replace(/=+$/, "");
}

/**
 * R106 GEO — server-rendered language pick. A document request carrying
 * ?lang=<en|es> selects the SSR language: the value rides to the render
 * layer as the x-ttp-lang REQUEST header (layout generateMetadata reads it
 * for <html lang>, localized title/description and hreflang alternates;
 * the I18nProvider server snapshot renders dictionaries in the same
 * language, so crawlers fetch real Spanish HTML from /?lang=es — previously
 * the param was client-only and every crawler saw identical English).
 *
 * Deliberately narrow: only the two supported values, only a query param
 * (the server can never see the #/share hash — the venue ?lang link keeps
 * its own client-side latching, unchanged). Absent/invalid → no header →
 * "en" defaults everywhere. The header is request-scoped (never stored,
 * never cached — the nonce already forces dynamic rendering).
 */
function resolveServerLang(request: NextRequest): string {
  const lang = new URL(request.url).searchParams.get("lang");
  return lang === "es" || lang === "en" ? lang : "";
}

export function proxy(request: NextRequest) {
  const nonce = mintNonce();
  const isDev = process.env.NODE_ENV !== "production";
  const csp = [
    "default-src 'self'",
    // v2: nonce + strict-dynamic (self/unsafe-inline are inert for scripts
    // under strict-dynamic — kept in the token list only as documentation).
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");

  // Request-header copy: the framework extracts the nonce from here and
  // applies it to every <script> it renders server-side.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const serverLang = resolveServerLang(request);
  if (serverLang) requestHeaders.set("x-ttp-lang", serverLang);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  // Documents AND API responses carry the policy (same property as the v1
  // rollout). Static assets and the dev HMR endpoint never serve documents —
  // they skip the proxy.
  matcher: ["/((?!_next/static|_next/image|_next/webpack-hmr).*)"],
};
