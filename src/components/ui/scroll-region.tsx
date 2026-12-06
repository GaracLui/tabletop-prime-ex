import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * R107 — keyboard-scrollable region (Modern Web Guidance, responsive-table
 * guide): an overflow container without tabindex="0" cannot be scrolled with
 * the keyboard, and an unnamed scroll area is announced as nothing. This
 * primitive stamps the two attributes the guide mandates — tabIndex={0} and
 * role="region" — plus the accessible name, and adds the same visible focus
 * ring the rest of the design system uses (shadcn focus convention), so a
 * keyboard user can see WHICH region the arrow keys will scroll.
 *
 * Scope discipline (see R107 worklog): for Radix-managed containers
 * (DropdownMenuContent, TabsList, PopoverContent, DialogContent body) the
 * library's focus management already makes scrolling reachable, so those
 * stay unwrapped. This primitive is for page-flow data tables and long
 * lists that scroll on their own.
 *
 * The overflow classes stay on the CALL SITE (className passthrough) —
 * `scroll-slim`, `max-h-*` and rounding are per-surface decisions.
 */
export function ScrollRegion({
  className,
  label,
  children,
  ...props
}: React.ComponentProps<"div"> & { label: string }) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={label}
      className={cn(
        "outline-none focus-visible:border-ring focus-visible:ring-ring focus-visible:ring-[3px]",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
