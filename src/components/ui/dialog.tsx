"use client"

// UI-002 / PKG-002 (modern-web-guidance audit): Radix Dialog → native
// <dialog> + showModal(). The browser provides top-layer rendering, focus
// containment, the inert page, Esc cancel and focus return to the invoker —
// per the "dialog" guide none of those are re-implemented here. The visual
// contract (classes, scroll body, pinned footer) is unchanged; entry/exit
// transitions moved from tw-animate data-[state] classes to the CSS in
// globals.css (@starting-style + allow-discrete + overlay, the
// animate-to-from-top-layer pattern).
//
// NOTE: <Dialog> renders no wrapper DOM (Radix Root rendered none either) —
// the closed <dialog> is already display:none via the UA stylesheet, so
// trigger/content siblings keep their exact layout positions.

import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { XIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  NativeDialogProvider,
  dismissOnClick,
  useNativeDialog,
  useNativeDialogElement,
} from "@/components/ui/dialog-core"

function Dialog({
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
  // Controlled when `open` is passed; trigger-only call sites stay
  // uncontrolled on internal state (Radix Root's exact contract).
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen)
  const open = openProp ?? internalOpen
  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      setInternalOpen(next)
      onOpenChange?.(next)
    },
    [onOpenChange],
  )
  const titleId = React.useId()
  const descriptionId = React.useId()
  const value = React.useMemo(
    () => ({ titleId, descriptionId, open, onOpenChange: handleOpenChange }),
    [titleId, descriptionId, open, handleOpenChange],
  )
  return <NativeDialogProvider value={value}>{children}</NativeDialogProvider>
}

function DialogTrigger({
  asChild,
  onClick,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean
}) {
  const ctx = useNativeDialog()
  const Comp = asChild ? Slot : "button"
  // type="button" always: through Slot it acts as the default (a child that
  // sets its own type wins), so trigger buttons never submit a form.
  return (
    <Comp
      data-slot="dialog-trigger"
      aria-haspopup="dialog"
      type="button"
      onClick={(e) => {
        onClick?.(e)
        if (!e.defaultPrevented) ctx?.onOpenChange?.(true)
      }}
      {...props}
    />
  )
}

// Radix Portal kept its export for API parity; the native dialog is already
// top-layer, so there is nothing to portal and children render in place.
function DialogPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>
}

// The ::backdrop pseudo-element replaces this node entirely (styled in
// globals.css); kept for API parity.
function DialogOverlay() {
  return null
}

// Radix Close kept its export: a plain button that closes the nearest dialog
// unless its own click handler called e.preventDefault().
function DialogClose({
  onClick,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      data-slot="dialog-close"
      onClick={(e) => dismissOnClick(e, onClick)}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  scrollBody = true,
  pinnedFooter,
  ...props
}: React.ComponentProps<"dialog"> & {
  showCloseButton?: boolean
  // When true (default), children render inside an internal scroll body so a
  // tall dialog scrolls INTERNALLY while the close button stays pinned to the
  // dialog frame (call sites keep their max-h + overflow classes; the inner
  // body is what actually scrolls). Opt out only for dialogs that manage
  // their own fixed-header + scrolling-list layout with negative margins —
  // the wrapper's overflow would clip those.
  scrollBody?: boolean
  // When set, this node renders OUTSIDE the scroll body as a pinned action
  // bar at the bottom of the dialog frame (border-t, always visible while
  // content scrolls). Move a dialog's DialogFooter here when its primary
  // action must stay reachable without scrolling to the bottom.
  pinnedFooter?: React.ReactNode
}) {
  const ctx = useNativeDialog()
  const { ref, onNativeClose, onPointerDown, onPointerUp } =
    useNativeDialogElement(
      ctx?.open ?? false,
      ctx?.onOpenChange,
      true, // light dismiss — matches Radix Dialog (outside click closes)
    )
  return (
    <dialog
      ref={ref}
      data-slot="dialog-content"
      aria-labelledby={ctx?.titleId}
      aria-describedby={ctx?.descriptionId}
      onClose={onNativeClose}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      className={cn(
        "bg-background open:flex w-full max-w-[calc(100%-2rem)] flex-col gap-4 rounded-lg border p-6 shadow-lg sm:max-w-lg",
        className
      )}
      {...props}
    >
      {scrollBody ? (
        <div
          data-slot="dialog-scroll-body"
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto scroll-slim"
        >
          {children}
        </div>
      ) : (
        children
      )}
      {pinnedFooter ? (
        <div
          data-slot="dialog-pinned-footer"
          className="shrink-0 border-t pt-4"
        >
          {pinnedFooter}
        </div>
      ) : null}
      {showCloseButton && (
        <DialogClose
          data-slot="dialog-close"
          className="ring-offset-background absolute top-3 right-3 z-20 flex size-8 items-center justify-center rounded-full border bg-background/95 p-1.5 shadow-sm backdrop-blur opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
        >
          <XIcon />
          <span className="sr-only">Close</span>
        </DialogClose>
      )}
    </dialog>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-start", className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<"h2">) {
  const ctx = useNativeDialog()
  return (
    <h2
      id={ctx?.titleId}
      data-slot="dialog-title"
      className={cn("text-lg leading-none font-semibold", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  const ctx = useNativeDialog()
  return (
    <p
      id={ctx?.descriptionId}
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
