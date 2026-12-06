import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/sonner";
import { QueryProvider } from "@/components/tournament/query-provider";
import { AppMotionConfig } from "@/components/tournament/motion-config";
import { I18nProvider } from "@/lib/i18n";
import { messages, type Lang } from "@/lib/i18n/messages";
import { siteUrl } from "@/lib/site-url";
import { feedbackEnabledServer } from "@/lib/feedback";
import { tierEnforcementServer } from "@/lib/tier-config";
import { TierModeProvider } from "@/components/tournament/tier-mode";
import { FeedbackGateProvider } from "@/components/tournament/feedback-gate";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * R50 SEO pass — canonical origin, hardened in R68: siteUrl lives in
 * src/lib/site-url.ts (NEXT_PUBLIC_SITE_URL → production domain fallback
 * → localhost in dev) so a deploy that forgets the env var still emits
 * valid OG/canonical/sitemap URLs instead of poisoning them with localhost.
 *
 * R106 GEO — the title/description strings live in messages.seo (EN/ES) and
 * generateMetadata resolves the REQUEST language: the proxy stamps
 * x-ttp-lang from ?lang=<en|es>, so "/?lang=es" serves a self-canonical
 * Spanish document (title, description, OG locale, html lang and the
 * SSR-rendered dictionaries all agree), with hreflang alternates pointing
 * crawlers at the pair. The default document stays the English canonical.
 */

async function requestLang(): Promise<Lang> {
  return (await headers()).get("x-ttp-lang") === "es" ? "es" : "en";
}

export async function generateMetadata(): Promise<Metadata> {
  const lang = await requestLang();
  const seo = messages[lang].seo;
  const es = lang === "es";
  return {
    metadataBase: new URL(siteUrl),
    title: {
      default: seo.appTitle,
      template: "%s — TableTop Prime",
    },
    description: seo.appDescription,
    applicationName: "TableTop Prime",
    keywords: [
      "board game tournament software",
      "tournament manager",
      "Swiss pairing",
      "round robin",
      "tabletop tournament",
      "pairings",
      "live standings",
      "score confirmation",
      "judge calls",
      "BYE handling",
      "torneos de juegos de mesa",
    ],
    creator: "TableTop Prime",
    // One-page app: the canonical document is always "/" (workspace/venue views
    // are client-side states of the same document) — with the R106 exception
    // that "/?lang=es" is self-canonical (Google's hreflang guidance: each
    // language variant points at itself, or the Spanish page collapses into
    // the English one and the pair stops being indexable).
    alternates: {
      canonical: es ? "/?lang=es" : "/",
      languages: { en: "/", es: "/?lang=es", "x-default": "/" },
    },
    robots: {
      index: true,
      follow: true,
      googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
    },
    manifest: "/manifest.webmanifest",
    openGraph: {
      type: "website",
      siteName: "TableTop Prime",
      locale: es ? "es_AR" : "en_US",
      alternateLocale: es ? ["en_US"] : ["es_AR", "es_ES"],
      url: es ? "/?lang=es" : "/",
      title: seo.appTitle,
      description: seo.appDescription,
    },
    twitter: {
      card: "summary_large_image",
      title: seo.appTitle,
      description: seo.appDescription,
    },
    // Venue screens live on venue iPads/tablets: make add-to-homescreen open
    // fullscreen like an app.
    appleWebApp: {
      capable: true,
      title: "TableTop Prime",
      statusBarStyle: "black-translucent",
    },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // R108 form-factor guide — edge-to-edge drawing: without viewport-fit=cover
  // the env(safe-area-inset-*) paddings below (footer, venue chip, venue OSD)
  // are always 0 and standalone/notched contexts draw under the system UI.
  // The appleWebApp statusBarStyle black-translucent above already assumes it.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf9f6" },
    { media: "(prefers-color-scheme: dark)", color: "#171412" },
  ],
};

/**
 * R84 Lighthouse round — pre-hydration venue bootstrap.
 *
 * The PSI lab run of a venue screen (mobile, Slow 4G) showed LCP 4.0 s with
 * TTFB 0 ms and element-render-delay 4,590 ms: the whole LCP budget was the
 * client waterfall — download JS → hydrate → dynamic-import the venue chunk
 * → only THEN fetch the share payload → render. The fix moves the payload
 * fetch to the earliest possible moment: this tiny classic script renders at
 * the top of <body>, executes while the CSS/JS chunks are still downloading,
 * parses the venue hash (the server can never see `#/share/<CODE>` — hashes
 * are client-only), and fires the by-code fetch immediately, stashing the
 * promise on window.__ttpPrefetch. getShareView() consumes it one-shot and
 * seeds the R81 conditional store, so the first venue paint needs zero
 * additional API roundtrips and every later poll stays a 304.
 *
 * Deliberate ES5, no dependencies, fail-silent: if anything throws, the app
 * simply fetches the way it always did. The nonce opts it past the CSP (same
 * mechanism as the JSON-LD block); `<` is escaped so no payload can break out.
 *
 * The data-boot-venue attribute is the paint gate: the server can never see
 * the hash, so the SSR document contains the LANDING view. Without the gate
 * that landing paints first and is then displaced by the venue skeleton —
 * Lighthouse's CLS culprit 1.000. The attribute lands before the landing
 * markup even parses (body-top classic script), the globals.css gate keeps
 * it unpainted, and page.tsx removes the attribute the moment the real
 * venue branch mounts — so the first visible frame of a venue URL is the
 * venue skeleton in the right language. The 3 s fallback re-reveals the
 * page if hydration catastrophically fails, so the gate can never blank a
 * working browser.
 */
const venueBootstrap = `
(function () {
  try {
    var m = /^#\\/share\\/([A-Z0-9]{4,10})(\\?.*)?$/i.exec(location.hash);
    if (!m) return;
    document.documentElement.setAttribute("data-boot-venue", "");
    setTimeout(function () {
      document.documentElement.removeAttribute("data-boot-venue");
    }, 3000);
    var code = m[1].toUpperCase();
    var p = fetch("/api/events/by-code/" + encodeURIComponent(code), {
      cache: "no-store",
      headers: { Accept: "application/json" }
    }).then(function (r) {
      var etag = r.headers.get("etag");
      return r.json().then(function (b) { return { etag: etag, body: b }; });
    }).catch(function () { return null; });
    window.__ttpPrefetch = { code: code, promise: p };
  } catch (e) {}
})();
`.replace(/</g, "\\u003c");

/** Structured data: WebApplication schema so search engines can classify the
 *  product (category, price, feature list, languages). Rendered once in the
 *  server layout; `<` is escaped so no payload can close the script tag.
 *  R106: the description follows the request language (messages.seo) so the
 *  structured data matches what the document renders; the entity facts stay
 *  language-neutral. The R106 FAQPage block lives on /help — the one route
 *  where the Q&A content is actually visible (schema honesty rule). */
function buildJsonLd(lang: Lang) {
  return {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "TableTop Prime",
    alternateName: "TableTop Prime — Tournament Manager",
    url: siteUrl,
    applicationCategory: "GameApplication",
    operatingSystem: "Web",
    browserRequirements: "Requires JavaScript",
    description: messages[lang].seo.appDescription,
    inLanguage: ["en", "es"],
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    featureList: [
      "Swiss & round-robin pairings with rematch avoidance",
      "Honest table-score confirmation flow",
      "Live standings with tiebreakers",
      "BYE handling and exhibition bonus rounds",
      "Judge calls with wait-time SLA tracking",
      "Printable QR posters, table slips and score sheets",
      "CSV exports for standings, results and judge-call stats",
      "Venue screen with TV mode, sound cues and site embeds",
      // R108 GEO freshness — the entity facts must include what actually ships
      // (R104/R106): the owner-key recovery layer and the bilingual surface.
      "Cross-device event recovery via owner keys (export, import, rebind)",
      "Bilingual organizer experience (English / Spanish voseo)",
    ],
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // R56 CSP v2 — src/proxy.ts mints a per-request nonce and ships it in the
  // "x-nonce" request header. Next nonces its own bootstrap/chunk scripts
  // from the forwarded CSP header; user-land inline scripts (next-themes'
  // no-flash bootstrap, the JSON-LD data block) must opt in explicitly.
  // Reading headers() opts the tree into dynamic rendering — accepted for a
  // live, client-driven tool (see proxy.ts note).
  const reqHeaders = await headers();
  const nonce = reqHeaders.get("x-nonce") ?? undefined;
  // R106 — request language (proxy resolves ?lang=<en|es> into this header).
  // Drives <html lang>, the I18nProvider SSR snapshot and the JSON-LD
  // description; absent header = "en" (the historical default).
  const lang: Lang = reqHeaders.get("x-ttp-lang") === "es" ? "es" : "en";
  // R99 — the feedback gate is computed HERE, server-side, at request time:
  // the client bundle receives only the boolean (via context), never the
  // FEEDBACK_EMAIL value itself. Unset/malformed → anchors hide everywhere.
  const feedbackEnabled = feedbackEnabledServer();
  // R102 — same discipline as the feedback gate: the enforcement mode is
  // decided server-side per request; the client bundle only ever sees the
  // two-word mode string via context.
  const tierMode = tierEnforcementServer();
  return (
    <html lang={lang} suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {/* R84: FIRST element in body so it executes before the framework
            chunks download (they are emitted later in the document). The
            per-request nonce exists only during SSR — same suppression
            rationale as the JSON-LD block below. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: venueBootstrap }}
        />
        <script
          type="application/ld+json"
          nonce={nonce}
          // The per-request nonce exists only during SSR — the client render
          // would see undefined and log a hydration mismatch for the
          // attribute. This is a non-executing data block, so the attribute
          // difference is harmless by construction: suppress the warning.
          suppressHydrationWarning
          // Escape `<` so no content can terminate the script element early.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(buildJsonLd(lang)).replace(/</g, "\\u003c") }}
        />
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
          nonce={nonce}
        >
          <QueryProvider>
            <AppMotionConfig>
              <I18nProvider serverLang={lang}>
                <TierModeProvider mode={tierMode}>
                  <FeedbackGateProvider enabled={feedbackEnabled}>{children}</FeedbackGateProvider>
                </TierModeProvider>
              </I18nProvider>
            </AppMotionConfig>
          </QueryProvider>
          <Toaster position="top-center" richColors closeButton />
        </ThemeProvider>
      </body>
    </html>
  );
}
