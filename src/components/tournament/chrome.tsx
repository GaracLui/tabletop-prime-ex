"use client";

import { Button } from "@/components/ui/button";
import { useTheme } from "next-themes";
import { Dice5, LifeBuoy, MessageSquarePlus, Moon, Sun } from "lucide-react";
import { LegalLinks, LINK_CLASS } from "@/components/tournament/legal-view";
import { FeedbackDialog } from "@/components/tournament/feedback-dialog";
import { useFeedbackEnabled } from "@/components/tournament/feedback-gate";
import { LanguageSwitcher, useI18n } from "@/lib/i18n";

/**
 * R57 WCAG 2.4.1 (Bypass Blocks) — the skip link is the FIRST focusable
 * element on every page that has a site header: one Tab from the address bar
 * jumps straight past the banner to <main id="main-content">. Visually
 * hidden until focused (sr-only + focus: reveal), 44px-equivalent hit area,
 * high-contrast pill; focus moves programmatically so the SPA's route hash
 * (e.g. #/share/CODE) is never clobbered by the jump.
 */
export function SkipToContent() {
  const { t } = useI18n();
  return (
    <a
      href="#main-content"
      onClick={(e) => {
        // R70 UX sweep fix — the plain hash href used to CLOBBER the SPA's
        // route hash (on #/terms or #/share/CODE, jumping "to main" also
        // navigated back to the landing). preventDefault + programmatic
        // focus keeps the route hash intact and still moves focus+scroll.
        e.preventDefault();
        document.getElementById("main-content")?.focus();
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:inline-flex focus:h-11 focus:items-center focus:rounded-lg focus:bg-primary focus:px-4 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg focus:outline-2 focus:outline-offset-2 focus:outline-ring"
    >
      {t("a11y.skipToContent")}
    </a>
  );
}

export function TournamentHeader() {
  const { resolvedTheme, setTheme } = useTheme();
  const { t } = useI18n();

  return (
    <>
      <SkipToContent />
      <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <a href="/" className="flex items-center gap-2.5 rounded-lg font-semibold tracking-tight focus-visible:outline-2 focus-visible:outline-ring">
          <span className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
            <Dice5 className="size-5" aria-hidden />
          </span>
          <span className="text-base sm:text-lg">
            TableTop <span className="text-primary">Prime</span>
          </span>
        </a>

        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-muted-foreground sm:block" aria-hidden>
            {t("header.tagline")}
          </span>
          {/* R74 — the Help entry point lives in the header on every screen:
              new organizers reach the guide from wherever they got stuck.
              R93 — real /help route (crawlable, indexable). */}
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11 gap-1.5 px-2 text-muted-foreground hover:text-foreground sm:px-2.5"
            asChild
          >
            <a href="/help" aria-label={t("help.navAria")} data-testid="header-help">
              <LifeBuoy className="size-5" aria-hidden />
              <span className="hidden sm:inline">{t("help.nav")}</span>
            </a>
          </Button>
          <LanguageSwitcher />
          <Button
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label={t("header.toggleTheme")}
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
          >
            {/* CSS-driven icon swap — no hydration-sensitive mounted state */}
            <Sun className="hidden size-5 dark:block" aria-hidden />
            <Moon className="size-5 dark:hidden" aria-hidden />
          </Button>
        </div>
      </div>
      </header>
    </>
  );
}

export function TournamentFooter() {
  const { t } = useI18n();
  // R99 — the gate arrives via context from the server layout: the client
  // bundle never sees the FEEDBACK_EMAIL value, only this boolean.
  const feedbackEnabled = useFeedbackEnabled();
  return (
    <footer className="mt-auto border-t bg-muted/40 pb-[env(safe-area-inset-bottom)]">
      {/* Warm brand hairline — a quiet accent that echoes the primary token */}
      <div aria-hidden className="h-px w-full bg-gradient-to-r from-transparent via-primary/40 to-transparent" />

      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* Identity row: wordmark + engineering claim */}
        <div className="flex flex-col gap-2.5 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <Dice5 className="size-4" aria-hidden />
            </span>
            <p className="text-sm font-semibold tracking-tight">
              TableTop <span className="text-primary">Prime</span>
            </p>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="inline-block size-1.5 rounded-full bg-emerald-500" aria-hidden />
            {t("footer.features")}
          </p>
        </div>

        {/* About + technical credit: the Lüg monogram rides on a white chip so
            the navy/teal art keeps its contrast in both themes. */}
        <div className="flex flex-col gap-4 border-t border-border/60 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">{t("footer.about")}</p>
          <div className="flex shrink-0 items-center gap-2.5">
            <img
              src="/lug-logo.png"
              alt={t("footer.logoAlt")}
              width={256}
              height={256}
              loading="lazy"
              decoding="async"
              className="size-10 rounded-lg bg-white object-contain p-[3px] ring-1 ring-border/80"
            />
            <div className="leading-tight">
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                {t("footer.creditRole")}
              </p>
              <p className="text-xs font-semibold text-foreground">{t("footer.creditName")}</p>
            </div>
          </div>
        </div>

        {/* Legal row: © + Feedback/Help/Terms/Privacy anchors — R93: real
            routes so the crawlable documents are internally linked from every
            page; R95/R96: Feedback closes the loop; R97: first-party dialog →
            POST /api/feedback; R99: gate via context — the recipient
            (FEEDBACK_EMAIL) is server-only and ships in neither the HTML nor
            the JS bundle. Unset → hidden, no dead ends. */}
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-border/60 py-3 text-xs text-muted-foreground">
          {feedbackEnabled ? (
            <>
              <FeedbackDialog
                trigger={
                  <button
                    type="button"
                    className={LINK_CLASS}
                    data-testid="footer-feedback"
                    title={t("footer.feedback")}
                  >
                    <MessageSquarePlus className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
                    {t("footer.feedback")}
                  </button>
                }
              />
              <span className="text-muted-foreground/40" aria-hidden>
                ·
              </span>
            </>
          ) : null}
          <a href="/help" className={LINK_CLASS} data-testid="footer-help">
            {t("help.nav")}
          </a>
          <span className="text-muted-foreground/40" aria-hidden>
            ·
          </span>
          <LegalLinks />
        </div>
      </div>
    </footer>
  );
}
