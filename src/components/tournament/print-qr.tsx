"use client";

// Shared print-QR kit (round 46): everything the paper surfaces (table slips,
// BYE slips, event posters) need to render scan-to-view QRs and let the
// organizer choose WHICH LANGUAGE a scanned code opens the venue in.
//
// Two rendering layers live here:
// - useQrDataUrl(): the async generation hook (cancellable, null until the
//   data URL lands or on failure). Paper components that must coordinate
//   SEVERAL codes (the slips' "both" mode waits for its pair) use this.
// - PrintQr(): the fixed-size leaf built on the hook — pulsing placeholder
//   at the SAME className while generating so the paper layout never jumps,
//   hidden on print if generation fails (posters use it standalone).
//
// The language choice ("ui" = ride the device's current UI language, "en"/"es"
// = pin one, "both" = print one QR per language) is device-persisted per
// paper kind — kiosk organizers stop re-choosing it every round.

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Check } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type QrLang = "ui" | "en" | "es" | "both";

export function loadQrLangPref(key: string): QrLang {
  try {
    const raw = localStorage.getItem(key);
    return raw === "en" || raw === "es" || raw === "both" ? raw : "ui";
  } catch {
    return "ui";
  }
}

export function persistQrLangPref(key: string, v: QrLang) {
  try {
    localStorage.setItem(key, v);
  } catch {
    // Private mode / storage full — the choice just won't persist.
  }
}

/** Async QR generation, lint-safe (no setState in a promise body — the
 *  cancelled flag guards the race). `enabled: false` skips generation so a
 *  component can hold hooks for every mode without wasting work: the slips
 *  generate only the codes their current language choice actually renders. */
export function useQrDataUrl(url: string, width: number, enabled = true): string | null {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || !url) return;
    let cancelled = false;
    QRCode.toDataURL(url, {
      width,
      margin: 1,
      color: { dark: "#18181b", light: "#ffffff" },
      errorCorrectionLevel: "M",
    })
      .then((d) => !cancelled && setQrDataUrl(d))
      .catch(() => !cancelled && setQrDataUrl(null));
    return () => {
      cancelled = true;
    };
  }, [url, width, enabled]);
  return qrDataUrl;
}

/** One printed QR at a fixed size. Pulsing placeholder at the same className
 *  while generating (paper layout never jumps); if generation fails the
 *  placeholder stays on screen but is hidden on print — callers that need a
 *  printed fallback (the slips' manual code chip) keep their own fallback UI
 *  driven by useQrDataUrl instead of this leaf. */
export function PrintQr({
  url,
  width,
  alt,
  className,
}: {
  url: string;
  width: number;
  alt: string;
  className?: string;
}) {
  const qrDataUrl = useQrDataUrl(url, width);
  if (!url || !qrDataUrl) {
    return (
      <div
        className={cn("animate-pulse rounded border border-zinc-200 bg-zinc-50 print:hidden", className)}
        aria-hidden
      />
    );
  }
  return (
    <img
      src={qrDataUrl}
      alt={alt}
      width={width}
      height={width}
      className={cn("border border-zinc-300 bg-white", className)}
    />
  );
}

/** Namespaces that carry the qrLang* keys — posters (round 45) and the
 *  per-round slips (round 46). Both dictionaries define the SAME subkeys, so
 *  the template-literal union stays inside TKey and tsc keeps enforcing it. */
type QrLangNs = "posters" | "print";

/** Suffixes of the dictionary subkeys — literals, so `t(`${ns}.qrLang${k}`)`
 *  resolves to existing TKey members (both namespaces define all eight). */
type QrLangOptionKey = "Ui" | "En" | "Es" | "Both";

const QR_LANG_OPTIONS: Array<{ value: QrLang; key: QrLangOptionKey }> = [
  { value: "ui", key: "Ui" },
  { value: "en", key: "En" },
  { value: "es", key: "Es" },
  { value: "both", key: "Both" },
];

/** The four-option radio-card picker ("My language" / English / Español /
 *  Both) — one honest hint per option, 44px targets, same pattern as the
 *  slips' paper-layout group. ns picks the dictionary section so posters and
 *  slips can word their hints for their own paper. */
export function QrLangPicker({
  ns,
  value,
  onChange,
}: {
  ns: QrLangNs;
  value: QrLang;
  onChange: (v: QrLang) => void;
}) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-label={t(`${ns}.qrLangLabel`)} className="grid grid-cols-2 gap-2">
      {QR_LANG_OPTIONS.map((opt) => {
        const selected = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(opt.value)}
            className={cn(
              "min-h-11 rounded-xl border p-2.5 text-start transition-[border-color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              selected
                ? "border-primary/60 bg-accent/60 shadow-sm ring-1 ring-primary"
                : "bg-card hover:border-primary/40 hover:bg-accent/30"
            )}
          >
            <span className="flex items-center gap-1.5 text-sm font-semibold">
              {selected && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
              {t(`${ns}.qrLang${opt.key}`)}
            </span>
            <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
              {t(`${ns}.qrLang${opt.key}Hint`)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
