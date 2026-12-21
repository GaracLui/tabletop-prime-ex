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
