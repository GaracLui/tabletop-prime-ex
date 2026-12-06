import type { Metadata } from "next";
import { headers } from "next/headers";

import { TournamentHeader, TournamentFooter } from "@/components/tournament/chrome";
import { LegalDocView } from "@/components/tournament/legal-view";
import { legalDocs } from "@/lib/legal";
import type { Lang } from "@/lib/i18n/messages";

/**
 * R93 SEO audit — Terms of Service at a REAL, crawlable URL. Until now the
 * document lived at the hash fragment /#/terms (a client-side state of "/"),
 * which search engines cannot index as a page of its own. It reuses the same
 * LegalDocView as the legacy hash route, wrapped in the standard app chrome,
 * and carries its own canonical plus the layout's OG card shape.
 *
 * Indexed on purpose: legal pages are standard crawlable content — no SEO
 * harm, useful trust signal, and a stable linkable URL for references. Low
 * sitemap priority (see src/app/sitemap.ts).
 *
 * R106 GEO — the request language (?lang=<en|es> → x-ttp-lang from the
 * proxy) localizes title/description (the document itself renders in that
 * language through the same I18nProvider) and points hreflang alternates at
 * the pair, each variant self-canonical.
 */
async function requestLang(): Promise<Lang> {
  return (await headers()).get("x-ttp-lang") === "es" ? "es" : "en";
}

export async function generateMetadata(): Promise<Metadata> {
  const lang = await requestLang();
  const es = lang === "es";
  return {
    title: legalDocs[lang].terms.title,
    description: legalDocs[lang].terms.intro,
    alternates: {
      canonical: es ? "/terms?lang=es" : "/terms",
      languages: { en: "/terms", es: "/terms?lang=es", "x-default": "/terms" },
    },
    openGraph: {
      title: `${legalDocs[lang].terms.title} — TableTop Prime`,
      description: legalDocs[lang].terms.intro,
      url: es ? "/terms?lang=es" : "/terms",
    },
  };
}

export default function TermsPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <TournamentHeader />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8"
      >
        <LegalDocView kind="terms" homeHref="/" />
      </main>
      <TournamentFooter />
    </div>
  );
}
