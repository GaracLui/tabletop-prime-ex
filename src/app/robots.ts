import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site-url";

/**
 * R50 SEO — /robots.txt via the App Router convention so the sitemap URL can
 * follow the deployment origin (see src/lib/site-url.ts for the precedence
 * and the R68 production fallback).
 * Everything crawler-visible lives in the one document at "/": the workspace
 * and venue views are client-side states of the same page, so a single
 * allow-everything rule is the honest map.
 *
 * R93 SEO audit:
 * - A leftover static public/robots.txt CONFLICTED with this route — Next.js
 *   500s on /robots.txt ("conflicting public file and page file"), so every
 *   crawler was getting an error page and the Sitemap: line was unreachable.
 *   The static file is gone; this route is the single source.
 * - /api/ is crawler noise (JSON endpoints, no HTML to index) — disallowed
 *   for hygiene. /e/<CODE> stays CRAWLABLE on purpose: it carries a
 *   <meta name="robots" content="noindex"> (see /e/[code]/route.ts) which
 *   crawlers must be able to READ — a Disallow would hide the noindex and
 *   leave the URL "known but unjudged".
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/"] }],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
