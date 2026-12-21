// PKG-002 (modern-web-guidance audit): Radix Label → native <label>.
// Radix's Root rendered a <label> anyway; all call sites pass htmlFor
// explicitly, so the association is identical with zero JavaScript. Also
// usable from server components now that the client primitive is gone.
import * as React from "react"

import { cn } from "@/lib/utils"

function Label({
  className,
  ...props
}: React.ComponentProps<"label">) {
  return (
    <label
      data-slot="label"
      className={cn(
        "flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

export { Label }
