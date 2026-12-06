"use client";

// Dimension-stable skeleton loaders (audit U9 fix) — no more layout jumps.

import { Skeleton } from "@/components/ui/skeleton";

export function LandingSkeleton() {
  return (
    <div className="space-y-8" aria-hidden>
      <div className="space-y-3">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-12 w-full max-w-xl" />
        <Skeleton className="h-5 w-80" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="rounded-xl border bg-card p-6 space-y-4">
            <div className="flex justify-between">
              <Skeleton className="h-6 w-32" />
              <Skeleton className="h-6 w-16" />
            </div>
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function WorkspaceSkeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="rounded-xl border bg-card p-6 space-y-4">
        <div className="flex items-center gap-3">
          <Skeleton className="size-10 rounded-full" />
          <div className="space-y-2 flex-1">
            <Skeleton className="h-6 w-64 max-w-full" />
            <Skeleton className="h-4 w-40" />
          </div>
          <Skeleton className="h-8 w-20" />
        </div>
        <Skeleton className="h-2 w-full" />
      </div>
      <Skeleton className="h-10 w-full max-w-md" />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border bg-card p-6 space-y-3">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-24 w-full" />
        </div>
        <div className="rounded-xl border bg-card p-6 space-y-3">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-24 w-full" />
        </div>
      </div>
    </div>
  );
}

export function TableRowsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

/**
 * R76 perf pass — fallbacks for the lazily imported views in page.tsx.
 * Each mirrors the target view's real silhouette so the dynamic-chunk load
 * (usually well under a second on a warm connection) reads as continuity
 * rather than a blank flash. Rendered only while `next/dynamic` is fetching
 * a chunk; they are static markup, so no data can leak through them.
 */

/** Shape of the public venue screen: title band + tab strip + big table card.
 * R84: the wrapper reserves a venue-typical min-height so the footer (mt-auto)
 * already sits at its post-data position while the chunk loads — the
 * skeleton→content handoff stops pushing it around (Lighthouse's footer
 * shift culprit, 0.135 on the venue lab run). */
export function VenueSkeleton() {
  return (
    <div className="min-h-[60vh] space-y-6" aria-hidden>
      <div className="space-y-2">
        <Skeleton className="h-8 w-64 max-w-full" />
        <Skeleton className="h-5 w-40" />
      </div>
      <Skeleton className="h-10 w-full max-w-md" />
      <div className="rounded-xl border bg-card p-6 space-y-3">
        <Skeleton className="h-6 w-32" />
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    </div>
  );
}

/** Shape of the Help & FAQ view: heading + search field + guide card grid. */
export function HelpSkeleton() {
  return (
    <div className="space-y-8" aria-hidden>
      <div className="space-y-3">
        <Skeleton className="h-9 w-72 max-w-full" />
        <Skeleton className="h-5 w-full max-w-lg" />
      </div>
      <Skeleton className="h-11 w-full max-w-xl" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="rounded-xl border bg-card p-6 space-y-3">
            <Skeleton className="size-10 rounded-lg" />
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Shape of the legal documents: centered prose column. */
export function LegalSkeleton() {
  return (
    <div className="mx-auto max-w-3xl space-y-4 py-2" aria-hidden>
      <Skeleton className="h-9 w-56" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  );
}
