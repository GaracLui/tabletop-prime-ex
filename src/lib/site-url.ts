// One source of truth for the deployment origin behind every absolute URL
// the app emits: metadataBase, canonical, OG/Twitter tags, sitemap.xml and
// robots.txt (R50 conventions + R68 hardening).
//
// Precedence:
//   1. NEXT_PUBLIC_SITE_URL — explicit, always wins (set it in Vercel env).
//   2. Production fallback — the live custom domain. Before R68 the fallback
//      here was localhost:3000, which silently poisoned og:url / og:image /
//      twitter:image / canonical / sitemap on any deploy that forgot the env
//      var: social scrapers cannot fetch localhost, so link previews rendered
//      bare. A wrong-but-real domain beats a broken one; the env var remains
//      the escape hatch if the site ever moves.
//   3. Development — localhost:3000 for sandbox parity.
export const siteUrl: string = (
  process.env.NEXT_PUBLIC_SITE_URL ??
  (process.env.NODE_ENV === "production"
    ? "https://www.tabletopprime.com"
    : "http://localhost:3000")
).replace(/\/$/, "");
