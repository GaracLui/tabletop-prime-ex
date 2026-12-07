"use client";

// Help & FAQ view (R74) — the new-user guide. Originally hash-routed at
// #/help (aliases #/faq, #/guide) for the one-Next-route sandbox; R93's SEO
// audit promoted it to the real /help route (src/app/help/page.tsx) so the
// guide + FAQ are indexable — the hash views stay for legacy links. Content
// lives in src/lib/help.ts (en + es voseo); this view adds:
// - a client-side search that filters both the guide and the FAQ live
//   (matches render pre-expanded — the standard docs pattern);
// - an accordion FAQ for browsing (shadcn Accordion, controlled);
// - a "try the demo" hand-off card, because the demo is the fastest teacher.
// Header/footer/landing links point here (chrome.tsx, landing-view.tsx).

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarPlus,
  LifeBuoy,
  Play,
  Scale,
  Search,
  SearchX,
  Share2,
  Users,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FeedbackDialog } from "@/components/tournament/feedback-dialog";
import { useFeedbackEnabled } from "@/components/tournament/feedback-gate";
import { helpContent, type FaqCategory, type FaqItem, type GuideIcon, type GuideStep } from "@/lib/help";
import { useI18n, type TKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const STEP_ICONS: Record<GuideIcon, LucideIcon> = {
  create: CalendarPlus,
  roster: Users,
  setup: Scale,
  rounds: Play,
  share: Share2,
};

const FOCUS_LINK =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** homeHref — where the back link and the demo hand-off go. Hash views use
 *  "#/"; the real /help route passes "/" so both are normal page URLs. */
// R102 — one row of the server-computed plans table (src/lib/tier-config.ts,
// pricingServer()). Shaped locally so this client file never imports the
// server-only module — the values arrive as props from /help's server
// component, nothing env-related rides in the bundle.
export type HelpPlanRow = {
  id: "free" | "tier1" | "tier2" | "tier3" | "max";
  price: { usd: number; label: string };
};

const PLAN_NAME_KEY: Record<HelpPlanRow["id"], TKey> = {
  free: "plans.freeName",
  tier1: "plans.tier1Name",
  tier2: "plans.tier2Name",
  tier3: "plans.tier3Name",
  max: "plans.maxName",
};
const PLAN_PERK_KEY: Record<HelpPlanRow["id"], TKey> = {
  free: "plans.freePerk",
  tier1: "plans.tier1Perk",
  tier2: "plans.tier2Perk",
  tier3: "plans.tier3Perk",
  max: "plans.maxPerk",
};

export function HelpView({ homeHref = "#/", plans }: { homeHref?: string; plans?: HelpPlanRow[] }) {
  const { t, lang } = useI18n();
  const content = helpContent[lang];

  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const searching = q.length > 0;

  // Browsing path: the user's own accordion state. Searching overrides it
  // with a pre-expanded flat list (see below) — no effect needed, the value
  // is derived at render time.
  const [openIds, setOpenIds] = useState<string[]>([]);

  // Addressable surfaces deserve honest titles (same pattern as legal docs).
  useEffect(() => {
    const prev = document.title;
    document.title = `${content.title} — TableTop Prime`;
    return () => {
      document.title = prev;
    };
  }, [content.title]);

  const visibleSteps = useMemo(
    () =>
      searching
        ? content.steps.filter((s) => `${s.title} ${s.body}`.toLowerCase().includes(q))
        : content.steps,
    [content.steps, q, searching]
  );

  const visibleCategories = useMemo<FaqCategory[]>(
    () =>
      content.categories
        .map((cat) => ({
          ...cat,
          items: searching
            ? cat.items.filter((item) => `${item.q} ${item.a.join(" ")}`.toLowerCase().includes(q))
            : cat.items,
        }))
        .filter((cat) => cat.items.length > 0),
    [content.categories, q, searching]
  );

  const faqMatches = visibleCategories.reduce((n, cat) => n + cat.items.length, 0);
  const matches = visibleSteps.length + faqMatches;
  const total = content.steps.reduce((n, s) => n + 1, 0) + content.categories.reduce((n, c) => n + c.items.length, 0);
  const noResults = searching && matches === 0;

  return (
    <article className="mx-auto w-full max-w-3xl" data-testid="help-root">
      <a
        href={homeHref}
        className="mb-4 inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t("legal.back")}
      </a>

      <Card>
        <CardContent className="space-y-8 p-6 sm:p-8">
          <header className="flex items-start gap-3">
            <span
              className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
              aria-hidden
            >
              <LifeBuoy className="size-6" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{content.title}</h1>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground sm:text-base">
                {content.intro}
              </p>
            </div>
          </header>

          {/* Live search — one box filters the guide and the FAQ together.
              R108 html guide — native <search> element (the landmark role
              is built into the element, no ARIA attribute needed). */}
          <search className="relative" data-testid="help-search">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("help.searchPlaceholder")}
              aria-label={t("help.searchAria")}
              className="min-h-11 bg-background ps-9 pe-10"
            />
            {query !== "" && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label={t("help.searchClear")}
                className={`absolute right-1.5 top-1/2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground ${FOCUS_LINK}`}
              >
                <X className="size-4" aria-hidden />
              </button>
            )}
            {searching && !noResults && (
              <p className="mt-2 text-xs text-muted-foreground" data-testid="help-results" aria-live="polite">
                {t("help.resultsFound", { count: matches, total, query: query.trim() })}
              </p>
            )}
          </search>

          {noResults ? (
            <div
              className="rounded-xl border border-dashed p-6 text-center"
              data-testid="help-empty"
            >
              <SearchX className="mx-auto size-8 text-muted-foreground/70" aria-hidden />
              <p className="mt-3 text-sm font-semibold">{t("help.noResultsTitle", { query: query.trim() })}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t("help.noResultsHint")}</p>
              <button
                type="button"
                onClick={() => setQuery("")}
                className={`mt-4 inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground ${FOCUS_LINK}`}
              >
                {t("help.searchClear")}
              </button>
            </div>
          ) : (
            <>
              {/* Getting started — five steps, the spine of the page. */}
              <section aria-labelledby="help-guide-heading" data-testid="help-guide">
                <h2 id="help-guide-heading" className="text-lg font-semibold tracking-tight">
                  {t("help.guideHeading")}
                </h2>
                <p className="mt-0.5 text-sm text-muted-foreground">{content.guideSub}</p>
                <ol className="mt-4 grid gap-3 sm:grid-cols-2">
                  {visibleSteps.map((step) => (
                    // Original position keeps step numbers honest while a
                    // search filters the list (Step 3 stays Step 3).
                    <GuideStepCard key={step.icon} step={step} index={content.steps.indexOf(step) + 1} />
                  ))}
                </ol>
              </section>

              {/* Plans & pricing (R102) — only on /help, where the server
                  passes the env-driven prices. Honest posture: Free is live
                  today; paid tiers are coming-soon rows, no buy buttons. */}
              {plans && (
                <section aria-labelledby="help-plans-heading" data-testid="plans-section" id="plans" className="scroll-mt-20">
                  <h2 id="help-plans-heading" className="text-lg font-semibold tracking-tight">
                    {t("plans.title")}
                  </h2>
                  <p className="mt-0.5 text-sm text-muted-foreground">{t("plans.intro")}</p>
                  <ul className="mt-4 grid gap-2">
                    {plans.map((plan) => (
                      <li
                        key={plan.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3"
                      >
                        <div className="min-w-0">
                          <p className="flex items-center gap-2 text-sm font-semibold">
                            {t(PLAN_NAME_KEY[plan.id])}
                            {plan.id === "free" ? (
                              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                                {t("plans.liveBadge")}
                              </span>
                            ) : (
                              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                                {t("plans.soonBadge")}
                              </span>
                            )}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{t(PLAN_PERK_KEY[plan.id])}</p>
                        </div>
                        <p
                          className={cn(
                            "shrink-0 font-mono text-sm font-semibold tabular-nums",
                            plan.id === "free" ? "text-primary" : "text-foreground"
                          )}
                          aria-label={`${plan.price.label} USD`}
                        >
                          {plan.price.label}
                        </p>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-muted-foreground">{t("plans.note")}</p>
                </section>
              )}

              {/* FAQ — accordion while browsing, pre-expanded while searching. */}
              <section aria-labelledby="help-faq-heading" data-testid="help-faq">
                <h2 id="help-faq-heading" className="text-lg font-semibold tracking-tight">
                  {t("help.faqHeading")}
                </h2>
                <p className="mt-0.5 text-sm text-muted-foreground">{content.faqSub}</p>

                <div className="mt-4 space-y-6">
                  {visibleCategories.map((cat) => (
                    <div key={cat.id}>
                      <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                        {cat.title}
                      </h3>
                      {searching ? (
                        <ul className="mt-2 divide-y rounded-xl border">
                          {cat.items.map((item) => (
                            <li key={item.q} className="p-4">
                              <FaqBody item={item} headingId={faqHeadingId(cat.id, item.q)} />
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <Accordion
                          type="multiple"
                          value={openIds}
                          onValueChange={setOpenIds}
                          className="mt-2"
                        >
                          {cat.items.map((item) => {
                            const id = faqHeadingId(cat.id, item.q);
                            return (
                              <AccordionItem key={id} value={id}>
                                <AccordionTrigger className="min-h-11 py-3 text-start text-sm font-medium sm:text-[15px]">
                                  {item.q}
                                </AccordionTrigger>
                                <AccordionContent className="pb-4">
                                  <FaqBody item={item} headingId={id} plain />
                                </AccordionContent>
                              </AccordionItem>
                            );
                          })}
                        </Accordion>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}

          {/* The demo is the fastest teacher — hand the reader over. */}
          <aside
            className="rounded-xl border border-primary/25 bg-primary/5 p-4 sm:p-5"
            aria-label={t("help.stillStuckTitle")}
            data-testid="help-still-stuck"
          >
            <div className="flex items-start gap-3">
              <span
                className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
                aria-hidden
              >
                <LifeBuoy className="size-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold sm:text-base">{t("help.stillStuckTitle")}</h2>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t("help.stillStuckBody")}</p>
                <a
                  href={homeHref}
                  className={`mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 ${FOCUS_LINK}`}
                >
                  {t("help.stillStuckAction")}
                  <ArrowRight className="size-4" aria-hidden />
                </a>
                {/* R95 — the loop-closer: the people who read the guide to the
                    end are exactly the ones with opinions worth hearing.
                    R97 — first-party dialog; renders only when the operator
                    has configured FEEDBACK_EMAIL (R99: gate via context,
                    the address itself never reaches the client). */}
                {useFeedbackEnabled() ? (
                  <FeedbackDialog
                    trigger={
                      <button
                        type="button"
                        data-testid="help-feedback"
                        className={`mt-2 inline-flex min-h-11 items-center rounded-lg px-4 text-sm text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline ${FOCUS_LINK}`}
                      >
                        {t("help.feedbackLink")}
                      </button>
                    }
                  />
                ) : null}
              </div>
            </div>
          </aside>
        </CardContent>
      </Card>
    </article>
  );
}

/** Stable per-question heading id (driven by the question text, which is
 *  unique per category in the content module). */
function faqHeadingId(categoryId: string, question: string): string {
  return `faq-${categoryId}-${question.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;
}

/** Question + answer paragraphs. In the accordion the trigger is the heading,
 *  so the body renders paragraphs only; in search mode the question itself
 *  becomes a real <h3> for structure and scanning. */
function FaqBody({ item, headingId, plain = false }: { item: FaqItem; headingId: string; plain?: boolean }) {
  return (
    <div>
      {plain ? null : (
        <h4 id={headingId} className="text-sm font-semibold sm:text-[15px]">
          {item.q}
        </h4>
      )}
      <div className={plain ? "space-y-2" : "mt-1 space-y-2"}>
        {item.a.map((paragraph) => (
          <p key={paragraph.slice(0, 32)} className="text-sm leading-relaxed text-muted-foreground">
            {paragraph}
          </p>
        ))}
      </div>
    </div>
  );
}

function GuideStepCard({ step, index }: { step: GuideStep; index: number }) {
  const { t } = useI18n();
  const Icon = STEP_ICONS[step.icon];
  return (
    <li className="rounded-xl border bg-card/60 p-4">
      <div className="flex items-center gap-2.5">
        <span
          className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
          aria-hidden
        >
          <Icon className="size-5" />
        </span>
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
          {t("help.stepLabel", { n: index })}
        </p>
      </div>
      <h3 className="mt-2.5 text-sm font-semibold sm:text-base">{step.title}</h3>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
    </li>
  );
}
