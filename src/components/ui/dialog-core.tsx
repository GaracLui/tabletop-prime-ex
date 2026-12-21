"use client"

// UI-002 / PKG-002 (modern-web-guidance audit): shared native <dialog> core.
//
// dialog.tsx (light dismiss) and alert-dialog.tsx (Esc-only) ride the same
// mechanics from this internal module. The element is opened with
// showModal(), so the browser owns the top layer, focus containment, inert
// page and Esc handling — the "dialog" guide explicitly forbids hand-rolling
// role="dialog", aria-modal, a focus trap, `inert` toggling or an Esc
// handler, so none are added.
//
// React state stays the single source of truth:
//   open prop  →  sync effect  →  showModal() / close()
//   native close event (Esc cancel, closedby light dismiss, requestClose)
//              →  onOpenChange(false)  →  parent state
// Buttons that dismiss (DialogClose / AlertDialogAction / AlertDialogCancel)
// call the closest dialog's .close() and honor the same Radix-era contract:
// when the click handler calls e.preventDefault() the dialog stays open
// (used by organizer-access and landing-view to hold the dialog until the
// server answers).

import * as React from "react"

export type NativeDialogApi = {
  titleId: string
  descriptionId: string
  open: boolean
  onOpenChange?: (open: boolean) => void
}

const NativeDialogContext = React.createContext<NativeDialogApi | null>(null)

export function NativeDialogProvider({
  value,
  children,
}: {
  value: NativeDialogApi
  children: React.ReactNode
}) {
  return (
    <NativeDialogContext.Provider value={value}>
      {children}
    </NativeDialogContext.Provider>
  )
}

// Deliberately non-throwing: stray Title/Description outside a root still
// render (matching Radix's forgiving composition), just without wiring.
export function useNativeDialog(): NativeDialogApi | null {
  return React.useContext(NativeDialogContext)
}

function isOutsideContent(
  dialog: HTMLDialogElement,
  clientX: number,
  clientY: number,
) {
  // Test the pointer position, not event.target: the <dialog> is also the
  // target for its own padding and the gaps between children, so a target
  // check would close on those clicks (guide: light-dismiss fallback).
  const rect = dialog.getBoundingClientRect()
  return (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  )
}

/**
 * Bridges a controlled `open` prop onto a native <dialog> element.
 * `lightDismiss` mirrors Radix's Dialog-vs-AlertDialog split: Dialog closes on
 * backdrop clicks (closedby="any" where supported, plus the guide's pointer
 * fallback for browsers without `closedBy`, e.g. Safari), AlertDialog answers
 * close requests only.
 */
export function useNativeDialogElement(
  open: boolean,
  onOpenChange: ((open: boolean) => void) | undefined,
  lightDismiss: boolean,
) {
  const ref = React.useRef<HTMLDialogElement | null>(null)
  const pressedOutside = React.useRef(false)

  // Opt INTO light dismiss declaratively where the browser supports it
  // (`closedBy` IDL reflects support). Without it, the attribute is inert and
  // the pointer fallback below provides the same behavior.
  React.useEffect(() => {
    const dialog = ref.current
    if (dialog && lightDismiss) dialog.setAttribute("closedby", "any")
  }, [lightDismiss])

  // open prop  →  DOM. showModal() (never show()/the open attribute — guide).
  React.useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    else if (!open && dialog.open) dialog.close()
  }, [open])

  // Native close (Esc cancel, closedby light dismiss, fallback, requestClose)
  // reports back so the parent's state follows — no preventDefault, the
  // native close simply wins and state converges.
  const onNativeClose = React.useCallback(() => {
    onOpenChange?.(false)
  }, [onOpenChange])

  const onPointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLDialogElement>) => {
      if (!lightDismiss || "closedBy" in HTMLDialogElement.prototype) return
      pressedOutside.current = isOutsideContent(
        e.currentTarget,
        e.clientX,
        e.clientY,
      )
    },
    [lightDismiss],
  )

  // Require the press AND the release outside, so a text-selection drag that
  // ends on the backdrop does not dismiss (guide).
  const onPointerUp = React.useCallback(
    (e: React.PointerEvent<HTMLDialogElement>) => {
      if (!lightDismiss || "closedBy" in HTMLDialogElement.prototype) return
      if (
        pressedOutside.current &&
        isOutsideContent(e.currentTarget, e.clientX, e.clientY)
      ) {
        e.currentTarget.close()
      }
      pressedOutside.current = false
    },
    [lightDismiss],
  )

  return { ref, onNativeClose, onPointerDown, onPointerUp }
}

/** Composed click for dismiss buttons: run the user handler, then close the
 * nearest dialog unless it called e.preventDefault() (Radix-era contract). */
export function dismissOnClick(
  e: React.MouseEvent<HTMLButtonElement>,
  userOnClick: React.MouseEventHandler<HTMLButtonElement> | undefined,
) {
  userOnClick?.(e)
  if (!e.defaultPrevented) e.currentTarget.closest("dialog")?.close()
}
