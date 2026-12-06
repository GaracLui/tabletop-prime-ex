"use client";

// Share dialog: QR code + link for the public venue screen, plus the
// publish toggle that controls whether standings appear on it.
//
// Organizer pain point this dialog solves: the QR is generated from the
// address bar of whatever device opened it. On the manager's laptop that is
// often a LAN IP or localhost — an address players' phones can't reach, so
// the printed poster is dead on arrival. The "public address" editor lets
// the organizer set the real origin once per event (stored server-side), so
// every QR — this dialog, the venue print sheet — points somewhere scannable.

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, Code2, Copy, ExternalLink, Globe, Loader2, QrCode, Share2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useSetPublished, useUpdateEvent } from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";
import { ShareMenu } from "@/components/tournament/share-menu";
import type { ApiEventDetail } from "@/lib/tournament/client";

/** Client-side mirror of the server's URL check — instant feedback, the
 * server re-validates anyway (fail-closed even if this drifts). */
function isValidPublicUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return (u.protocol === "https:" || u.protocol === "http:") && !u.search && !u.hash;
  } catch {
    return false;
  }
}

export function ShareDialog({ event }: { event: ApiEventDetail }) {
  const { t, lang } = useI18n();
  // Localized description for share messages (R69): Spanish viewers get the
  // Spanish variant when the organizer filled it; everyone else the default.
  const shareDescription =
    lang === "es" && event.descriptionEs?.trim() ? event.descriptionEs : event.description;
  const [open, setOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const setPublished = useSetPublished(event.id);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  // The QR/link target: the configured public origin when set, otherwise this
  // device's address (previous behavior — still correct for reachable hosts).
  const effectiveOrigin = event.publicBaseUrl || origin;
  // Language auto-follow (round 41): every link/QR this dialog generates carries
  // the organizer's CURRENT UI language, so whatever a visitor opens — scanned
  // QR, pasted link, embedded iframe — speaks the club's language. The venue
  // applies it transiently (no localStorage write) and validates the code.
  const langSuffix = `?lang=${lang}`;
  // R70: links, QR and share intents all hand out the /e/[CODE] hop — a real
  // server route that unfurls a per-event, per-language OG card in messaging
  // apps, then meta-refreshes into the hash venue. The hash URL stays for the
  // two surfaces that skip crawlers anyway: the "open screen" button (zero-hop
  // navigation) and the embed snippet (an iframe must not hop).
  const link = open && effectiveOrigin ? `${effectiveOrigin}/e/${event.eventCode}${langSuffix}` : "";

  // Embed snippet (round 37): the compact venue variant for the club's own
  // website. Same public-origin rule as the QR (a LAN address would render a
  // dead box on visitors' machines), and the event name is HTML-escaped so a
  // quote in the title can't break the attribute.
  const embedCode =
    open && effectiveOrigin
      ? `<iframe src="${effectiveOrigin}/#/share/${event.eventCode}?embed=1&lang=${lang}" width="100%" height="640" style="border:0;border-radius:12px" loading="lazy" title="${event.name.replace(/"/g, "&quot;")}"></iframe>`
      : "";
  const [embedCopied, setEmbedCopied] = useState(false);

  // QR generation is an async external computation; setState lands in a
  // promise callback (lint-safe, no cascading render). Regenerates whenever
  // the effective origin changes (custom address saved/cleared) or the UI
  // language flips (the QR must match the link shown below it).
  // R76 perf: qrcode is imported lazily here — the ShareDialog stays mounted
  // next to the workspace header, and with a static import the QR encoder
  // (+ its deps) rode along in the workspace's initial chunk for every
  // organizer, every load. Now only an actually-opened dialog pays for it.
  useEffect(() => {
    if (!open || !effectiveOrigin) return;
    const url = `${effectiveOrigin}/e/${event.eventCode}${langSuffix}`;
    let cancelled = false;
    import("qrcode")
      .then((mod) =>
        mod.default.toDataURL(url, {
          width: 320,
          margin: 1,
          color: { dark: "#1c1917", light: "#ffffff" },
          errorCorrectionLevel: "M",
        })
      )
      .then((dataUrl) => !cancelled && setQrDataUrl(dataUrl))
      .catch(() => !cancelled && setQrDataUrl(null));
    return () => {
      cancelled = true;
    };
  }, [open, effectiveOrigin, event.eventCode, langSuffix]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="min-h-11 gap-2" aria-label={t("share.aria", { name: event.name })}>
          <QrCode className="size-4" aria-hidden />
          <span className="hidden sm:inline">{t("share.share")}</span>
        </Button>
      </DialogTrigger>
      {/* Scrollable like every other content-heavy dialog (organizer access,
          print sheets, …): on a 1280×800 desktop the full stack is ~975px and
          on a 375×667 phone ~1025px — without max-h/overflow both ends clip
          with NO way to reach the publish toggle or the open-screen button.
          The open-screen button is PINNED (pinnedFooter) so it stays reachable
          no matter how far the QR/link content is scrolled. */}
      <DialogContent
        className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-md"
        pinnedFooter={
          <DialogFooter>
            <Button
              className="min-h-11 w-full gap-2"
              onClick={() => {
                // Sandboxed preview iframes and aggressive popup blockers can
                // return null — say so instead of a silent dead button; the
                // copyable link right above is the escape hatch.
                const w = window.open(`/#/share/${event.eventCode}${langSuffix}`, "_blank", "noopener,noreferrer");
                if (!w) toast.error(t("share.popupBlocked"));
              }}
            >
              <ExternalLink className="size-4" aria-hidden />
              {t("share.openScreen")}
            </Button>
          </DialogFooter>
        }
      >
        <DialogHeader>
          <DialogTitle>{t("share.title")}</DialogTitle>
          <DialogDescription>{t("share.desc")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-3 rounded-xl border bg-secondary/40 p-4">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={t("share.qrAlt", { name: event.name })}
              width={192}
              height={192}
              className="size-48 rounded-lg border-4 border-white bg-white shadow-sm"
            />
          ) : (
            <div className="flex size-48 items-center justify-center rounded-lg border bg-white" aria-hidden>
              <Loader2 className="size-6 animate-spin text-stone-400" />
            </div>
          )}
          <div className="text-center">
            <p className="font-mono text-lg font-bold tracking-[0.3em]">{event.eventCode}</p>
            <p className="text-xs text-muted-foreground">{t("share.backup")}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2.5 py-2 font-mono text-xs">{link || "…"}</code>
          <Button
            variant="outline"
            size="icon"
            className="size-11 shrink-0"
            aria-label={t("share.copyAria")}
            disabled={!link}
            onClick={async () => {
              if (!link) return;
              const ok = await copyText(link);
              if (ok) {
                setCopied(true);
                toast.success(t("share.linkCopied"));
                setTimeout(() => setCopied(false), 2000);
              } else {
                toast.error(t("share.copyFailed"));
              }
            }}
          >
            {copied ? <Check className="size-4 text-emerald-600" aria-hidden /> : <Copy className="size-4" aria-hidden />}
          </Button>
        </div>

        {/* Send it out (R69): direct intents for the apps events actually
            spread through. Same language-tagged link as the QR above. */}
        {link && (
          <div className="rounded-xl border p-3.5">
            <div className="flex items-start gap-2.5">
              <Share2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{t("share.sendTitle")}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{t("share.sendDesc")}</p>
              </div>
            </div>
            <div className="mt-2.5">
              <ShareMenu url={link} eventName={event.name} description={shareDescription} />
            </div>
          </div>
        )}

        {/* Public address editor — the fix for "the QR works on my laptop but
            not on players' phones". A self-contained subcomponent: Radix
            unmounts dialog content on close, so its draft state resets fresh
            on every open without any effect-driven resetting. */}
        {open && <PublicUrlEditor event={event} />}

        {/* Embed on your own site (round 37): copies a ready <iframe> snippet
            pointing at the chrome-free ?embed=1 venue variant. */}
        <div className="rounded-xl border p-3.5">
          <div className="flex items-start gap-2.5">
            <Code2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{t("share.embedTitle")}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("share.embedDesc")}</p>
            </div>
          </div>
          <Button
            variant="outline"
            className="mt-2.5 min-h-11 w-full gap-2"
            disabled={!embedCode}
            onClick={async () => {
              if (!embedCode) return;
              const ok = await copyText(embedCode);
              if (ok) {
                setEmbedCopied(true);
                toast.success(t("share.embedCopied"));
                setTimeout(() => setEmbedCopied(false), 2000);
              } else {
                toast.error(t("share.copyFailed"));
              }
            }}
          >
            {embedCopied ? <Check className="size-4 text-emerald-600" aria-hidden /> : <Copy className="size-4" aria-hidden />}
            {t("share.embedCopy")}
          </Button>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-xl border p-3.5">
          <div className="min-w-0">
            <Label htmlFor="publish-standings" className="text-sm font-medium">
              {t("share.publish")}
            </Label>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("share.publishHint")}</p>
          </div>
          <Switch
            id="publish-standings"
            checked={event.published}
            disabled={setPublished.isPending}
            onCheckedChange={(checked) => setPublished.mutate(checked)}
            className="data-[state=unchecked]:bg-input"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Editor for the event's public QR origin (see schema comment on
 * Event.publicBaseUrl). Owns its draft state — mounted only while the dialog
 * is open, so state resets on every open; no effects needed. */
function PublicUrlEditor({ event }: { event: ApiEventDetail }) {
  const { t } = useI18n();
  const updateEvent = useUpdateEvent(event.id);
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const [urlDraft, setUrlDraft] = useState(event.publicBaseUrl ?? "");
  const [urlTouched, setUrlTouched] = useState(false);

  const draftChanged = urlDraft.trim() !== (event.publicBaseUrl ?? "");
  const draftInvalid = urlTouched && urlDraft.trim() !== "" && !isValidPublicUrl(urlDraft);
  const canSave = draftChanged && !draftInvalid && !updateEvent.isPending;

  function save() {
    const value = urlDraft.trim() === "" ? null : urlDraft.trim();
    updateEvent.mutate(
      { publicBaseUrl: value },
      {
        onSuccess: () => {
          setUrlTouched(false);
          toast.success(value ? t("share.publicSaved") : t("share.publicCleared"));
        },
        onError: (err) => toast.error(err.message || t("share.publicSaveFailed")),
      }
    );
  }

  return (
    <div className="rounded-xl border p-3.5">
      <div className="flex items-start gap-2.5">
        <Globe className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <Label htmlFor="public-base-url" className="text-sm font-medium">
            {t("share.publicTitle")}
          </Label>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {event.publicBaseUrl ? t("share.publicSetHint") : t("share.publicDefaultHint", { origin: origin || "…" })}
          </p>
        </div>
        {event.publicBaseUrl && (
          <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">
            {t("share.customBadge")}
          </span>
        )}
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <Input
          id="public-base-url"
          value={urlDraft}
          onChange={(e) => {
            setUrlDraft(e.target.value);
            setUrlTouched(true);
          }}
          placeholder={t("share.publicPlaceholder")}
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={draftInvalid}
          className={cnInput(draftInvalid)}
        />
        <Button
          variant="outline"
          className="min-h-11 shrink-0"
          disabled={!canSave}
          onClick={save}
        >
          {updateEvent.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : t("share.publicSave")}
        </Button>
      </div>
      {draftInvalid && <p className="mt-1.5 text-xs font-medium text-rose-600">{t("share.publicInvalid")}</p>}
      {!draftInvalid && urlDraft.trim() === "" && event.publicBaseUrl && (
        <p className="mt-1.5 text-xs text-muted-foreground">{t("share.publicClearHint")}</p>
      )}
    </div>
  );
}

/** Rose ring when the draft URL fails validation (aria-invalid already set). */
function cnInput(invalid: boolean): string {
  return invalid ? "border-rose-400 focus-visible:ring-rose-300" : "";
}
