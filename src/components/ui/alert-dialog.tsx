"use client"

// UI-002 / PKG-002 (modern-web-guidance audit): Radix AlertDialog → native
// <dialog> + showModal(). Same core as dialog.tsx but with the AlertDialog
// dismissal contract: NO light dismiss (outside clicks are ignored — Radix
// AlertDialog behavior), Esc / close requests still work, and Action/Cancel
// honor e.preventDefault() from their click handlers (organizer-access and
// landing-view hold the dialog open until the server answers).

import * as React from "react"
import { Slot } from "@radix-ui/react-slot"

import { cn } from "@/lib/utils"
import { buttonVariants } from "@/components/ui/button"
import {
  NativeDialogProvider,
  dismissOnClick,
  useNativeDialog,
  useNativeDialogElement,
} from "@/components/ui/dialog-core"

function AlertDialog({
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

function AlertDialogTrigger({
  asChild,
  onClick,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean
}) {
  const ctx = useNativeDialog()
  const Comp = asChild ? Slot : "button"
  return (
    <Comp
      data-slot="alert-dialog-trigger"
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

// Portal/Overlay kept as API-parity exports: the native dialog is top-layer
// and its ::backdrop is styled in globals.css.
function AlertDialogPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>
}

function AlertDialogOverlay() {
  return null
}

function AlertDialogContent({
  className,
  ...props
}: React.ComponentProps<"dialog">) {
  const ctx = useNativeDialog()
  const { ref, onNativeClose } = useNativeDialogElement(
    ctx?.open ?? false,
    ctx?.onOpenChange,
    false, // no light dismiss — Radix AlertDialog ignores outside clicks
  )
  return (
    <dialog
      ref={ref}
      data-slot="alert-dialog-content"
      aria-labelledby={ctx?.titleId}
      aria-describedby={ctx?.descriptionId}
      onClose={onNativeClose}
      className={cn(
        "bg-background open:grid w-full max-w-[calc(100%-2rem)] gap-4 rounded-lg border p-6 shadow-lg sm:max-w-lg",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-start", className)}
      {...props}
    />
  )
}

function AlertDialogFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<"h2">) {
  const ctx = useNativeDialog()
  return (
    <h2
      id={ctx?.titleId}
      data-slot="alert-dialog-title"
      className={cn("text-lg font-semibold", className)}
      {...props}
    />
  )
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  const ctx = useNativeDialog()
  return (
    <p
      id={ctx?.descriptionId}
      data-slot="alert-dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

function AlertDialogAction({
  className,
  onClick,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      data-slot="alert-dialog-action"
      className={cn(buttonVariants(), className)}
      onClick={(e) => dismissOnClick(e, onClick)}
      {...props}
    />
  )
}

function AlertDialogCancel({
  className,
  onClick,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      data-slot="alert-dialog-cancel"
      className={cn(buttonVariants({ variant: "outline" }), className)}
      onClick={(e) => dismissOnClick(e, onClick)}
      {...props}
    />
  )
}

export {
  AlertDialog,
  AlertDialogPortal,
  AlertDialogOverlay,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
}
