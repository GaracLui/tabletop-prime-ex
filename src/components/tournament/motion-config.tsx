"use client";

// R57 WCAG 2.3.3 — the CSS side of reduced-motion lives in globals.css (a
// global @media kill switch for animation/transition durations). Framer
// Motion animations don't read CSS, so this client provider passes the same
// signal into the motion tree: with reducedMotion="user" transforms and
// layout animations become instant for users who opt out, while opacity
// fades (which remain perceivable without movement) stay.
//
// Wrapping the whole app here means every <motion.*> consumer
// (command-center, event-workspace, player-history-dialog) inherits it
// without touching each call site.

import { MotionConfig } from "framer-motion";

export function AppMotionConfig({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
