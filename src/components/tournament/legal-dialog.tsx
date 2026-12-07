"use client";

// Legal dialog — Terms of Service & Privacy Policy rendered as accessible
// dialogs launched from the footer (single-route app: legal lives here, not
// in separate routes). Content comes from src/lib/legal.ts, localized via
// the active language. Numbered sections + scroll area keep even the long
// policy scannable on mobile.

import { useState } from "react";
import { ScrollText, ShieldCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { legalDocs, type LegalKind } from "@/lib/legal";
import { useI18n } from "@/lib/i18n";

const LINK_CLASS =
  "rounded underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function LegalDialog({
  kind,
  open,
  onOpenChange,
}: {
  kind: LegalKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, lang } = useI18n();
  const doc = legalDocs[lang][kind];
  const Icon = kind === "terms" ? ScrollText : ShieldCheck;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* max-h + the built-in dialog scroll body do the scrolling (close stays
          pinned); NO inner ScrollArea — it would grow unbounded and clip. */}
      <DialogContent className="max-h-[85dvh] max-w-xl sm:max-w-2xl">
        <DialogHeader className="items-start text-start">
          <div className="flex items-center gap-3">
            <span
              className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
              aria-hidden
            >
              <Icon className="size-5" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="text-lg font-semibold leading-tight tracking-tight">
                {doc.title}
              </DialogTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t("legal.lastUpdated", { date: doc.updated })}
              </p>
            </div>
          </div>
          <DialogDescription className="pt-2 text-start text-sm leading-relaxed text-muted-foreground">
            {doc.intro}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5" data-testid="legal-sections">
          {doc.sections.map((section, index) => (
            <section key={section.heading} aria-labelledby={`legal-${kind}-${index}`}>
              <div className="flex items-center gap-2.5">
                <span
                  className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-[11px] font-semibold tabular-nums text-muted-foreground"
                  aria-hidden
                >
                  {index + 1}
                </span>
                <h3
                  id={`legal-${kind}-${index}`}
                  className="text-sm font-semibold tracking-tight"
                >
                  {section.heading}
                </h3>
              </div>
              <div className="mt-1.5 space-y-1.5 ps-[34px]">
                {section.body.map((paragraph) => (
                  <p
                    key={paragraph.slice(0, 32)}
                    className="text-sm leading-relaxed text-muted-foreground"
                  >
                    {paragraph}
                  </p>
                ))}
              </div>
            </section>
          ))}
        </div>
        <p className="border-t pt-3 text-xs leading-relaxed text-muted-foreground/80">
          {t("legal.note")}
        </p>
      </DialogContent>
    </Dialog>
  );
}

/** Footer legal row: © line + Terms / Privacy triggers sharing one dialog. */
export function LegalLinks() {
  const { t } = useI18n();
  const [kind, setKind] = useState<LegalKind | null>(null);

  return (
    <>
      <span className="select-none">{t("legal.copyright", { year: new Date().getFullYear() })}</span>
      <span className="text-muted-foreground/40" aria-hidden>
        ·
      </span>
      <button type="button" onClick={() => setKind("terms")} className={LINK_CLASS}>
        {t("legal.terms")}
      </button>
      <span className="text-muted-foreground/40" aria-hidden>
        ·
      </span>
      <button type="button" onClick={() => setKind("privacy")} className={LINK_CLASS}>
        {t("legal.privacy")}
      </button>
      <LegalDialog
        kind={kind ?? "terms"}
        open={kind !== null}
        onOpenChange={(open) => {
          if (!open) setKind(null);
        }}
      />
    </>
  );
}
