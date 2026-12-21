// PKG-002 (modern-web-guidance audit): Radix Progress → native <progress>.
// The R111 `accent-color: var(--primary)` root rule + the appearance:none
// track/value rules in globals.css paint the same amber-on-tint bar; the
// element keeps its implicit progressbar role and value/max semantics.
import * as React from "react"

import { cn } from "@/lib/utils"

function Progress({
  className,
  value,
  max = 100,
  ...props
}: React.ComponentProps<"progress">) {
  return (
    <progress
      data-slot="progress"
      value={value}
      max={max}
      className={cn(
        "bg-primary/20 relative h-2 w-full overflow-hidden rounded-full border-0",
        className
      )}
      {...props}
    />
  )
}

export { Progress }
