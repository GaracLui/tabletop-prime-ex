"use client";

// Legal views (round 55) — Terms of Service & Privacy Policy. Originally
// hash-routed (#/terms, #/privacy) because the sandbox exposed a single Next
// route; R93's SEO audit promoted them to REAL routes (/terms, /privacy —
// see src/app/terms + src/app/privacy) and the sitemap. The hash views stay
// mounted in page.tsx so legacy shared links keep working; the footer links
// now point at the crawlable routes. Each view swaps document.title for
// browser history (a small SEO assist; on the real routes the metadata
// already carries the same title, so the effect is a no-op).
//
// Content lives in src/lib/legal.ts (en + es voseo), grounded in the
// service's actual data practices (see auth.ts).

import { useEffect } from "react";
import { ArrowLeft, ScrollText, ShieldCheck } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { legalDocs, type LegalKind } from "@/lib/legal";
import { useI18n } from "@/lib/i18n";

// R74: exported — the help view's footer link reuses the same hit-area and
// focus treatment so every footer anchor behaves identically.
export const LINK_CLASS =
  // R57 WCAG 2.5.8: bare text links measure ~16px tall — min-h-11 (44px,
  // the app-wide touch-target standard) with inline-flex expands the hit
  // area; the footer row is flex-wrap so the visual rhythm is unchanged.
  "inline-flex min-h-11 items-center rounded px-1 underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** homeHref — where the back link goes. Hash views use "#/"; the real
 *  /terms + /privacy routes pass "/" so the link is a normal page URL. */
export function LegalDocView({ kind, homeHref = "#/" }: { kind: LegalKind; homeHref?: string }) {
  const { t, lang } = useI18n();
  const doc = legalDocs[lang][kind];
  const Icon = kind === "terms" ? ScrollText : ShieldCheck;

  // Addressable surfaces deserve honest titles: swap the document title for
  // the active doc, restore whatever was there on the way back.
  useEffect(() => {
    const prev = document.title;
    document.title = `${doc.title} — TableTop Prime`;
    return () => {
      document.title = prev;
    };
  }, [doc.title]);

  return (
    <article className="mx-auto w-full max-w-3xl">
      <a
        href={homeHref}
        className="mb-4 inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t("legal.back")}
      </a>

      <Card>
        <CardContent className="space-y-6 p-6 sm:p-8">
          <header className="flex items-center gap-3">
            <span
              className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
              aria-hidden
            >
              <Icon className="size-6" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{doc.title}</h1>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t("legal.lastUpdated", { date: doc.updated })}
              </p>
            </div>
          </header>

          <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">{doc.intro}</p>

          <div className="space-y-6" data-testid="legal-sections">
            {doc.sections.map((section, index) => (
              <section key={section.heading} aria-labelledby={`legal-page-${kind}-${index}`}>
                <div className="flex items-center gap-2.5">
                  <span
                    className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-[11px] font-semibold tabular-nums text-muted-foreground"
                    aria-hidden
                  >
                    {index + 1}
                  </span>
                  <h2
                    id={`legal-page-${kind}-${index}`}
                    className="text-sm font-semibold tracking-tight sm:text-base"
                  >
                    {section.heading}
                  </h2>
                </div>
                <div className="mt-1.5 space-y-1.5 ps-[34px]">
                  {section.body.map((paragraph) => (
                    <p
                      key={paragraph.slice(0, 32)}
                      className="text-sm leading-relaxed text-muted-foreground"
                    >
                      {paragraph}
                    </p>
                  ))}
                </div>
              </section>
            ))}
          </div>

          <p className="border-t pt-4 text-xs leading-relaxed text-muted-foreground/80">
            {t("legal.note")}
          </p>
        </CardContent>
      </Card>
    </article>
  );
}

/** Footer legal row: © line + Terms / Privacy anchors. R93: real routes so
 *  every page on the site internally links the crawlable legal documents. */
export function LegalLinks() {
  const { t } = useI18n();

  return (
    <>
      <span className="select-none">{t("legal.copyright", { year: new Date().getFullYear() })}</span>
      <span className="text-muted-foreground/40" aria-hidden>
        ·
      </span>
      <a href="/terms" className={LINK_CLASS} data-testid="footer-terms">
        {t("legal.terms")}
      </a>
      <span className="text-muted-foreground/40" aria-hidden>
        ·
      </span>
      <a href="/privacy" className={LINK_CLASS} data-testid="footer-privacy">
        {t("legal.privacy")}
      </a>
    </>
  );
}
