import type { Metadata } from "next";
import { headers } from "next/headers";

import { TournamentHeader, TournamentFooter } from "@/components/tournament/chrome";
import { HelpView } from "@/components/tournament/help-view";
import { helpContent, HELP_UPDATED } from "@/lib/help";
import { pricingServer } from "@/lib/tier-config";
import { siteUrl } from "@/lib/site-url";
import type { Lang } from "@/lib/i18n/messages";

/**
 * R93 SEO audit — Help & FAQ at a REAL, crawlable URL (was the hash fragment
 * /#/help, with #/faq and #/guide aliases kept working by page.tsx). This is
 * the one page of the three whose indexing carries real search value: the
 * five-step getting-started guide and the categorized FAQ answer the actual
 * long-tail questions ("how do Swiss pairings handle byes", "board game
 * tournament score confirmation"). Same HelpView as the hash route, standard
 * app chrome, own canonical, sitemap priority 0.8.
 *
 * R106 GEO — the request language (?lang=<en|es> → x-ttp-lang, resolved by
 * the proxy) localizes title/description via helpContent and picks the
 * self-canonical variant, with hreflang alternates pointing at the pair.
 * The FAQPage JSON-LD below is built from the SAME helpContent the page
 * renders in that language — structured data that matches the visible
 * document, which is the whole honesty rule for rich results.
 */
async function requestLang(): Promise<Lang> {
  return (await headers()).get("x-ttp-lang") === "es" ? "es" : "en";
}

export async function generateMetadata(): Promise<Metadata> {
  const lang = await requestLang();
  const es = lang === "es";
  const content = helpContent[lang];
  return {
    title: content.title,
    description: content.intro,
    alternates: {
      canonical: es ? "/help?lang=es" : "/help",
      languages: { en: "/help", es: "/help?lang=es", "x-default": "/help" },
    },
    openGraph: {
      title: es ? "Ayuda y FAQ — TableTop Prime" : "Help & FAQ — TableTop Prime",
      description: content.intro,
      url: es ? "/help?lang=es" : "/help",
    },
  };
}

export default async function HelpPage() {
  const lang = await requestLang();
  const content = helpContent[lang];
  // FAQPage structured data — every visible question/answer, in the language
  // this document renders. Rendered server-side with the request nonce (same
  // mechanism as the layout's JSON-LD block); `<` is escaped so no content
  // can terminate the script element early.
  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    url: `${siteUrl}${lang === "es" ? "/help?lang=es" : "/help"}`,
    inLanguage: lang === "es" ? "es-AR" : "en",
    mainEntity: content.categories.flatMap((category) =>
      category.items.map((item) => ({
        "@type": "Question",
        name: item.q,
        acceptedAnswer: { "@type": "Answer", text: item.a.join(" ") },
      }))
    ),
  };
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <div className="flex min-h-screen flex-col">
      <TournamentHeader />
      <script
        type="application/ld+json"
        nonce={nonce}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd).replace(/</g, "\\u003c") }}
      />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8"
      >
        <HelpView homeHref="/" plans={pricingServer()} />
      </main>
      <TournamentFooter />
    </div>
  );
}
