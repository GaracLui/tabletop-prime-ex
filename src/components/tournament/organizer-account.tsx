"use client";

// PROD-002 — the organizer account surface: entry chip + sign-in/sign-up
// dialog + signed-in panel. Optional by design: the trigger reads "Sign in"
// and everything works exactly as before without touching it (anonymous,
// device-scoped events stay the default flow).
//
// Form discipline follows the modern-web-guidance sign-in/sign-up guides
// (retrieved via the SKILL §5 search step):
//   - real <form> elements with submit buttons — no JS-only submission, so
//     Enter submits natively (and the UX-002 IME guards never come into play);
//   - email: type="email" + autocomplete="username" + spellcheck="false" +
//     required (username is what password managers key on, even for emails);
//   - password: autocomplete="current-password" on sign-in (UX-001 lesson,
//     mandatory per the guide) vs "new-password" on sign-up, required, and a
//     show-password toggle so users can verify what they typed;
//   - no doubled inputs (no confirm-password — the browser suggests strong
//     passwords and the server enforces the length floor);
//   - single optional name field with autocomplete="name" — never required;
//   - helpful button labels ("Sign in" / "Create account"), not "Submit".

import { useState } from "react";
import { Eye, EyeOff, Link2, Loader2, LogOut, UserRound } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAccount, useAccountActions } from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";
import type { ApiAccount, ApiError } from "@/lib/tournament/client";

/** Stable server error codes → localized inline copy. Unknown codes keep
 *  passing the server text through (the client.ts envelope contract). */
function accountErrorText(err: unknown, t: ReturnType<typeof useI18n>["t"]): string {
  const code = (err as ApiError).code;
  switch (code) {
    case "AUTH_DISABLED":
      return t("account.errors.config");
    case "EMAIL_TAKEN":
      return t("account.errors.emailTaken");
    case "AUTH_INVALID":
      return t("account.errors.invalid");
    case "AUTH_RATE_LIMITED":
    case "RATE_LIMITED":
      return t("auth.errors.rateLimited");
    case "AUTH_REQUIRED":
      return t("account.errors.signInFirst");
    case "OWNER_KEY_MISSING":
      return t("account.errors.noDeviceKey");
    case "VALIDATION":
      return t("account.errors.validation");
    default:
      return t("common.unknownError");
  }
}

/** Entry chip: "Sign in" when anonymous, the organizer's name when signed
 *  in. Self-contained — renders its own dialog. */
export function OrganizerAccountEntry({ testIdPrefix = "landing" }: { testIdPrefix?: string }) {
  const { t } = useI18n();
  const { data } = useAccount();
  const [open, setOpen] = useState(false);
  const account = data?.account ?? null;

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="min-h-11 gap-2 sm:min-h-9"
        onClick={() => setOpen(true)}
        data-testid={`${testIdPrefix}-account-entry`}
        aria-label={
          account
            ? t("account.openAriaSignedIn", { name: account.displayName || account.email })
            : t("account.openAria")
        }
      >
        <UserRound className="size-4" aria-hidden />
        {account ? (account.displayName || account.email) : t("account.signInLabel")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-md" data-testid={`${testIdPrefix}-account-dialog`}>
          {open && <OrganizerAccountPanel account={account} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function OrganizerAccountPanel({ account, onDone }: { account: ApiAccount | null; onDone: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <DialogHeader>
        <DialogTitle>{account ? t("account.panelTitle") : t("account.formTitle")}</DialogTitle>
        <DialogDescription>{account ? t("account.panelDesc") : t("account.formDesc")}</DialogDescription>
      </DialogHeader>
      {account ? <AccountSignedIn account={account} /> : <AccountForms onDone={onDone} />}
    </>
  );
}

/* ---------------- Sign in / Create account ---------------- */

function AccountForms({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const actions = useAccountActions();
  // "signin" | "signup" — one dialog, two honest modes (same fields, the
  // password autofill hint and the submit label change between them).
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = mode === "signin" ? actions.login.isPending : actions.register.isPending;

  const switchMode = (next: "signin" | "signup") => {
    setMode(next);
    setError(null);
    setPassword("");
  };

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    if (mode === "signin") {
      actions.login.mutate(
        { email, password },
        {
          onSuccess: () => {
            toast.success(t("account.signedInToast"));
            onDone();
          },
          onError: (err) => setError(accountErrorText(err, t)),
        }
      );
    } else {
      actions.register.mutate(
        { email, password, ...(displayName.trim() && { displayName: displayName.trim() }) },
        {
          onSuccess: () => {
            toast.success(t("account.createdToast"));
            onDone();
          },
          onError: (err) => setError(accountErrorText(err, t)),
        }
      );
    }
  };

  return (
    <>
      <form onSubmit={submit} className="space-y-3" data-testid={mode === "signin" ? "account-signin-form" : "account-signup-form"}>
        {mode === "signup" && (
          <div className="grid gap-1.5">
            <Label htmlFor="account-name">{t("account.nameLabel")}</Label>
            <Input
              id="account-name"
              name="name"
              type="text"
              autoComplete="name"
              // The guide: name inputs hold identifiers, not prose.
              spellCheck={false}
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={t("account.namePh")}
            />
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="account-email">{t("account.emailLabel")}</Label>
          <Input
            id="account-email"
            name="email"
            type="email"
            autoComplete="username"
            // The guide: username/email inputs hold identifiers — never let
            // the browser rewrite them into something the account won't match.
            spellCheck={false}
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t("account.emailPh")}
            enterKeyHint="next"
            className="min-h-11"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="account-password">{t("account.passwordLabel")}</Label>
          <div className="flex gap-2">
            <Input
              id="account-password"
              name="password"
              type={showPassword ? "text" : "password"}
              // MANDATORY per the guides: current-password on sign-in,
              // new-password on sign-up — password managers key on this.
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              required
              minLength={mode === "signup" ? 10 : undefined}
              maxLength={200}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "signup" ? t("account.passwordPhNew") : t("account.passwordPh")}
              enterKeyHint="done"
              className="min-h-11"
            />
            <Button
              type="button"
              variant="outline"
              className="min-h-11 w-11 shrink-0 px-0"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? t("account.hidePassword") : t("account.showPassword")}
              aria-pressed={showPassword}
            >
              {showPassword ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            </Button>
          </div>
          {mode === "signup" && <p className="text-xs text-muted-foreground">{t("account.passwordHint")}</p>}
        </div>
        {error && (
          <p role="alert" className="rounded-md border border-red-300 bg-red-50/70 px-2.5 py-1.5 text-xs font-medium text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
            {error}
          </p>
        )}
        <Button type="submit" className="min-h-11 w-full gap-2" disabled={pending}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {mode === "signin" ? t("account.submitSignIn") : t("account.submitSignUp")}
        </Button>
      </form>
      <div className="pt-1 text-center text-xs text-muted-foreground">
        {mode === "signin" ? (
          <button type="button" className="underline underline-offset-2" onClick={() => switchMode("signup")}>
            {t("account.switchToSignUp")}
          </button>
        ) : (
          <button type="button" className="underline underline-offset-2" onClick={() => switchMode("signin")}>
            {t("account.switchToSignIn")}
          </button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("account.privacyNote")}</p>
    </>
  );
}

/* ---------------- Signed-in panel ---------------- */

function AccountSignedIn({ account }: { account: ApiAccount }) {
  const { t } = useI18n();
  const actions = useAccountActions();

  const claim = () => {
    actions.claimDeviceEvents.mutate(undefined, {
      onSuccess: (data) => {
        if (data.linked > 0) toast.success(t("account.linkedToastMany", { n: data.linked }));
        else toast.info(t("account.linkedNoneToast"));
      },
      onError: (err) => toast.error(accountErrorText(err, t)),
    });
  };

  const signOut = () => {
    actions.logout.mutate(undefined, {
      onSuccess: () => toast.success(t("account.signedOutToast")),
      onError: () => toast.error(t("common.unknownError")),
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-lg border bg-secondary/40 p-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <UserRound className="size-4" aria-hidden />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{account.displayName || t("account.panelNameless")}</p>
          <p className="truncate text-xs text-muted-foreground">{account.email}</p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t("account.linkDesc")}</p>
      <Button variant="outline" className="min-h-11 w-full gap-2" onClick={claim} disabled={actions.claimDeviceEvents.isPending} data-testid="account-claim-events">
        {actions.claimDeviceEvents.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Link2 className="size-4" aria-hidden />}
        {t("account.linkDevice")}
      </Button>
      <Button variant="outline" className="min-h-11 w-full gap-2" onClick={signOut} disabled={actions.logout.isPending} data-testid="account-signout">
        {actions.logout.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <LogOut className="size-4" aria-hidden />}
        {t("account.signOut")}
      </Button>
    </div>
  );
}
