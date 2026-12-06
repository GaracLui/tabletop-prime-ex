"use client";

// R69 — "Send it out": one-tap sharing of the venue link through the apps
// people actually use (WhatsApp, Telegram, X, Facebook, email, native share
// sheet). Anchors + the Web Share API only — no SDK scripts, no trackers (the
// zero-cookie privacy posture holds); CSP stays untouched because share
// intents are top-level navigations, not fetches or embedded frames.
//
// The share URL is composed by the CALLER: the organizer share dialog uses
// the configured public origin + the organizer's current UI language
// (?lang=), while the venue screen shares its own address bar (already
// language-tagged when it was deep-linked). This component only packs
// text + url into each network's intent format.

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Copy,
  Facebook,
  Mail,
  MessageCircle,
  Send,
  Share2,
  Twitter,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { copyText } from "@/lib/clipboard";
import { useI18n } from "@/lib/i18n";

export interface ShareMenuProps {
  /** Absolute venue link to share (caller composes origin + ?lang=). */
  url: string;
  eventName: string;
  /** Localized event description (caller picks the language) — message body. */
  description?: string | null;
  /** Icon-only 44px buttons for toolbars; default renders labeled pills. */
  compact?: boolean;
  /** Trim the description tail to keep SMS-era message limits comfy. */
  descriptionLimit?: number;
}

export function ShareMenu({ url, eventName, description, compact = false, descriptionLimit = 280 }: ShareMenuProps) {
  const { t } = useI18n();
  // Hydration-safe capability probe: SSR renders without the native button,
  // the client enables it only when the Web Share API really exists (mobile
  // browsers). No mismatch warning, no dead button on desktop.
  const [canNativeShare, setCanNativeShare] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    // Deferred tick (codebase pattern): no sync setState in the effect body.
    const id = setTimeout(
      () => setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function"),
      0
    );
    return () => clearTimeout(id);
  }, []);

  const headline = t("share.msgHeadline", { name: eventName });
  const trimmedDescription = description?.trim()
    ? description.trim().slice(0, descriptionLimit) + (description.trim().length > descriptionLimit ? "…" : "")
    : null;
  const body = [headline, trimmedDescription, url].filter(Boolean).join("\n");
  const textWithoutUrl = [headline, trimmedDescription].filter(Boolean).join("\n");

  async function nativeShare() {
    try {
      await navigator.share({ title: headline, text: textWithoutUrl, url });
    } catch (err) {
      // AbortError = the visitor closed the share sheet — not an error.
      if ((err as DOMException | undefined)?.name !== "AbortError") {
        toast.error(t("share.nativeFailed"));
      }
    }
  }

  async function copyLink() {
    const ok = await copyText(url);
    if (ok) {
      setCopied(true);
      toast.success(t("share.linkCopied"));
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error(t("share.copyFailed"));
    }
  }

  // Each intent is a plain anchor (target=_blank + noopener — the share
  // targets never get window.opener). WhatsApp/Telegram carry text + url;
  // X carries headline + url; Facebook's sharer only accepts a URL (prefill
  // is intentionally not fightable); email packs the whole body. Visible
  // labels are the network names themselves — brands don't translate —
  // while aria-labels are fully localized.
  const intents = [
    { key: "whatsapp", aria: t("share.viaWhatsapp"), label: "WhatsApp", icon: MessageCircle, href: `https://wa.me/?text=${encodeURIComponent(body)}` },
    {
      key: "telegram",
      aria: t("share.viaTelegram"),
      label: "Telegram",
      icon: Send,
      href: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(textWithoutUrl)}`,
    },
    {
      key: "x",
      aria: t("share.viaX"),
      label: "X",
      icon: Twitter,
      href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(headline)}&url=${encodeURIComponent(url)}`,
    },
    { key: "facebook", aria: t("share.viaFacebook"), label: "Facebook", icon: Facebook, href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}` },
    { key: "email", aria: t("share.viaEmail"), label: t("share.emailLabel"), icon: Mail, href: `mailto:?subject=${encodeURIComponent(headline)}&body=${encodeURIComponent(body)}` },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("share.sendTitle")}>
      {canNativeShare && (
        <Button size="sm" className="min-h-11 gap-2 px-3" onClick={nativeShare}>
          <Share2 className="size-4" aria-hidden />
          <span>{t("share.native")}</span>
        </Button>
      )}
      {intents.map(({ key, aria, label, icon: Icon, href }) => (
        <Button key={key} asChild variant="outline" size={compact ? "icon" : "sm"} className={compact ? "size-11" : "min-h-11 gap-2 px-3"}>
          <a href={href} target="_blank" rel="noopener noreferrer" aria-label={aria} title={aria}>
            <Icon className="size-4" aria-hidden />
            {!compact && <span>{label}</span>}
          </a>
        </Button>
      ))}
      <Button variant="outline" size={compact ? "icon" : "sm"} className={compact ? "size-11" : "min-h-11 gap-2 px-3"} onClick={copyLink} aria-label={t("share.copyAria")} title={t("share.copyAria")}>
        {copied ? <Check className="size-4 text-emerald-600" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        {!compact && <span>{t("share.copyLinkShort")}</span>}
      </Button>
    </div>
  );
}

/** Venue toolbar entry: ghost icon button + popover with the compact menu.
 *  Self-contained (zero new state in the header) and never rendered in
 *  embed mode — a widget on someone else's site must not push sharing. */
export function VenueShareButton({
  eventCode,
  eventName,
  description,
}: {
  eventCode: string;
  eventName: string;
  description?: string | null;
}) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  // R70: share the /e/[CODE] hop, not the venue's own hash address —
  // crawlers never see past '#', so the hash URL unfurls the generic brand
  // card. The hop renders a per-event, per-language OG card and lands the
  // visitor on the very screen being looked at. Re-composed when the UI
  // language flips so the card's language follows the sharer's.
  const [url, setUrl] = useState("");
  useEffect(() => {
    // Deferred tick keeps SSR markup deterministic (href="" pre-mount).
    const id = setTimeout(() => setUrl(`${window.location.origin}/e/${eventCode}?lang=${lang}`), 0);
    return () => clearTimeout(id);
  }, [eventCode, lang]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="min-h-11 gap-1.5 px-3"
          aria-label={t("share.venueShare")}
          title={t("share.venueShare")}
          disabled={!url}
        >
          <Share2 className="size-4" aria-hidden />
          <span className="hidden sm:inline">{t("share.venueShareShort")}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto max-w-[92vw]">
        <div className="space-y-2.5">
          <div>
            <p className="text-sm font-semibold">{t("share.venueShare")}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("share.sendDesc")}</p>
          </div>
          <ShareMenu url={url} eventName={eventName} description={description} compact />
        </div>
      </PopoverContent>
    </Popover>
  );
}
