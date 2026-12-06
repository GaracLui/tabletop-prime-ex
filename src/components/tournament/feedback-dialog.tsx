"use client";

// R97 — the first-party feedback pipe's front door. One component, two
// triggers: the footer anchor (every page) and the Help still-stuck card.
// The dialog POSTs to /api/feedback; the recipient (FEEDBACK_EMAIL) lives
// server-side only — R99: it ships in neither the HTML nor the JS bundle
// (the gate arrives as a boolean via context), so Cloudflare Email
// Obfuscation has nothing to rewrite and bots nothing to harvest.

import { useState, type FormEvent, type ReactNode } from "react";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";

const MAX_MESSAGE = 2000;

export function FeedbackDialog({ trigger }: { trigger: ReactNode }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [replyTo, setReplyTo] = useState("");
  const [sending, setSending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = message.trim();
    if (text.length < 2) {
      toast.error(t("feedback.errorInvalid"));
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: text,
          replyTo: replyTo.trim() || undefined,
          // Full location including SPA hash routes (#/share/CODE…) so the
          // report always says where in the app it came from.
          page: `${window.location.pathname}${window.location.hash}`.slice(0, 200),
          locale: lang,
          honey: "", // honeypot: filled only by bots
        }),
      });
      if (res.status === 429) {
        toast.error(t("feedback.errorRate"));
        return;
      }
      if (!res.ok) {
        toast.error(t("feedback.errorGeneric"));
        return;
      }
      toast.success(t("feedback.success"));
      setOpen(false);
      setMessage("");
      setReplyTo("");
    } catch {
      toast.error(t("feedback.errorGeneric"));
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("feedback.title")}</DialogTitle>
          <DialogDescription>{t("feedback.intro")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="feedback-message">{t("feedback.messageLabel")}</Label>
            <Textarea
              id="feedback-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={t("feedback.messagePlaceholder")}
              rows={5}
              maxLength={MAX_MESSAGE}
              required
            />
            <p className="text-right text-xs text-muted-foreground" aria-live="polite">
              {message.length}/{MAX_MESSAGE}
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="feedback-reply">{t("feedback.replyLabel")}</Label>
            <Input
              id="feedback-reply"
              type="email"
              value={replyTo}
              onChange={(e) => setReplyTo(e.target.value)}
              placeholder={t("feedback.replyPlaceholder")}
              autoComplete="email"
            />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={sending || message.trim().length < 2} className="min-h-11">
              {sending ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
                  {t("feedback.sending")}
                </>
              ) : (
                <>
                  <Send className="mr-2 size-4" aria-hidden />
                  {t("feedback.send")}
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
