"use client"

// PKG-002 (modern-web-guidance audit): Radix Checkbox → a real native
// <input type="checkbox">. The sr-only input keeps native toggling, keyboard
// and form semantics (id/htmlFor, aria-label, disabled all land on it); the
// sibling span paints the same shadcn visual (rounded square, white check on
// primary) driven by peer-* state selectors. The visual span carries
// data-state="checked"/"unchecked" so call-site data-[state=...] overrides
// keep working. No indeterminate state — no call site used it.

import * as React from "react"
import { CheckIcon } from "lucide-react"

import { cn } from "@/lib/utils"

function Checkbox({
  className,
  checked,
  onCheckedChange,
  disabled,
  ...props
}: Omit<React.ComponentProps<"input">, "type" | "onChange"> & {
  onCheckedChange?: (checked: boolean) => void
}) {
  return (
    <>
      <input
        type="checkbox"
        data-slot="checkbox-input"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onCheckedChange?.(e.target.checked)}
        {...props}
      />
      <span
        aria-hidden
        data-state={checked ? "checked" : "unchecked"}
        // Click proxy: spans don't toggle inputs by themselves (deliberately
        // NOT a <label> — some call sites already wrap rows in a label and
        // nested labels are invalid HTML). The bubbled input click returns
        // early so the proxy can't loop.
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("input")) return
          // element.click() (not a dispatched MouseEvent): activation
          // behavior only runs for the element.click() method, so the
          // input reliably toggles; the bubbled click early-returns above.
          ;(e.currentTarget.previousElementSibling as HTMLInputElement | null)?.click()
        }}
        className={cn(
          "flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-input bg-transparent shadow-xs transition-shadow outline-none peer-focus-visible:border-ring peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
          "data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground",
          "[&_svg]:pointer-events-none [&_svg]:opacity-0 data-[state=checked]:[&_svg]:opacity-100",
          className
        )}
      >
        <CheckIcon className="size-3.5" />
      </span>
    </>
  )
}

export { Checkbox }
