"use client";

// Root single-page app: landing ↔ event workspace ↔ public venue screen,
// sticky footer included. (Sandbox constraint: one route — view switching is
// hash-routed client-side; the venue screen lives at /#/share/<CODE> so it
// can be opened in a new tab, scanned from a QR, and reloaded independently.
// ARCH-003: the organizer workspace is hash-routed too — /#/event/<id>
// deep-links to an open workspace, ?tab=<name> pins a specific tab, reload
// and back/forward both behave, and the URL can be shared/pasted directly.)
//
// R76 performance pass — the four non-landing views are lazily imported via
// next/dynamic. Previously every visitor (a player scanning the QR poster,
// someone opening #/help) downloaded the ENTIRE app in one chunk: the full
// organizer workspace (rounds + standings + players + judge-calls + scoring,
// ~8,000 lines and the drag-and-drop kit), the 2,600-line venue screen, help
// and legal. Now the first paint ships only the landing view; each other
// view streams in as its own chunk the first time its hash/state appears,
// behind a silhouette-matching skeleton (skeletons.tsx) so the handoff reads
// as continuity. LandingView stays static — it IS the first paint.

import { useEffect, useLayoutEffect } from "react";
import nextDynamic from "next/dynamic";
import { TournamentHeader, TournamentFooter, SkipToContent } from "@/components/tournament/chrome";
import { LandingView } from "@/components/tournament/landing-view";
import { WorkspaceSkeleton, VenueSkeleton, HelpSkeleton, LegalSkeleton } from "@/components/tournament/skeletons";
import { useHash } from "@/lib/hash-store";
import { pingUsage } from "@/lib/usage-client";
import { useI18n } from "@/lib/i18n";
import type { LegalKind } from "@/lib/legal";

const EventWorkspace = nextDynamic(
  () => import("@/components/tournament/event-workspace").then((m) => m.EventWorkspace),
  { ssr: false, loading: () => <WorkspaceSkeleton /> }
);

const ShareView = nextDynamic(
  () => import("@/components/tournament/share-view").then((m) => m.ShareView),
  { ssr: false, loading: () => <VenueSkeleton /> }
);

const HelpView = nextDynamic(() => import("@/components/tournament/help-view").then((m) => m.HelpView), {
  ssr: false,
  loading: () => <HelpSkeleton />,
});

const LegalDocView = nextDynamic(
  () => import("@/components/tournament/legal-view").then((m) => m.LegalDocView),
  { ssr: false, loading: () => <LegalSkeleton /> }
);

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export default function Home() {
  // ARCH-003 — the open workspace is hash-addressed (was: plain useState, so
  // a reload or a shared link always fell back to the landing). The hash is
  // the single source of truth; opening/closing an event just sets it.
  // #/event/<eventId>         → open the organizer workspace
  //   ?tab=<name>             → deep-link a specific tab (rounds/scoring/
  //                             standings/players/judges); unknown values
  //                             honestly fall back to "rounds"
  const { lang } = useI18n();
  // R84: hash through useSyncExternalStore (src/lib/hash-store.ts) — the
  // client snapshot lands in React's first post-hydration flush, so the venue
  // branch replaces the SSR'd landing within one commit. The pre-paint piece
  // (the landing never PAINTS) is the data-boot-venue gate below: React's
  // hydration store switch runs in a passive effect, i.e. after the first
  // paint, so the gate is what actually keeps the landing chrome unpainted.
  const hash = useHash();

  // The venue screen is hash-routed at /#/share/<CODE>; query params:
  //  ?t=<n>    deep-links to a specific table (the QR printed on that
  //            table's slip) so the screen highlights "your table" the
  //            moment someone scans it.
  //  ?round=<n> deep-links to a past round's recap — the results ticker
  //            opens pre-filtered to that round (an explicit link wins over
  //            the device's stored round preference; an unknown round
  //            honestly falls back to "All" on the venue side).
  //  ?embed=1  embed mode — the compact, chrome-free variant meant for
  //            <iframe> embedding on a club website (no TV/print/manager
  //            controls; the honest live data stays identical).
  const shareMatch = /^#\/share\/([A-Z0-9]{4,10})(\?.*)?$/i.exec(hash);
  const shareCode = shareMatch?.[1]?.toUpperCase() ?? null;
  // Legal document views (round 55): #/terms and #/privacy give the footer's
  // legal links real, shareable URLs within the single-route sandbox — the
  // venue screen already uses hash routing for exactly this reason. (For
  // classic crawlers a production deployment can promote these to real
  // /terms + /privacy routes with sitemap entries; content already lives in
  // one typed module, src/lib/legal.ts.)
  // Help & FAQ (round 74): #/help with #/faq and #/guide as friendly
  // aliases — all three land on the same searchable guide + Q&A view so
  // old links and muscle memory keep working.
  const helpMatch = /^#\/(help|faq|guide)\/?$/.exec(hash);
  const legalMatch = /^#\/(terms|privacy)\/?$/.exec(hash);
  const legalKind: LegalKind | null = legalMatch ? (legalMatch[1] as LegalKind) : null;
  // Organizer workspace route (ARCH-003): #/event/<id> with an optional
  // ?tab= deep link. Same shape as the share route — route, then query.
  const eventMatch = /^#\/event\/([A-Za-z0-9][A-Za-z0-9_-]{3,40})(\?.*)?$/.exec(hash);
  const openEventId = eventMatch?.[1] ?? null;
  const eventQuery = new URLSearchParams(eventMatch?.[2]?.slice(1) ?? "");
  const initialTab = eventQuery.get("tab");
  const shareQuery = new URLSearchParams(shareMatch?.[2]?.slice(1) ?? "");
  const tParam = shareQuery.get("t");
  const highlightTable = tParam !== null && /^\d{1,3}$/.test(tParam) ? Number(tParam) : null;
  const roundParamRaw = shareQuery.get("round");
  // Rounds are 1-based; anything else (0, junk, negative) is simply absent.
  const roundParam = roundParamRaw !== null && /^\d{1,2}$/.test(roundParamRaw) && Number(roundParamRaw) > 0 ? Number(roundParamRaw) : null;
  const embedMode = shareQuery.get("embed") === "1";

  // R84 paint gate: the layout bootstrap set data-boot-venue pre-paint so the
  // SSR'd landing chrome of a venue URL never paints (globals.css). Lift the
  // gate in a layout effect so the venue branch's FIRST frame is the painted
  // one — visibility flips back on before the browser renders this commit.
  // useLayoutEffect is client-only here (the gate attribute only ever exists
  // client-side), hence the SSR-safe alias.
  useIsoLayoutEffect(() => {
    if (shareCode) document.documentElement.removeAttribute("data-boot-venue");
  }, [shareCode]);

  // R87 usage pings — cookieless, fire-and-forget, once per page load.
  // app_open counts every SPA load; share_open counts loads that open a venue
  // screen (the QR/share funnel's top). No storage involved, failures silent.
  // The `once` keys keep the pings one-per-load even with lang in the deps
  // (a language change never re-fires a page-load counter).
  useEffect(() => {
    pingUsage("app_open", { lang, once: "app_open" });
  }, [lang]);
  useEffect(() => {
    if (shareCode) pingUsage("share_open", { lang, once: `share_open:${shareCode}` });
  }, [shareCode, lang]);

  // R81 speed pass — chunk warm-up. After the current view has painted and the
  // browser goes idle, silently import the lazily-routed view chunks (the same
  // module specifiers next/dynamic registered, so webpack dedupes the request).
  // The first open-an-event / scan-a-QR / open-help navigation then swaps views
  // with zero chunk fetch instead of a one-to-two second waterfall on mobile.
  // Guardrails: skipped for Data-Saver users (respect the byte budget), and
  // skipped while a venue screen is open — a QR visitor's bandwidth belongs to
  // the venue chunk, not to views it will never navigate to.
  useEffect(() => {
    if (shareCode) return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    const warm = () => {
      void import("@/components/tournament/event-workspace").catch(() => {});
      void import("@/components/tournament/share-view").catch(() => {});
      void import("@/components/tournament/help-view").catch(() => {});
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warm, 2500);
    return () => window.clearTimeout(id);
  }, [shareCode]);

  if (shareCode) {
    return (
      <div className="flex min-h-screen flex-col">
        {/* R70 UX sweep — the venue screen gets the same skip link as every
            other view (WCAG 2.4.1 parity; hands focus to main without
            touching the share hash). */}
        <SkipToContent />
        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
          <ShareView
            code={shareCode}
            highlightTable={highlightTable}
            roundParam={roundParam}
            embed={embedMode}
            onExit={() => {
              // hashchange drives the store — clearing the hash is the whole
              // exit; no extra state to reset.
              window.location.hash = "";
            }}
          />
        </main>
        {/* Embed mode is the chrome-free variant for club-site iframes — the
            full site footer (about, credit, legal rows) stays out of it. */}
        {!embedMode && <TournamentFooter />}
      </div>
    );
  }

  if (helpMatch) {
    return (
      <div className="flex min-h-screen flex-col">
        <TournamentHeader />
        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
          <HelpView />
        </main>
        <TournamentFooter />
      </div>
    );
  }

  if (legalKind) {
    return (
      <div className="flex min-h-screen flex-col">
        <TournamentHeader />
        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
          <LegalDocView kind={legalKind} />
        </main>
        <TournamentFooter />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      <TournamentHeader />
      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {openEventId ? (
          <EventWorkspace
            key={openEventId}
            eventId={openEventId}
            initialTab={initialTab}
            onTabChange={(tab) => {
              // Mirror tab switches into the URL without spamming the back
              // stack — history-replace keeps the deep link honest while
              // Back still exits the workspace (the #/event entry). The
              // hashstore re-reads location.hash on the next hashchange, so
              // no extra notification is needed here.
              history.replaceState(null, "", `#/event/${openEventId}?tab=${tab}`);
            }}
            onBack={() => {
              // hashchange drives the store — clearing the hash is the whole
              // exit (same contract as the venue screen's onExit).
              window.location.hash = "";
            }}
          />
        ) : (
          <LandingView
            onOpenEvent={(id) => {
              window.location.hash = `#/event/${id}`;
            }}
          />
        )}
      </main>
      <TournamentFooter />
    </div>
  );
}
