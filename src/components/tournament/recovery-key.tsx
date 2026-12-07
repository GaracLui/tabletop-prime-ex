"use client";

// R104 — Event recovery UI: the pocket-key export/import surface.
//
// Three pieces, one philosophy — the organizer holds their ownership the
// same way they hold their event codes:
//   - RecoveryKeyDialog   EXPORT: show + copy + QR the device key in the
//     ttp1_ pocket format (claim-time ritual mode = "save this now").
//   - RecoveryImportDialog IMPORT: paste a pocket key → adopt it as this
//     device's owner key → "Your events" returns (owned flags are pure
//     server hash checks — zero server involvement).
//   - RecoveryEntryRow    the small entry row reused on the landing (device
//     context) and in the event settings dialog.
//
// Hard rules honored here:
//   - the raw key never goes anywhere except the existing x-owner-key
//     header; export is display-only;
//   - the QR is opt-in and labeled "treat like a password" — a camera can
//     capture it;
//   - import REPLACES the device key with an explicit overwrite warning
//     (R105 may add a merge/rebind endpoint; today honesty beats magic);
//   - every usage ping is fire-and-forget (usage-client contract).

import { useEffect, useMemo, useState } from "react";
import { useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { KeyRound, Loader2, QrCode } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { useToMessage } from "@/hooks/use-tournament";
import { copyText } from "@/lib/clipboard";
import { formatRecoveryKey, parseRecoveryKey } from "@/lib/owner-recovery";
import {
  adoptOwnerKey,
  getOwnerKey,
  isRecoveryKeySaved,
  listEvents,
  markRecoveryKeySaved,
  rebindEvents,
} from "@/lib/tournament/client";
import { pingUsage } from "@/lib/usage-client";

/** React-safe read of the device-local saved flag: server snapshot is false
 * (no localStorage on the server → no hydration mismatch), and any save/import
 * dispatches the module event so open dialogs refresh without effects. */
const RECOVERY_SAVED_EVENT = "ttprime:recovery-saved";
function notifyRecoverySaved() {
  try {
    window.dispatchEvent(new Event(RECOVERY_SAVED_EVENT));
  } catch {
    /* non-browser context — nothing to notify */
  }
}
export function useRecoverySaved(): boolean {
  return useSyncExternalStore(
    (onStoreChange) => {
      window.addEventListener(RECOVERY_SAVED_EVENT, onStoreChange);
      window.addEventListener("storage", onStoreChange);
      return () => {
        window.removeEventListener(RECOVERY_SAVED_EVENT, onStoreChange);
        window.removeEventListener("storage", onStoreChange);
      };
    },
    () => isRecoveryKeySaved(),
    () => false
  );
}

/** Shared entry row: landing (device context) + event settings dialog. */
export function RecoveryEntryRow({ testIdPrefix }: { testIdPrefix: "landing" | "settings" }) {
  const { t } = useI18n();
  const saved = useRecoverySaved();
  const [which, setWhich] = useState<null | "export" | "import" | "rebind">(null);

  const close = () => setWhich(null);

  return (
    <div
      className="flex flex-col gap-2 rounded-xl border bg-card/80 p-3"
      data-testid={`${testIdPrefix}-recovery-row`}
    >
      <p className="flex items-center gap-1.5 text-sm font-semibold">
        <KeyRound className="size-4 text-primary" aria-hidden />
        {t("recovery.entryTitle")}
        {saved ? (
          <Badge variant="secondary" className="ms-1" data-testid={`${testIdPrefix}-recovery-saved-badge`}>
            {t("recovery.savedBadge")}
          </Badge>
        ) : (
          <Badge variant="outline" className="ms-1 border-amber-500/60 text-amber-700 dark:text-amber-400" data-testid={`${testIdPrefix}-recovery-unsaved-badge`}>
            {t("recovery.unsavedBadge")}
          </Badge>
        )}
      </p>
      <p className="text-xs text-muted-foreground">{t("recovery.entryDesc")}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 gap-1.5"
          onClick={() => setWhich("export")}
          data-testid={`${testIdPrefix}-recovery-export`}
        >
          <KeyRound className="size-4" aria-hidden />
          {t("recovery.exportAction")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 gap-1.5"
          onClick={() => setWhich("import")}
          data-testid={`${testIdPrefix}-recovery-import`}
        >
          {t("recovery.importAction")}
        </Button>
        {/* R106 rebind — the merge direction: pull ANOTHER key's events onto
            this device's own key (import adopts the pasted key instead). */}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 gap-1.5"
          onClick={() => setWhich("rebind")}
          data-testid={`${testIdPrefix}-recovery-rebind`}
        >
          {t("recovery.rebindAction")}
        </Button>
      </div>
      <RecoveryKeyDialog open={which === "export"} onOpenChange={(o) => (!o ? close() : undefined)} />
      <RecoveryImportDialog open={which === "import"} onOpenChange={(o) => (o ? null : close())} />
      <RecoveryRebindDialog open={which === "rebind"} onOpenChange={(o) => (o ? null : close())} />
    </div>
  );
}

/** EXPORT — show the device key in pocket format. `ritual` renders the
 * claim-time variant ("save this now" copy, checkbox gates the Done).
 * Inner content mounts ONLY while open (EventSettingsFields pattern): every
 * open starts with fresh draft state, no reset effects. */
export function RecoveryKeyDialog({
  open,
  onOpenChange,
  ritual = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ritual?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-md" data-testid="recovery-export-dialog">
        {open && <RecoveryKeyExport ritual={ritual} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RecoveryKeyExport({ ritual, onDone }: { ritual: boolean; onDone: () => void }) {
  const { t } = useI18n();
  const [savedChecked, setSavedChecked] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);

  const display = useMemo(() => {
    try {
      return formatRecoveryKey(getOwnerKey());
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (!showQr || !display) return;
    let alive = true;
    void QRCode.toDataURL(display, { margin: 1, width: 360 })
      .then((url: string) => {
        if (alive) setQrDataUrl(url);
      })
      .catch(() => {
        /* QR is optional — copy remains the primary path */
      });
    return () => {
      alive = false;
    };
  }, [showQr, display]);

  const confirmSaved = () => {
    markRecoveryKeySaved();
    notifyRecoverySaved();
    // "Exported" means the organizer confirmed possession of the key —
    // exactly the demand signal Phase 2 needs. One ping per confirmed
    // checkbox (no `once` dedup — each dialog open is one honest event).
    pingUsage("recovery_key_exported");
  };

  const copy = async () => {
    if (!display) return;
    const done = await copyText(display);
    if (done) toast.success(t("recovery.copied"));
    else toast.error(t("recovery.copyFailed"));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{ritual ? t("recovery.ritualTitle") : t("recovery.exportTitle")}</DialogTitle>
        <DialogDescription>{ritual ? t("recovery.ritualDesc") : t("recovery.exportDesc")}</DialogDescription>
      </DialogHeader>
      {display ? (
        <>
            <div
              data-testid="recovery-key-display"
              role="textbox"
              aria-readonly="true"
              aria-label={t("recovery.keyAria")}
              tabIndex={0}
              className="break-all rounded-lg border bg-muted/40 p-3 font-mono text-sm leading-relaxed select-all"
            >
              {display}
            </div>
            <p className="text-xs text-muted-foreground">{t("recovery.exportHint")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" className="min-h-11 gap-1.5" onClick={copy} data-testid="recovery-copy">
                {t("recovery.copy")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 gap-1.5"
                onClick={() => setShowQr((v) => !v)}
                aria-expanded={showQr}
                data-testid="recovery-qr-toggle"
              >
                <QrCode className="size-4" aria-hidden />
                {t("recovery.qrAction")}
              </Button>
            </div>
            {showQr && (
              <div className="flex flex-col items-center gap-2 rounded-lg border p-3" data-testid="recovery-qr">
                {qrDataUrl ? (
                  // The QR encodes the key itself — an opt-in visual backup,
                  // never rendered by default (a camera can capture it).
                  <img src={qrDataUrl} alt={t("recovery.qrAria")} width={176} height={176} className="size-44 rounded-md bg-white p-1" />
                ) : (
                  <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
                )}
                <p className="text-center text-[11px] text-muted-foreground">{t("recovery.qrNote")}</p>
              </div>
            )}
            <Separator />
            <div className="flex items-start gap-2">
              <Checkbox
                id="recovery-saved"
                checked={savedChecked}
                onCheckedChange={(v) => {
                  const checked = v === true;
                  setSavedChecked(checked);
                  if (checked) confirmSaved();
                }}
                data-testid="recovery-saved-checkbox"
              />
              <Label htmlFor="recovery-saved" className="text-sm font-normal leading-snug">
                {t("recovery.savedLabel")}
              </Label>
            </div>
            <DialogFooter>
              <Button
                type="button"
                className="min-h-11 w-full gap-2 sm:w-auto"
                disabled={!savedChecked}
                onClick={onDone}
                data-testid="recovery-done"
              >
                {t("recovery.done")}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <p className="text-sm text-destructive" data-testid="recovery-export-unavailable">
            {t("recovery.exportUnavailable")}
          </p>
        )}
    </>
  );
}

/** REBIND (R106) — paste the OTHER device's pocket key; the events it owns
 * MOVE onto this device's own key (server-side POST /api/owner/rebind).
 * Unlike import, this device's key does NOT change — the two lists merge
 * here instead of the identity swapping. Honest cost, stated in the warning:
 * the other device's list empties; undo = rebind from that device.
 * Inner content mounts only while open — fresh draft state per open. */
export function RecoveryRebindDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-md" data-testid="recovery-rebind-dialog">
        {open && <RecoveryRebindInner onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RecoveryRebindInner({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const toMessage = useToMessage();
  const queryClient = useQueryClient();
  const [pasted, setPasted] = useState("");
  const [pending, setPending] = useState(false);

  const parsed = useMemo(() => (pasted.trim() ? parseRecoveryKey(pasted) : null), [pasted]);
  const parseFailed = parsed !== null && !parsed.ok;

  const confirm = async () => {
    if (!parsed || !parsed.ok || pending) return;
    setPending(true);
    try {
      const result = await rebindEvents(parsed.key);
      if (result.same) {
        toast.info(t("recovery.rebindSame"));
      } else {
        // Server-side telemetry (owner_rebind / owner_rebind_events) already
        // counted the move — nothing to ping here.
        toast.success(t("recovery.rebindSuccess", { n: result.merged }));
      }
      await queryClient.invalidateQueries({ queryKey: ["events"] });
      onDone();
    } catch (err) {
      const code = (err as { code?: string }).code;
      // Localize the known honest-zero case; everything else passes the
      // server's message through (rate limits, network, etc.).
      if (code === "REBIND_NO_EVENTS") toast.info(t("recovery.rebindNone"));
      else toast.error(toMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("recovery.rebindTitle")}</DialogTitle>
        <DialogDescription>{t("recovery.rebindDesc")}</DialogDescription>
      </DialogHeader>
      <Textarea
        value={pasted}
        onChange={(e) => setPasted(e.target.value)}
        placeholder={t("recovery.importPlaceholder")}
        aria-label={t("recovery.rebindAria")}
        aria-invalid={parseFailed}
        spellCheck={false}
        autoCorrect="off"
        rows={4}
        className="resize-y font-mono text-sm"
        data-testid="recovery-rebind-input"
      />
      {parseFailed && (
        <p className="text-xs text-destructive" data-testid="recovery-rebind-error">
          {t("recovery.parseError")}
        </p>
      )}
      {parsed && parsed.ok && (
        <p className="text-xs text-muted-foreground" data-testid="recovery-rebind-ok">
          {t("recovery.parseOk")}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t("recovery.parseHint")}</p>
      {/* The honest cost of rebinding: this is a MOVE, not a copy — the
          other device's "Your events" empties by design. */}
      <div
        role="note"
        className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
        data-testid="recovery-rebind-warning"
      >
        {t("recovery.rebindWarning")}
      </div>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={onDone}
          disabled={pending}
        >
          {t("recovery.cancel")}
        </Button>
        <Button
          type="button"
          className="min-h-11 gap-2"
          onClick={() => void confirm()}
          disabled={!parsed || !parsed.ok || pending}
          data-testid="recovery-rebind-confirm"
        >
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {t("recovery.rebindConfirm")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** IMPORT — paste a pocket key, adopt it as this device's owner key, then
 * honestly report what it owns (list refetch reflects the new identity).
 * Inner content mounts only while open — fresh draft state per open. */
export function RecoveryImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-md" data-testid="recovery-import-dialog">
        {open && <RecoveryImportInner onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RecoveryImportInner({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const toMessage = useToMessage();
  const queryClient = useQueryClient();
  const [pasted, setPasted] = useState("");
  const [pending, setPending] = useState(false);

  const parsed = useMemo(() => (pasted.trim() ? parseRecoveryKey(pasted) : null), [pasted]);
  const parseFailed = parsed !== null && !parsed.ok;

  const confirm = async () => {
    if (!parsed || !parsed.ok || pending) return;
    setPending(true);
    try {
      adoptOwnerKey(parsed.key);
      markRecoveryKeySaved();
      notifyRecoverySaved();
      // Verify with the NEW identity before promising anything: owned flags
      // are server hash checks, so this is the honest result, not a guess.
      const events = await listEvents();
      const owned = events.filter((e) => e.owned).length;
      if (owned > 0) {
        pingUsage("recovery_key_imported");
        toast.success(t("recovery.importSuccess", { n: owned }));
      } else {
        pingUsage("recovery_import_empty");
        toast.info(t("recovery.importEmpty"));
      }
      await queryClient.invalidateQueries({ queryKey: ["events"] });
      onDone();
    } catch (err) {
      toast.error(toMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("recovery.importTitle")}</DialogTitle>
        <DialogDescription>{t("recovery.importDesc")}</DialogDescription>
      </DialogHeader>
      <Textarea
        value={pasted}
        onChange={(e) => setPasted(e.target.value)}
        placeholder={t("recovery.importPlaceholder")}
        aria-label={t("recovery.importAria")}
        aria-invalid={parseFailed}
        spellCheck={false}
        autoCorrect="off"
        rows={4}
        className="resize-y font-mono text-sm"
        data-testid="recovery-import-input"
      />
      {parseFailed && (
        <p className="text-xs text-destructive" data-testid="recovery-import-error">
          {t("recovery.parseError")}
        </p>
      )}
      {parsed && parsed.ok && (
        <p className="text-xs text-muted-foreground" data-testid="recovery-import-ok">
          {t("recovery.parseOk")}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t("recovery.parseHint")}</p>
      {/* Replace warning: always visible while the parse is valid — the
          honest cost of the pre-R105 replace semantics. */}
      <div
        role="note"
        className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
        data-testid="recovery-import-warning"
      >
        {t("recovery.importWarning")}
      </div>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={onDone}
          disabled={pending}
        >
          {t("recovery.cancel")}
        </Button>
        <Button
          type="button"
          className="min-h-11 gap-2"
          onClick={() => void confirm()}
          disabled={!parsed || !parsed.ok || pending}
          data-testid="recovery-import-confirm"
        >
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {t("recovery.importConfirm")}
        </Button>
      </DialogFooter>
    </>
  );
}
