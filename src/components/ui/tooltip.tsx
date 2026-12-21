"use client"

// UI-002 (modern-web-guidance audit): Radix Tooltip → CSS-only tooltip.
// A real wrapper span anchors the absolutely-positioned content; the trigger
// is its `peer/tt` sibling, so hover (peer-hover) and keyboard focus
// (peer-focus-visible) show the tooltip with a 200 ms entrance delay — the
// delayDuration Radix provided — and an instant exit. The guide's Rule 3
// (overlays that are not dialogs) is satisfied without any tooltip JS: no
// portal, no top layer, no Radix dependency. The trigger keeps an
// aria-describedby link to the content (Radix wired that implicitly).

import * as React from "react"
import { Slot } from "@radix-ui/react-slot"

import { cn } from "@/lib/utils"

const TooltipIdContext = React.createContext<string | undefined>(undefined)

// CSS-only tooltips have no provider state; kept for API parity. The
// delayDuration prop is accepted (and ignored) so the three call sites that
// pass it keep compiling — the CSS delay classes below bake in 200 ms.
function TooltipProvider({
  children,
}: {
  children?: React.ReactNode
  delayDuration?: number
}) {
  return <>{children}</>
}

function Tooltip({ children }: { children?: React.ReactNode }) {
  const id = React.useId()
  return (
    <TooltipIdContext.Provider value={id}>
      <span data-slot="tooltip" className="relative inline-flex">
        {children}
      </span>
    </TooltipIdContext.Provider>
  )
}

function TooltipTrigger({
  asChild,
  className,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean
}) {
  const id = React.useContext(TooltipIdContext)
  const Comp = asChild ? Slot : "button"
  return (
    <Comp
      data-slot="tooltip-trigger"
      aria-describedby={id}
      className={cn("peer/tt", className)}
      {...props}
    />
  )
}

function TooltipContent({
  className,
  children,
  sideOffset = 0,
  style,
  ...props
}: React.ComponentProps<"span"> & {
  sideOffset?: number
}) {
  const id = React.useContext(TooltipIdContext)
  return (
    <span
      role="tooltip"
      id={id}
      data-slot="tooltip-content"
      style={{
        ...style,
        // sideOffset joins the arrow clearance.
        marginBottom: sideOffset ? `${sideOffset + 4}px` : undefined,
      }}
      className={cn(
        "pointer-events-none invisible absolute bottom-full left-1/2 z-50 -translate-x-1/2 w-fit rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground text-balance opacity-0 scale-95 transition-[opacity,scale] duration-150 ease-out",
        "peer-hover/tt:visible peer-hover/tt:opacity-100 peer-hover/tt:scale-100 peer-hover/tt:delay-200",
        "peer-focus-visible/tt:visible peer-focus-visible/tt:opacity-100 peer-focus-visible/tt:scale-100 peer-focus-visible/tt:delay-200",
        className
      )}
      {...props}
    >
      {children}
      <span
        aria-hidden
        className="absolute top-full left-1/2 -translate-x-1/2 -translate-y-1/2 size-2.5 rotate-45 rounded-[2px] bg-primary"
      />
    </span>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
