"use client";

// R102 — the client mirror of the server's TIER_ENFORCEMENT mode. The mode
// is decided ONLY in the server (src/lib/tier-config.ts) and handed down
// through this context from the layout — the client never reads the env
// itself, so there is nothing to inline into the JS chunks (the R96–R98
// leak lesson). "allow" (soft gate, pre-checkout default): over-cap adds
// succeed and the UI labels the roster honestly. "block": the R101 hard
// gate — forms disable, the server 403s as the real backstop.

import { createContext, useContext, type ReactNode } from "react";

export type TierMode = "allow" | "block";

const TierModeContext = createContext<TierMode>("allow");

export function TierModeProvider({ mode, children }: { mode: TierMode; children: ReactNode }) {
  return <TierModeContext.Provider value={mode}>{children}</TierModeContext.Provider>;
}

export function useTierMode(): TierMode {
  return useContext(TierModeContext);
}
