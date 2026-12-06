"use client";

// R84 Lighthouse round — pre-paint hash store.
//
// page.tsx used to read location.hash in a mount effect: the SSR HTML and the
// first client render both showed the LANDING view, and only after hydration
// did the venue branch swap in. On a QR-scanned phone that flash is the
// single biggest layout shift Lighthouse could find (CLS culprit score 1.000
// on <main> — the entire landing/skeleton → venue swap). useSyncExternalStore
// is the React-blessed fix: hydration renders the server snapshot ("" —
// matches SSR, zero mismatch), then the client snapshot is applied
// synchronously BEFORE the browser paints, so the very first painted frame
// of /#/share/<CODE> is already the venue branch (its skeleton, then the
// prefetched payload — see the layout bootstrap).
//
// The store is trivially correct: hashchange is the only mutation source
// (page.tsx's onExit sets location.hash = ""), and snapshots are primitives,
// so React's referential check just works.

import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

export function subscribeHash(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  if (listeners.size === 1) window.addEventListener("hashchange", notify);
  return () => {
    listeners.delete(onStoreChange);
    if (listeners.size === 0) window.removeEventListener("hashchange", notify);
  };
}

export function getHashSnapshot(): string {
  return typeof window === "undefined" ? "" : window.location.hash;
}

export function getServerHash(): string {
  return "";
}

export function useHash(): string {
  return useSyncExternalStore(subscribeHash, getHashSnapshot, getServerHash);
}
