"use client";

// ARCH-002 client half — subscribe one EventSource per open event and
// translate `change` pushes into React Query cache invalidations, so
// standings, the judge queue and the round timer refresh the moment the
// server says "something changed" instead of at the next poll tick.
//
// Deliberately additive: the 30-second `refetchInterval` polling in
// use-tournament.ts stays untouched as the fallback for environments where
// the stream can't run (proxy buffering, serverless caps). Where SSE works,
// the fallback poll simply finds the cache already fresh.
//
// PROD-003 adds the venue half: `useVenueLive` rides the BY-CODE stream
// (api/events/by-code/[code]/stream) and invalidates the share payloads —
// the public screen and the player-journey dialog refresh the moment a
// score confirms, a round is paired or the publish toggle flips, instead of
// waiting out the 15 s heartbeat.

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

/** Query families that hang off one event's live data. */
const EVENT_QUERY_KEYS = (eventId: string) => [
  ["event", eventId],
  ["standings", eventId],
  ["judge-calls", eventId],
  ["staff", eventId],
  ["staff-names", eventId],
] as const;

/** One shared EventSource subscription: open `url`, invalidate `keys` on
 *  every `change` push, close on unmount/code change. */
function useChangeFeed(url: string | null, keys: readonly (readonly unknown[])[]): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!url || typeof window === "undefined" || typeof EventSource === "undefined") return;

    const source = new EventSource(url);

    const invalidate = () => {
      for (const queryKey of keys) {
        // Prefix matching: ["share-journey", code] also covers the open
        // ["share-journey", code, playerId] journey queries.
        void queryClient.invalidateQueries({ queryKey: [...queryKey] });
      }
    };

    source.addEventListener("change", invalidate);
    return () => {
      source.removeEventListener("change", invalidate);
      source.close();
    };
  }, [url, queryClient]);
}

export function useEventLive(eventId: string | null | undefined): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!eventId || typeof window === "undefined" || typeof EventSource === "undefined") return;

    const source = new EventSource(`/api/events/${eventId}/stream`);

    const invalidate = () => {
      for (const queryKey of EVENT_QUERY_KEYS(eventId)) {
        void queryClient.invalidateQueries({ queryKey: [...queryKey] });
      }
      // Notes threads are keyed by call id — a judge queue refresh usually
      // accompanies them, but invalidating the family here keeps an open
      // note panel honest without waiting for its own poll.
      void queryClient.invalidateQueries({ queryKey: ["judge-notes"] });
    };

    source.addEventListener("change", invalidate);
    return () => {
      source.removeEventListener("change", invalidate);
      source.close();
    };
  }, [eventId, queryClient]);
}

/** PROD-003 — venue-side live feed, keyed by the PUBLIC event code (the
 *  venue payload carries no internal ids). Refreshes the share screen and
 *  the journey dialog on every server-side change. */
export function useVenueLive(code: string | null | undefined): void {
  const url = code ? `/api/events/by-code/${encodeURIComponent(code)}/stream` : null;
  useChangeFeed(url, code ? ([["share", code], ["share-journey", code]] as const) : []);
}
