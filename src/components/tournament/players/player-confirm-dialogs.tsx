"use client";

// UX-003 (audit): extracted from players-tab.tsx — the drop and remove
// confirmations. Each owns its mutation; the drop keeps the one-tap-undo
// toast contract (restoring is exactly the inverse PATCH).

import { toast } from "sonner";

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
import { useEventActions } from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";
import type { ApiPlayer } from "@/lib/tournament/client";

export function DropPlayerDialog({
  eventId,
  target,
  onClose,
}: {
  eventId: string;
  target: ApiPlayer | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const actions = useEventActions(eventId);

  return (
    <AlertDialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("players.dropTitle", { name: target?.name ?? "" })}</AlertDialogTitle>
          <AlertDialogDescription>{t("players.dropDesc")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t("players.keepPlaying")}</AlertDialogCancel>
          <AlertDialogAction
            className="min-h-11"
            onClick={() => {
              const dropped = target;
              onClose();
              if (!dropped) return;
              actions.updatePlayer.mutate(
                { playerId: dropped.id, body: { dropped: true, checkedIn: false } },
                {
                  onSuccess: () => {
                    // Same one-tap-undo contract as seat swaps: restoring
                    // is exactly the inverse PATCH, so the toast can offer
                    // it honestly instead of a vague "done".
                    toast.success(t("players.droppedToast", { name: dropped.name }), {
                      duration: 8000,
                      action: {
                        label: t("toasts.undo"),
                        onClick: () =>
                          actions.updatePlayer.mutate({
                            playerId: dropped.id,
                            body: { dropped: false, checkedIn: false },
                          }),
                      },
                    });
                  },
                }
              );
            }}
          >
            {t("players.dropAction")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function RemovePlayerDialog({
  eventId,
  target,
  onClose,
}: {
  eventId: string;
  target: ApiPlayer | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const actions = useEventActions(eventId);

  return (
    <AlertDialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("players.removeTitle", { name: target?.name ?? "" })}</AlertDialogTitle>
          <AlertDialogDescription>{t("players.removeDesc")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            className="min-h-11 bg-destructive text-white hover:bg-destructive/90"
            onClick={() => {
              if (target) actions.deletePlayer.mutate(target.id);
              onClose();
            }}
          >
            {t("players.removeAction")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
