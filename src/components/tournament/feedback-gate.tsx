"use client";

// R99 — the feedback gate's client half. The layout (a server component)
// evaluates the server-only FEEDBACK_EMAIL check and feeds the boolean down
// through this context, so the client bundle learns "feedback is available"
// without ever seeing the recipient address. (The R97 NEXT_PUBLIC_ design
// inlined the literal address into a /_next/static chunk — found by the
// operator, fixed in R99.)

import { createContext, useContext, type ReactNode } from "react";

// Fail-closed default: no provider above → no feedback affordance, never a
// dead end (the R96 contract).
const FeedbackGateContext = createContext(false);

export function FeedbackGateProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  return <FeedbackGateContext.Provider value={enabled}>{children}</FeedbackGateContext.Provider>;
}

export function useFeedbackEnabled(): boolean {
  return useContext(FeedbackGateContext);
}
