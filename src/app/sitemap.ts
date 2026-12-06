import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site-url";
import { HELP_UPDATED } from "@/lib/help";
import { LEGAL_UPDATED } from "@/lib/legal";

/**
 * R50 SEO — /sitemap.xml. The app's canonical document is "/" (event
 * workspaces and venue screens are device-scoped client-side views of that
 * document, and often private, so they stay out).
 *
 * R93 SEO audit — terms, privacy and help were hash fragments (#/terms…)
 * inside "/" and therefore invisible to search engines as separate pages.
 * They are now real routes (see src/app/{terms,privacy,help}/page.tsx) and
 * belong in the sitemap:
 * - /help     0.8 — real long-tail value (how-to + FAQ content);
 * - /terms    0.3 — legal boilerplate: crawlable, linked, low priority;
 * - /privacy  0.3 — same.
 *
 * R106 GEO — two honesty upgrades:
 * - lastmod is now DERIVED: /help's date comes from HELP_UPDATED
 *   (src/lib/help.ts) and the legal pages' from LEGAL_UPDATED
 *   (src/lib/legal.ts) — the content modules and the sitemap can no longer
 *   drift apart (the audit caught /help still claiming 2026-10-05 after the
 *   R104 rewrite had actually changed it). Dates stay STATIC on purpose: a
 *   `new Date()` here would claim "modified right now" on every fetch, the
 *   classic inaccurate-lastmod pattern search engines learn to ignore.
 * - ES alternates: "/?lang=es" (and the ?lang=es variants of /help,
 *   /terms, /privacy) are real server-rendered Spanish documents since the
 *   R106 proxy/i18n work, so the sitemap declares them as hreflang
 *   alternates of their English counterparts.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: `${siteUrl}/`,
      changeFrequency: "weekly",
      priority: 1,
      alternates: { languages: { es: `${siteUrl}/?lang=es` } },
    },
    {
      url: `${siteUrl}/help`,
      lastModified: new Date(HELP_UPDATED),
      changeFrequency: "monthly",
      priority: 0.8,
      alternates: { languages: { es: `${siteUrl}/help?lang=es` } },
    },
    {
      url: `${siteUrl}/terms`,
      lastModified: new Date(LEGAL_UPDATED),
      changeFrequency: "yearly",
      priority: 0.3,
      alternates: { languages: { es: `${siteUrl}/terms?lang=es` } },
    },
    {
      url: `${siteUrl}/privacy`,
      lastModified: new Date(LEGAL_UPDATED),
      changeFrequency: "yearly",
      priority: 0.3,
      alternates: { languages: { es: `${siteUrl}/privacy?lang=es` } },
    },
  ];
}
