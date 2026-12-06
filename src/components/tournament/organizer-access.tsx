"use client";

// Light organizer auth UI — two surfaces:
// 1. OrganizerLockScreen: gate shown for passcode-protected events until the
//    organizer unlocks the tab (verify → sessionStorage, never localStorage).
// 2. OrganizerAccessDialog: add / change / remove the passcode from the
//    workspace header. Removing requires a typed confirmation (audit U6).

import { useState } from "react";
import { Eye, EyeOff, Loader2, Lock, LockKeyhole, ShieldCheck, UserCog, Wand2 } from "lucide-react";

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
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EventBanner } from "@/components/tournament/event-banner";
import { StaffSignInForm } from "@/components/tournament/staff-team";
import { useOrganizerAuth } from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";
import type { ApiError, ApiEventDetail } from "@/lib/tournament/client";
import { cn } from "@/lib/utils";

/** Client-side passcode suggestion: CSPRNG, confusable-free charset,
 * grouped for readability. The organizer can of course keep their own. */
function suggestPasscode(): string {
  const charset = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const raw = Array.from(bytes, (b) => charset[b % charset.length]).join("");
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

// ---------------------------------------------------------------------------
// Lock screen (gate)
// ---------------------------------------------------------------------------

export function OrganizerLockScreen({
  event,
  onUnlocked,
  onBack,
}: {
  event: ApiEventDetail;
  onUnlocked: (mode: "organizer" | "staff") => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const auth = useOrganizerAuth(event.id);
  const [passcode, setPasscode] = useState("");
  const [show, setShow] = useState(false);
  // Two ways in: the organizer passcode (full control) or a personal staff
  // code (judge-queue authority without the master credential).
  const [mode, setMode] = useState<"organizer" | "staff">("organizer");

  // Inline, localized failure message — derived from the mutation state,
  // no effect needed.
  const errorKey = auth.verify.isError
    ? (auth.verify.error as ApiError)?.code === "ORGANIZER_AUTH_INVALID"
      ? "auth.errors.invalid"
      : (auth.verify.error as ApiError)?.code === "ORGANIZER_RATE_LIMITED"
        ? "auth.errors.rateLimited"
        : "auth.errors.required"
    : null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!passcode.trim() || auth.verify.isPending) return;
    auth.verify.mutate(passcode.trim(), {
      onSuccess: (result) => {
        if (result.valid) onUnlocked("organizer");
      },
    });
  }

  return (
    <div className="relative mx-auto max-w-md space-y-4 pt-6 sm:pt-10">
      {/* Decorative banner strip keeps the event visually anchored */}
      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <EventBanner eventId={event.id} title={event.name} size="card" className="h-20 rounded-none opacity-80" />
        <div className="space-y-5 p-6">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/25">
              <LockKeyhole className="size-7 text-primary" aria-hidden />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-xl font-bold tracking-tight">{t("auth.lockTitle")}</h1>
              <p className="text-sm text-muted-foreground">
                {t("auth.lockDesc", { name: event.name })}
              </p>
            </div>
          </div>

          <div className="flex rounded-lg border bg-muted/40 p-1" role="tablist" aria-label={t("auth.lockModeAria")}>
            {([
              ["organizer", t("auth.lockModeOrganizer")],
              ["staff", t("auth.lockModeStaff")],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={mode === value}
                onClick={() => setMode(value)}
                className={cn(
                  "flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors",
                  mode === value
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {value === "organizer" ? (
                  <LockKeyhole className="size-3.5" aria-hidden />
                ) : (
                  <UserCog className="size-3.5" aria-hidden />
                )}
                {label}
              </button>
            ))}
          </div>

          {mode === "staff" ? (
            <div className="pt-1">
              <StaffSignInForm
                eventId={event.id}
                autoFocusCode
                onSuccess={() => onUnlocked("staff")}
              />
              <p className="mt-3 flex items-start gap-1.5 rounded-lg border bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                {t("auth.lockStaffHint")}
              </p>
            </div>
          ) : (
            <>
          <form className="space-y-3" onSubmit={submit}>
            <div className="grid gap-1.5">
              <Label htmlFor="lock-passcode">{t("auth.passcodeLabel")}</Label>
              <div className="relative">
                <Input
                  id="lock-passcode"
                  type={show ? "text" : "password"}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder={t("auth.passcodePlaceholder")}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  className="min-h-11 pr-11"
                  aria-invalid={!!errorKey}
                  aria-describedby={errorKey ? "lock-error" : undefined}
                  autoFocus
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-1 top-1/2 size-9 -translate-y-1/2 text-muted-foreground"
                  aria-label={show ? t("auth.hidePasscode") : t("auth.showPasscode")}
                  onClick={() => setShow((s) => !s)}
                >
                  {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                </Button>
              </div>
              {errorKey && (
                <p id="lock-error" className="text-xs font-medium text-destructive" role="alert">
                  {t(errorKey as never)}
                </p>
              )}
            </div>
            <Button type="submit" className="min-h-11 w-full gap-2 text-base" disabled={!passcode.trim() || auth.verify.isPending}>
              {auth.verify.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Lock className="size-4" aria-hidden />}
              {auth.verify.isPending ? t("auth.unlocking") : t("auth.unlock")}
            </Button>
          </form>

          <p className="flex items-start gap-1.5 rounded-lg border bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
            {t("auth.lockHint")}
          </p>
            </>
          )}
        </div>
      </div>

      <div className="text-center">
        <Button variant="ghost" className="min-h-11 gap-1.5 px-3" onClick={onBack}>
          {t("workspace.allEvents")}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Manage dialog (add / change / remove)
// ---------------------------------------------------------------------------

export function OrganizerAccessDialog({ event }: { event: ApiEventDetail }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="min-h-11 gap-2" aria-label={t("auth.manageAria")}>
          {event.passcodeProtected ? (
            <LockKeyhole className="size-4 text-primary" aria-hidden />
          ) : (
            <Lock className="size-4" aria-hidden />
          )}
          <span className="hidden sm:inline">{t("auth.manageTitle")}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-md">
        {open && <ManageDialogContent event={event} onClose={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ManageDialogContent({ event, onClose }: { event: ApiEventDetail; onClose: () => void }) {
  const { t } = useI18n();
  const auth = useOrganizerAuth(event.id);
  const protectedNow = event.passcodeProtected;

  // Add flow (unprotected → set a first passcode)
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);

  // Change flow (protected → verify current, then set new)
  const [current, setCurrent] = useState("");
  const [changing, setChanging] = useState(false);

  const [removeOpen, setRemoveOpen] = useState(false);

  const tooShort = next.trim().length > 0 && next.trim().length < 6;
  const mismatch = confirm.length > 0 && next.trim() !== confirm.trim();
  const canSet = next.trim().length >= 6 && next.trim() === confirm.trim();
  const canChange = current.length > 0 && canSet;
  const anyPending = auth.setPasscode.isPending || auth.changePasscode.isPending;
  const inlineError =
    tooShort || mismatch ? (mismatch ? t("auth.mismatch") : t("auth.tooShort")) : null;

  function resetAndClose() {
    setNext("");
    setConfirm("");
    setCurrent("");
    setChanging(false);
    onClose();
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <LockKeyhole className="size-5 text-primary" aria-hidden />
          {t("auth.manageTitle")}
        </DialogTitle>
        <DialogDescription>
          {protectedNow ? t("auth.manageDescProtected") : t("auth.manageDescUnprotected")}
        </DialogDescription>
      </DialogHeader>

      {protectedNow && !changing ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2.5 rounded-xl border bg-secondary/40 p-3.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              <ShieldCheck className="size-4.5" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium">{t("auth.protectedBadge")}</p>
              <p className="text-xs text-muted-foreground">{t("auth.lockHint")}</p>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button variant="outline" className="min-h-11 gap-2" onClick={() => setChanging(true)}>
              <Wand2 className="size-4" aria-hidden />
              {t("auth.changePasscode")}
            </Button>
            <Button
              variant="outline"
              className="min-h-11 gap-2 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setRemoveOpen(true)}
            >
              <Lock className="size-4" aria-hidden />
              {t("auth.removePasscode")}
            </Button>
          </div>
        </div>
      ) : (
        <form
          id="organizer-access-form"
          className="space-y-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (protectedNow) {
              if (!canChange || anyPending) return;
              auth.changePasscode.mutate(
                { current, next: next.trim() },
                { onSuccess: resetAndClose, onError: () => setCurrent("") }
              );
            } else {
              if (!canSet || anyPending) return;
              auth.setPasscode.mutate(next.trim(), { onSuccess: resetAndClose });
            }
          }}
        >
          {protectedNow && (
            <div className="grid gap-1.5">
              <Label htmlFor="auth-current">{t("auth.currentPasscodeLabel")}</Label>
              <Input
                id="auth-current"
                type="password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                autoComplete="off"
                className="min-h-11"
                aria-invalid={!!auth.changePasscode.error}
              />
              {auth.changePasscode.error && (
                <p className="text-xs font-medium text-destructive" role="alert">
                  {t("auth.wrongCurrent")}
                </p>
              )}
            </div>
          )}

          <div className="grid gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="auth-next">{t("auth.newPasscodeLabel")}</Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5 px-2 text-xs text-muted-foreground"
                onClick={() => {
                  const suggestion = suggestPasscode();
                  setNext(suggestion);
                  setConfirm(suggestion);
                  setShow(true);
                }}
              >
                <Wand2 className="size-3.5" aria-hidden />
                {t("auth.generate")}
              </Button>
            </div>
            <div className="relative">
              <Input
                id="auth-next"
                type={show ? "text" : "password"}
                value={next}
                onChange={(e) => setNext(e.target.value)}
                placeholder={t("auth.phNewPasscode")}
                autoComplete="new-password"
                className="min-h-11 pr-11 font-mono"
                aria-invalid={!!inlineError}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute right-1 top-1/2 size-9 -translate-y-1/2 text-muted-foreground"
                aria-label={show ? t("auth.hidePasscode") : t("auth.showPasscode")}
                onClick={() => setShow((s) => !s)}
              >
                {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
              </Button>
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="auth-confirm">{t("auth.confirmPasscodeLabel")}</Label>
            <Input
              id="auth-confirm"
              type={show ? "text" : "password"}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              className="min-h-11 font-mono"
              aria-invalid={!!inlineError}
              aria-describedby={inlineError ? "auth-inline-error" : undefined}
            />
            {inlineError && (
              <p id="auth-inline-error" className="text-xs font-medium text-destructive" role="alert">
                {inlineError}
              </p>
            )}
          </div>
        </form>
      )}

      {(changing || !protectedNow) && (
        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => {
              if (changing) {
                setChanging(false);
                setNext("");
                setConfirm("");
              } else {
                resetAndClose();
              }
            }}
          >
            {changing ? t("common.cancel") : t("common.close")}
          </Button>
          <Button
            type="submit"
            form="organizer-access-form"
            className="min-h-11 gap-2"
            disabled={protectedNow ? !canChange || anyPending : !canSet || anyPending}
          >
            {anyPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {protectedNow ? t("auth.changePasscode") : t("auth.addPasscode")}
          </Button>
        </DialogFooter>
      )}

      <AlertDialog open={removeOpen} onOpenChange={setRemoveOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("auth.removeTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("auth.removeDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11 bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive"
              disabled={auth.setPasscode.isPending}
              onClick={(e) => {
                e.preventDefault(); // keep the dialog open until the server answers
                auth.setPasscode.mutate(null, {
                  onSuccess: () => {
                    setRemoveOpen(false);
                    resetAndClose();
                  },
                });
              }}
            >
              {auth.setPasscode.isPending && <Loader2 className="mr-1 size-4 animate-spin" aria-hidden />}
              {t("auth.removePasscode")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
