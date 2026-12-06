import type { Metadata } from "next";
import { headers } from "next/headers";

import { TournamentHeader, TournamentFooter } from "@/components/tournament/chrome";
import { LegalDocView } from "@/components/tournament/legal-view";
import { legalDocs } from "@/lib/legal";
import type { Lang } from "@/lib/i18n/messages";

/**
 * R93 SEO audit — Privacy Policy at a REAL, crawlable URL (was the hash
 * fragment /#/privacy, invisible to search engines as a page). Same shape as
 * /terms: the shared LegalDocView in the standard app chrome, its own
 * canonical, sitemap entry at low priority. Indexed on purpose — a linkable
 * privacy policy is a standard trust signal (and a reference for organizers
 * explaining the zero-cookie model to their participants).
 *
 * R106 GEO — same request-language mechanism as /terms: localized
 * title/description, self-canonical per variant, hreflang pair.
 */
async function requestLang(): Promise<Lang> {
  return (await headers()).get("x-ttp-lang") === "es" ? "es" : "en";
}

export async function generateMetadata(): Promise<Metadata> {
  const lang = await requestLang();
  const es = lang === "es";
  return {
    title: legalDocs[lang].privacy.title,
    description: legalDocs[lang].privacy.intro,
    alternates: {
      canonical: es ? "/privacy?lang=es" : "/privacy",
      languages: { en: "/privacy", es: "/privacy?lang=es", "x-default": "/privacy" },
    },
    openGraph: {
      title: `${legalDocs[lang].privacy.title} — TableTop Prime`,
      description: legalDocs[lang].privacy.intro,
      url: es ? "/privacy?lang=es" : "/privacy",
    },
  };
}

export default function PrivacyPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <TournamentHeader />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8"
      >
        <LegalDocView kind="privacy" homeHref="/" />
      </main>
      <TournamentFooter />
    </div>
  );
}
