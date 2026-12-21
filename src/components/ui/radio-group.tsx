"use client"

// PKG-002 (modern-web-guidance audit): Radix RadioGroup → native
// <input type="radio">s. The group generates a shared name (useId) so the
// browser owns exclusivity and arrow-key roving; value/onValueChange stay
// bridged for the controlled call sites. The R111 root `accent-color` paints
// the amber dot; native appearance is kept (the guide's accent-color pattern
// for radios).
import * as React from "react"

import { cn } from "@/lib/utils"

type RadioGroupContextValue = {
  name: string
  value?: string
  onValueChange?: (value: string) => void
}

const RadioGroupContext = React.createContext<RadioGroupContextValue | null>(
  null,
)

function RadioGroup({
  className,
  value,
  onValueChange,
  ...props
}: React.ComponentProps<"div"> & {
  value?: string
  onValueChange?: (value: string) => void
}) {
  const name = React.useId()
  const ctx = React.useMemo(
    () => ({ name, value, onValueChange }),
    [name, value, onValueChange],
  )
  return (
    <RadioGroupContext.Provider value={ctx}>
      <div
        role="radiogroup"
        data-slot="radio-group"
        className={cn("grid gap-3", className)}
        {...props}
      />
    </RadioGroupContext.Provider>
  )
}

function RadioGroupItem({
  className,
  value,
  ...props
}: Omit<React.ComponentProps<"input">, "type" | "onChange"> & {
  value: string
}) {
  const ctx = React.useContext(RadioGroupContext)
  return (
    <input
      type="radio"
      data-slot="radio-group-item"
      name={ctx?.name}
      value={value}
      checked={ctx?.value === undefined ? undefined : ctx.value === value}
      onChange={() => ctx?.onValueChange?.(value)}
      className={cn(
        "aspect-square size-4 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

export { RadioGroup, RadioGroupItem }
