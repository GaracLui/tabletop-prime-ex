// GET /e/[code] — share-friendly landing for ONE event (R70).
//
// Why this exists: share links used to point straight at /#/share/CODE, and
// everything after '#' never reaches a server. WhatsApp/X/Telegram/Facebook
// crawlers therefore only ever saw the root app's static brand card — English
// headline, no event name, no description. This route is a REAL server route:
// crawlers get per-event, per-language OG tags (name + localized description +
// a dynamic satori card), while humans get an instant meta-refresh into the
// hash venue screen. One hop, no JS, CSP-safe (no scripts to nonce).
//
// Privacy posture: selects public columns only (name, game, descriptions,
// code) — the same surface the public by-code endpoint already exposes; player
// names, standings, ids are never touched here. noindex keeps the transient
// hop out of search engines; social unfurlers don't care about robots for
// card generation, which is exactly the split we want.
//
// Language: ?lang=es renders the Spanish OG card (descriptionEs when the
// organizer filled it, else the default description); everything else renders
// English. The venue it refreshes into receives the same ?lang=, so the card
// a contact sees and the screen they land on always agree.

import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { siteUrl } from "@/lib/site-url";
import { messages, type Lang } from "@/lib/i18n/messages";
import { clientKey, rateLimit } from "@/lib/tournament/api";

type RouteParams = { params: Promise<{ code: string }> };

/** og:description budget — WhatsApp/X truncate around ~100–160 chars anyway. */
const DESC_LIMIT = 160;

/** Minimal HTML escaping — organizer strings go into attributes and text. */
function esc(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Shared minimal shell for the landing and the 404 (brand chip + centered card). */
function page(body: string, opts: { lang: Lang; title: string; meta: string; appUrl?: string; status?: number }): Response {
  const html = `<!doctype html>
<html lang="${opts.lang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(opts.title)}</title>
${opts.meta}${opts.appUrl ? `<meta http-equiv="refresh" content="0; url=${esc(opts.appUrl)}" />` : ""}
<meta name="robots" content="noindex" />
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; margin: 0; }
  body {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: linear-gradient(135deg, #9f1239 0%, #f43f5e 48%, #f59e0b 100%);
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    color: #fefaf3;
  }
  .card {
    width: 100%;
    max-width: 420px;
    background: #fffdf9;
    color: #1c1917;
    border-radius: 20px;
    padding: 32px 28px;
    box-shadow: 0 24px 60px rgba(0,0,0,0.28);
    text-align: center;
  }
  .brand {
    display: flex; align-items: center; justify-content: center; gap: 10px;
    font-size: 11px; font-weight: 700; letter-spacing: 0.22em;
    text-transform: uppercase; color: #ae5300;
  }
  .die {
    width: 26px; height: 26px; border-radius: 7px; background: #ae5300;
    position: relative; flex: none;
  }
  .die::before {
    content: ""; position: absolute; inset: 5px;
    border: 2.5px solid #fefaf3; border-radius: 4px;
  }
  .dot { position: absolute; width: 4px; height: 4px; border-radius: 99px; background: #fefaf3; }
  h1 { font-size: 22px; line-height: 1.25; margin-top: 18px; overflow-wrap: anywhere; }
  .sub { margin-top: 6px; font-size: 13px; color: #78716c; overflow-wrap: anywhere; }
  .code {
    display: inline-block; margin-top: 14px; padding: 6px 14px;
    border-radius: 999px; background: #fef3ec; border: 1px solid #f5d0b5;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 15px; font-weight: 700; letter-spacing: 0.28em; color: #9a3412;
  }
  .code small { display: block; font-size: 9px; font-weight: 600; letter-spacing: 0.14em; color: #b45309; text-transform: uppercase; }
  .status { margin-top: 18px; font-size: 13px; color: #78716c; display: flex; align-items: center; justify-content: center; gap: 8px; }
  .spin {
    width: 14px; height: 14px; flex: none; border-radius: 99px;
    border: 2.5px solid #e7e5e4; border-top-color: #f43f5e;
    animation: ttpspin 0.8s linear infinite;
  }
  @keyframes ttpspin { to { transform: rotate(360deg); } }
  /* R111 motion guide: the pre-hydration boot screen honors the same
     preference as the app — a reduce user gets a static spinner glyph. */
  @media (prefers-reduced-motion: reduce) {
    .spin { animation: none; }
  }
  .btn {
    display: block; margin-top: 16px; padding: 13px 18px;
    border-radius: 12px; background: #1c1917; color: #fefaf3;
    font-size: 14px; font-weight: 600; text-decoration: none;
  }
  .btn:focus-visible { outline: 3px solid #f43f5e; outline-offset: 2px; }
  .foot { margin-top: 18px; font-size: 11px; color: #a8a29e; }
  .dot-p1 { left: 7px; top: 7px; } .dot-p2 { left: 12px; top: 7px; } .dot-p3 { left: 7px; top: 12px; }
  .dot-p4 { left: 12px; top: 12px; } .dot-p5 { left: 9.5px; top: 9.5px; }
</style>
</head>
<body>
<main class="card">
  <p class="brand"><span class="die" aria-hidden="true"><span class="dot dot-p1"></span><span class="dot dot-p2"></span><span class="dot dot-p3"></span><span class="dot dot-p4"></span><span class="dot dot-p5"></span></span>TableTop Prime</p>
  ${body}
</main>
</body>
</html>`;
  return new Response(html, {
    status: opts.status ?? (opts.appUrl ? 200 : 404),
    headers: {
      "content-type": "text/html; charset=utf-8",
      // Descriptions are editable; a stale cached card would keep showing the
      // old text. Crawler-side caching of og:image still busts via ?v=.
      "cache-control": "no-store",
    },
  });
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  if (!rateLimit(clientKey(req, "event-card"), 60, 60_000)) {
    return page(
      `<h1>Slow down</h1><p class="sub">Too many requests — try again in a minute.</p>`,
      { lang: "en", title: "Too many requests", meta: "", status: 429 }
    );
  }

  const { code } = await params;
  const normalized = code.trim().toUpperCase();
  const lang: Lang = req.nextUrl.searchParams.get("lang") === "es" ? "es" : "en";
  const dict = messages[lang].ecard;

  if (!/^[A-Z0-9]{4,10}$/.test(normalized)) {
    return notFoundPage(lang, normalized);
  }

  const event = await db.event.findUnique({
    where: { eventCode: normalized },
    select: {
      name: true,
      gameName: true,
      description: true,
      descriptionEs: true,
      eventCode: true,
      updatedAt: true,
    },
  });
  if (!event) return notFoundPage(lang, normalized);

  // Localized description with the R69 fallback chain, trimmed for cards.
  const defaultDesc = event.description?.trim() || null;
  const spanishDesc = event.descriptionEs?.trim() || null;
  const fullDesc =
    lang === "es" ? (spanishDesc ?? defaultDesc) : (defaultDesc ?? spanishDesc);
  const description = fullDesc
    ? fullDesc.length > DESC_LIMIT
      ? `${fullDesc.slice(0, DESC_LIMIT).trimEnd()}…`
      : fullDesc
    : dict.fallbackDesc;

  const appUrl = `/#/share/${normalized}?lang=${lang}`;
  const origin = siteUrl;
  const cardUrl = `${origin}/e/${normalized}/og?lang=${lang}&v=${encodeURIComponent(
    event.updatedAt.toISOString()
  )}`;
  const title = event.name.slice(0, 80);

  const meta = `
<meta name="description" content="${esc(description)}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:image" content="${esc(cardUrl)}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${esc(`${title} — TableTop Prime`)}" />
<meta property="og:url" content="${esc(`${origin}/e/${normalized}?lang=${lang}`)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="TableTop Prime" />
<meta property="og:locale" content="${lang === "es" ? "es_AR" : "en_US"}" />
<meta property="og:locale:alternate" content="${lang === "es" ? "en_US" : "es_AR"}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${esc(cardUrl)}" />`;

  const body = `
  <h1>${esc(title)}</h1>
  <p class="sub">${esc(event.gameName)}</p>
  <p class="code"><small>${esc(dict.codeLabel)}</small>${esc(normalized)}</p>
  <p class="status"><span class="spin" aria-hidden="true"></span>${esc(dict.opening)}</p>
  <a class="btn" href="${esc(appUrl)}">${esc(dict.continue)}</a>
  <p class="foot">${esc(dict.tagline)}</p>`;

  return page(body, {
    lang,
    title: `${title} — TableTop Prime`,
    meta,
    appUrl,
  });
}

function notFoundPage(lang: Lang, code: string): Response {
  const dict = messages[lang].ecard;
  const body = `
  <h1>${esc(dict.notFoundTitle)}</h1>
  <p class="sub">${esc(dict.notFoundBody)}</p>
  <p class="code"><small>${esc(dict.codeLabel)}</small>${esc(code.slice(0, 10) || "—")}</p>
  <a class="btn" href="/">${esc(dict.backHome)}</a>
  <p class="foot">${esc(dict.tagline)}</p>`;
  return page(body, { lang, title: `${dict.notFoundTitle} — TableTop Prime`, meta: "" });
}
