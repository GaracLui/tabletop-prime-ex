"use client";

// UX-003 (audit): extracted from players-tab.tsx — the per-player rename and
// group (pool) edit dialogs. Value state stays in the tab (it is seeded from
// the row when the target is set); each dialog owns its mutation and its IME
// guard (UX-002: Enter during CJK composition confirms a candidate, never
// submits).

import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useEventActions } from "@/hooks/use-tournament";
import { useI18n } from "@/lib/i18n";
import type { ApiPlayer } from "@/lib/tournament/client";

export function RenamePlayerDialog({
  eventId,
  target,
  value,
  onValueChange,
  onClose,
}: {
  eventId: string;
  target: ApiPlayer | null;
  value: string;
  onValueChange: (value: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const actions = useEventActions(eventId);

  function save() {
    if (!target) return;
    actions.updatePlayer.mutate(
      { playerId: target.id, body: { name: value.trim() } },
      {
        onSuccess: () => {
          toast.success(t("players.renamed"));
          onClose();
        },
      }
    );
  }

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("players.renameTitle")}</DialogTitle>
          <DialogDescription>{t("players.renameDesc")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="rename-player">{t("players.playerName")}</Label>
          <Input
            id="rename-player"
            value={value}
            onChange={(e) => onValueChange(e.target.value)}
            maxLength={40}
            autoComplete="off"
            onKeyDown={(e) => {
              // IME guard: Enter during CJK composition (isComposing / keyCode 229)
              // confirms a candidate, not the edit — never submit then.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              // Same pending-guard as the Save button — Enter must not bypass it.
              if (e.key === "Enter" && target && value.trim() && !actions.updatePlayer.isPending) save();
            }}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" className="min-h-11" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            className="min-h-11"
            disabled={!value.trim() || value.trim() === target?.name || actions.updatePlayer.isPending}
            onClick={save}
          >
            {actions.updatePlayer.isPending && <Loader2 className="me-1 size-4 animate-spin" aria-hidden />}
            {t("players.saveName")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Group (pool) dialog — same pattern as rename: mounted while a target is
// set, datalist offers the labels already in play.
export function PlayerGroupDialog({
  eventId,
  target,
  value,
  onValueChange,
  onClose,
  existingGroups,
}: {
  eventId: string;
  target: ApiPlayer | null;
  value: string;
  onValueChange: (value: string) => void;
  onClose: () => void;
  existingGroups: string[];
}) {
  const { t } = useI18n();
  const actions = useEventActions(eventId);

  function saveGroup() {
    if (!target) return;
    const label = value.trim();
    if (label === (target.group ?? "")) return;
    actions.updatePlayer.mutate(
      { playerId: target.id, body: { group: label || null } },
      {
        onSuccess: () => {
          toast.success(t("groups.saved"));
          onClose();
        },
      }
    );
  }

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("groups.editTitle")}</DialogTitle>
          <DialogDescription>{t("groups.editDesc")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="player-group">{t("groups.fieldLabel")}</Label>
          <Input
            id="player-group"
            list="existing-group-options"
            value={value}
            onChange={(e) => onValueChange(e.target.value)}
            maxLength={40}
            placeholder={t("groups.placeholder")}
            autoComplete="off"
            onKeyDown={(e) => {
              // IME guard: Enter during CJK composition (isComposing / keyCode 229)
              // confirms a candidate, not the edit — never submit then.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              // Same pending-guard as the Save button — Enter must not bypass it.
              if (e.key === "Enter" && target && !actions.updatePlayer.isPending) saveGroup();
            }}
          />
          <datalist id="existing-group-options">
            {existingGroups.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </div>
        <DialogFooter>
          {target?.group && (
            <Button
              variant="outline"
              className="min-h-11"
              disabled={actions.updatePlayer.isPending}
              onClick={() => {
                if (!target) return;
                actions.updatePlayer.mutate(
                  { playerId: target.id, body: { group: null } },
                  {
                    onSuccess: () => {
                      toast.success(t("groups.saved"));
                      onClose();
                    },
                  }
                );
              }}
            >
              {t("groups.clear")}
            </Button>
          )}
          <Button
            className="min-h-11"
            disabled={!target || value.trim() === (target?.group ?? "") || actions.updatePlayer.isPending}
            onClick={saveGroup}
          >
            {actions.updatePlayer.isPending && <Loader2 className="me-1 size-4 animate-spin" aria-hidden />}
            {t("groups.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
