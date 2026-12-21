"use client";

// Staff accounts UI — the real account layer (priority ③).
//
// Three surfaces live here:
// 1. StaffTeamBlock (organizer): create named members, hand out 6-digit
//    codes (shown ONCE), deactivate/reactivate, regenerate codes, remove.
//    Lives in the Judge calls tab sidebar — right where the codes are used.
// 2. StaffSignInDialog: pick your name, type your code, verified by the
//    server; the identity rides every request from this device.
// 3. StaffSignInForm: the shared form (dialog + lock screen staff tab).

import { useState } from "react";
import {
  BadgeCheck,
  ClipboardList,
  Copy,
  KeyRound,
  Loader2,
  Power,
  ShieldCheck,
  Trash2,
  UserCog,
  UserRound,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollRegion } from "@/components/ui/scroll-region";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  useStaffActions,
  useStaffIdentity,
  useStaffList,
  useStaffNames,
} from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";
import { copyText } from "@/lib/clipboard";
import type { ApiEventDetail } from "@/lib/tournament/client";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Shared sign-in form (dialog + lock screen)
// ---------------------------------------------------------------------------

export function StaffSignInForm({
  eventId,
  onSuccess,
  autoFocusCode = false,
}: {
  eventId: string;
  onSuccess: () => void;
  autoFocusCode?: boolean;
}) {
  const { t } = useI18n();
  const { data, isLoading, isError } = useStaffNames(eventId);
  const identity = useStaffIdentity(eventId);
  const [staffId, setStaffId] = useState("");
  const [code, setCode] = useState("");

  const names = data?.staff ?? [];
  const canSubmit = !!staffId && code.trim().length > 0 && !identity.signIn.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    identity.signIn.mutate(
      { staffId, code: code.trim() },
      { onSuccess: () => onSuccess() }
    );
  };

  if (isLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
      </div>
    );
  }

  if (isError || names.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
        {t("staff.noAccounts")}
      </p>
    );
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="grid gap-1.5">
        <Label htmlFor="staff-pick">{t("staff.pickLabel")}</Label>
        <select
          id="staff-pick"
          value={staffId}
          onChange={(e) => setStaffId(e.target.value)}
          className="min-h-11 w-full rounded-md border bg-background px-3 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="" disabled>
            {t("staff.pickPlaceholder")}
          </option>
          {names.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
              {m.role === "ORGANIZER" ? ` — ${t("staff.roleOrganizer")}` : ""}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="staff-code">{t("staff.codeLabel")}</Label>
        <Input
          id="staff-code"
          type="password"
          inputMode="numeric"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder={t("staff.codePlaceholder")}
          autoComplete="current-password"
          className="min-h-11 font-mono tracking-[0.3em]"
          autoFocus={autoFocusCode}
          aria-invalid={identity.signIn.isError}
        />
        {identity.signIn.isError && (
          <p className="text-xs font-medium text-destructive" role="alert">
            {t("staff.codeInvalid")}
          </p>
        )}
      </div>
      <Button type="submit" className="min-h-11 w-full gap-2" disabled={!canSubmit}>
        {identity.signIn.isPending ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <BadgeCheck className="size-4" aria-hidden />
        )}
        {t("staff.signInBtn")}
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Sign-in dialog (judge queue "who" area)
// ---------------------------------------------------------------------------

export function StaffSignInDialog({
  event,
  open,
  onOpenChange,
}: {
  event: ApiEventDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        {open && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <UserCog className="size-5 text-primary" aria-hidden />
                {t("staff.signInTitle")}
              </DialogTitle>
              <DialogDescription>{t("staff.signInDesc")}</DialogDescription>
            </DialogHeader>
            <StaffSignInForm eventId={event.id} onSuccess={() => onOpenChange(false)} />
            <DialogFooter>
              <p className="text-xs leading-relaxed text-muted-foreground">{t("staff.signInHint")}</p>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Staff team management (organizer, judge calls tab sidebar)
// ---------------------------------------------------------------------------

interface FreshCode {
  name: string;
  code: string;
  reset: boolean;
}

export function StaffTeamBlock({ event }: { event: ApiEventDetail }) {
  const { t } = useI18n();
  const { data, isLoading } = useStaffList(event.id);
  const actions = useStaffActions(event.id);
  const [name, setName] = useState("");
  const [role, setRole] = useState<"JUDGE" | "ORGANIZER">("JUDGE");
  const [addCanScore, setAddCanScore] = useState(false);
  const [fresh, setFresh] = useState<FreshCode | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ id: string; name: string } | null>(null);
  const [resetTarget, setResetTarget] = useState<{ id: string; name: string } | null>(null);

  const staff = data?.staff ?? [];
  const activeCount = staff.filter((s) => s.active).length;

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || actions.add.isPending) return;
    actions.add.mutate(
      { name: trimmed, role, canEnterScores: role === "JUDGE" ? addCanScore : undefined },
      {
        onSuccess: (member) => {
          setFresh({ name: member.name, code: member.code, reset: false });
          setName("");
          setAddCanScore(false);
        },
      }
    );
  };

  const copyCode = async (code: string) => {
    // Legacy-path clipboard helper: on plain-http LAN origins navigator.clipboard
    // is absent and the raw call threw — the fallback textarea still copies.
    await copyText(code);
  };

  return (
    <Card className="h-fit">
      <CardHeader className="p-4 sm:p-6 sm:pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <UserCog className="size-4 text-primary" aria-hidden />
          {t("staff.teamTitle")}
          {activeCount > 0 && (
            <span className="text-sm font-normal text-muted-foreground">({activeCount})</span>
          )}
        </CardTitle>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t("staff.teamHint")}</p>
      </CardHeader>
      <CardContent className="space-y-3 p-4 sm:p-6">
        {/* Fresh code hand-out — shown exactly once */}
        {fresh && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
            <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
              {fresh.reset ? t("staff.codeResetFor", { name: fresh.name }) : t("staff.codeFor", { name: fresh.name })}
            </p>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="font-mono text-2xl font-bold tracking-[0.3em] text-amber-950 dark:text-amber-100">
                {fresh.code}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon"
                  className="size-9 border-amber-300 dark:border-amber-700"
                  onClick={() => copyCode(fresh.code)}
                  aria-label={t("staff.copyCodeAria")}
                >
                  <Copy className="size-4" aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-9 px-2 text-xs text-amber-900 dark:text-amber-200"
                  onClick={() => setFresh(null)}
                >
                  {t("staff.codeDone")}
                </Button>
              </div>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
              {t("staff.codeOnceNote")}
            </p>
          </div>
        )}

        {isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-3/4" />
          </div>
        ) : staff.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-center text-sm text-muted-foreground">
            {t("staff.teamEmpty")}
          </p>
        ) : (
          // R107: staff roster scrolls on its own — focusable named region.
          <ScrollRegion className="max-h-64 overflow-y-auto scroll-slim pe-1" label={t("staff.teamAria")}>
            <ul className="space-y-1.5">
            {staff.map((member) => (
              <li
                key={member.id}
                className={cn(
                  "flex items-center gap-2 rounded-lg border p-2",
                  !member.active && "opacity-55"
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                    <UserRound className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{member.name}</span>
                    {member.role === "ORGANIZER" ? (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                        <ShieldCheck className="size-2.5" aria-hidden />
                        {t("staff.roleOrganizer")}
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {t("staff.roleJudge")}
                      </span>
                    )}
                    {member.role !== "ORGANIZER" && member.canEnterScores && (
                      <span
                        className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                        title={t("staff.canScoreHint")}
                      >
                        <ClipboardList className="size-2.5" aria-hidden />
                        {t("staff.scorerBadge")}
                      </span>
                    )}
                  </p>
                  {!member.active && <p className="text-[11px] text-muted-foreground">{t("staff.inactiveNote")}</p>}
                  {member.active && member.role === "ORGANIZER" && (
                    <p className="text-[11px] text-muted-foreground">{t("staff.canScoreImplicit")}</p>
                  )}
                </div>
                {member.active && member.role === "JUDGE" && (
                  <Switch
                    checked={member.canEnterScores}
                    onCheckedChange={(checked) =>
                      actions.update.mutate({ staffId: member.id, body: { canEnterScores: checked } })
                    }
                    disabled={actions.update.isPending}
                    aria-label={t("staff.canScoreAria", { name: member.name })}
                    className="shrink-0"
                  />
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "size-9 shrink-0 text-muted-foreground hover:text-foreground",
                    !member.active && "text-emerald-600 hover:text-emerald-700"
                  )}
                  onClick={() =>
                    actions.update.mutate({ staffId: member.id, body: { active: !member.active } })
                  }
                  disabled={actions.update.isPending}
                  aria-label={
                    member.active
                      ? t("staff.deactivateAria", { name: member.name })
                      : t("staff.reactivateAria", { name: member.name })
                  }
                >
                  <Power className="size-3.5" aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-9 shrink-0 text-muted-foreground hover:text-foreground"
                  onClick={() => setResetTarget({ id: member.id, name: member.name })}
                  disabled={actions.update.isPending}
                  aria-label={t("staff.resetCodeAria", { name: member.name })}
                >
                  <KeyRound className="size-3.5" aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-9 shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() => setRemoveTarget({ id: member.id, name: member.name })}
                  disabled={actions.remove.isPending}
                  aria-label={t("staff.removeAria", { name: member.name })}
                >
                  <Trash2 className="size-3.5" aria-hidden />
                </Button>
              </li>
            ))}
            </ul>
          </ScrollRegion>
        )}

        {/* Add member */}
        <form onSubmit={add} className="space-y-2 border-t pt-3">
          <Label htmlFor="staff-new-name" className="text-xs">
            {t("staff.addLabel")}
          </Label>
          <Input
            id="staff-new-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("staff.addPlaceholder")}
            maxLength={40}
            className="min-h-10"
          />
          <div className="flex items-center gap-1.5" role="radiogroup" aria-label={t("staff.roleAria")}>
            {(["JUDGE", "ORGANIZER"] as const).map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={role === r}
                onClick={() => setRole(r)}
                className={cn(
                  "min-h-9 flex-1 rounded-md border px-2 text-xs font-medium transition-colors",
                  role === r
                    ? "border-primary/50 bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-muted"
                )}
              >
                {r === "JUDGE" ? t("staff.roleJudge") : t("staff.roleOrganizer")}
              </button>
            ))}
          </div>
          {role === "JUDGE" && (
            <div className="flex items-start justify-between gap-2 rounded-md border border-dashed p-2">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-xs font-medium">
                  <ClipboardList className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  {t("staff.canScore")}
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{t("staff.canScoreHint")}</p>
              </div>
              <Switch
                checked={addCanScore}
                onCheckedChange={setAddCanScore}
                aria-label={t("staff.canScore")}
                className="shrink-0"
              />
            </div>
          )}
          <Button type="submit" className="min-h-10 w-full gap-1.5" disabled={!name.trim() || actions.add.isPending}>
            {actions.add.isPending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <UserCog className="size-4" aria-hidden />
            )}
            {t("staff.addBtn")}
          </Button>
        </form>
      </CardContent>

      {/* Remove confirm */}
      <AlertDialog open={!!removeTarget} onOpenChange={(o) => !o && setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("staff.removeTitle", { name: removeTarget?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("staff.removeDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11 bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                if (removeTarget) actions.remove.mutate(removeTarget.id);
                setRemoveTarget(null);
              }}
            >
              {t("staff.removeAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reset code confirm */}
      <AlertDialog open={!!resetTarget} onOpenChange={(o) => !o && setResetTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("staff.resetTitle", { name: resetTarget?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("staff.resetDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={() => {
                if (resetTarget) {
                  actions.update.mutate(
                    { staffId: resetTarget.id, body: { resetCode: true } },
                    {
                      onSuccess: (member) => {
                        if (member.code) setFresh({ name: member.name, code: member.code, reset: true });
                      },
                    }
                  );
                }
                setResetTarget(null);
              }}
            >
              {t("staff.resetAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
