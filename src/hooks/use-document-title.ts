"use client";

import { useEffect } from "react";

/**
 * R70 UX sweep — hash-routed views never updated the browser tab title
 * (only the legal docs did), so every workspace and venue screen sat under
 * a generic "TableTop Prime — Tournament Manager" tab. This hook keeps
 * document.title in sync with the visible view and RESTORES the previous
 * title on unmount / input change, so backing out to the landing always
 * leaves the layout default behind. A null input (data still loading) is a
 * no-op — the hook never clobbers the title with a placeholder.
 */
export function useDocumentTitle(title: string | null): void {
  useEffect(() => {
    if (title === null) return;
    const prev = document.title;
    document.title = title;
    return () => {
      document.title = prev;
    };
  }, [title]);
}
