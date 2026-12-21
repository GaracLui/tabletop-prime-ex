"use client"

// UI-002 / PKG-002 (modern-web-guidance audit): Radix Popover → native
// popover attribute (top layer, automatic light dismiss and Esc built in)
// positioned with CSS anchor positioning. The trigger declares itself the
// anchor (inline `anchor-name`); the content binds via `position-anchor` and
// a `position-area` mapping of the old Radix `align` prop, with
// position-try-fallbacks handling viewport-edge collisions. Popover has been
// Baseline since 2025-01; in a browser without anchor support the popover
// still opens (viewport-centered UA position) — a graceful degradation.
//
// Controlled flow: trigger uses native popovertarget="toggle" (no React
// roundtrip on click); the `toggle` event reports native opens/closes back
// through onOpenChange, and the sync effect mirrors programmatic `open` prop
// changes onto showPopover()/hidePopover().

import * as React from "react"
import { Slot } from "@radix-ui/react-slot"

import { cn } from "@/lib/utils"

type PopoverContextValue = {
  anchorName: string
  contentId: string
  open: boolean
  onOpenChange?: (open: boolean) => void
}

const PopoverContext = React.createContext<PopoverContextValue | null>(null)

function Popover({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  children,
}: {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  children?: React.ReactNode
}) {
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen)
  const open = openProp ?? internalOpen
  // useId is SSR-stable; only its punctuation is stripped to satisfy the
  // dashed-ident grammar of anchor-name.
  const anchorName = React.useId().replace(/[^a-zA-Z0-9]/g, "")
  const contentId = React.useId()
  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      setInternalOpen(next)
      onOpenChange?.(next)
    },
    [onOpenChange],
  )
  const value = React.useMemo(
    () => ({ anchorName, contentId, open, onOpenChange: handleOpenChange }),
    [anchorName, contentId, open, handleOpenChange],
  )
  return <PopoverContext.Provider value={value}>{children}</PopoverContext.Provider>
}

function PopoverTrigger({
  asChild,
  onClick,
  style,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean
}) {
  const ctx = React.useContext(PopoverContext)
  const Comp = asChild ? Slot : "button"
  // React 19 knows the camelCase invoker props and renders them as the
  // lowercase popovertarget / popovertargetaction attributes.
  const invokerProps = {
    popoverTarget: ctx?.contentId,
    popoverTargetAction: "toggle",
  } as React.ComponentProps<"button">
  return (
    <Comp
      data-slot="popover-trigger"
      {...invokerProps}
      aria-haspopup="dialog"
      aria-expanded={ctx?.open}
      style={{
        ...style,
        anchorName: `--${ctx?.anchorName ?? "popover-anchor"}`,
      } as React.CSSProperties}
      {...props}
    />
  )
}

// Radix Anchor has no native counterpart (the trigger is the implicit
// anchor); kept as a no-op for API parity.
function PopoverAnchor(props: React.ComponentProps<"div">) {
  return <div data-slot="popover-anchor" {...props} />
}

// Radix align → anchor grid: `block-end center` is the cell exactly below
// the anchor (its inline extent = the anchor's width), and justify-self pins
// the box to the matching cell edge — start/start-flush, center/centered on
// the anchor, end/end-flush. That reproduces the Radix align contract
// exactly (span-* keywords and inline-* single keywords do NOT: they select
// diagonal or center-spanned cells instead). Flips at viewport edges via
// position-try-fallbacks.
const JUSTIFY_BY_ALIGN: Record<string, string> = {
  start: "start",
  center: "normal", // position-area's default: centered on the anchor
  end: "end",
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  style,
  ...props
}: React.ComponentProps<"div"> & {
  align?: "start" | "center" | "end"
  sideOffset?: number
}) {
  const ctx = React.useContext(PopoverContext)
  const ref = React.useRef<HTMLDivElement | null>(null)
  const open = ctx?.open ?? false
  const onOpenChange = ctx?.onOpenChange

  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const isOpen = el.matches(":popover-open")
    if (open && !isOpen) el.showPopover()
    else if (!open && isOpen) el.hidePopover()
  }, [open])

  // Native toggles (popovertarget click, light dismiss, Esc) report back so
  // the controlled prop follows; no-op when the state is already in sync.
  React.useEffect(() => {
    const el = ref.current
    if (!el || !onOpenChange) return
    const onToggle = (e: Event) => {
      onOpenChange((e as { newState?: string }).newState === "open")
    }
    el.addEventListener("toggle", onToggle)
    return () => el.removeEventListener("toggle", onToggle)
  }, [onOpenChange])

  return (
    <div
      ref={ref}
      id={ctx?.contentId}
      popover="auto"
      data-slot="popover-content"
      style={{
        ...style,
        positionAnchor: `--${ctx?.anchorName ?? "popover-anchor"}`,
        "--pop-justify": JUSTIFY_BY_ALIGN[align] ?? JUSTIFY_BY_ALIGN.center,
        "--pop-offset": `${sideOffset}px`,
      } as React.CSSProperties}
      className={cn(
        "bg-popover text-popover-foreground w-72 rounded-md border p-4 shadow-md outline-hidden",
        className
      )}
      {...props}
    />
  )
}

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor }
