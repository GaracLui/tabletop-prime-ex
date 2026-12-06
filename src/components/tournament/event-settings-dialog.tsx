"use client";

// R69 — post-creation identity editing: name, game and the bilingual
// description. Identity fields only — round count and table sizes drive the
// pairing engine and must not change mid-tournament (create them right, or
// duplicate the event). Bilingual model: `description` is the default every
// viewer sees; `descriptionEs` overrides it for Spanish viewers when filled.
// Empty either field and it just disappears from the venue/share message.

import { useState } from "react";
import { Loader2, Settings2 } from "lucide-react";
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
import { useUpdateEvent } from "@/hooks/use-tournament";
import { RecoveryEntryRow } from "@/components/tournament/recovery-key";
import { useI18n } from "@/lib/i18n";
import type { ApiEventDetail } from "@/lib/tournament/client";

/** Same limits as the PATCH schema — instant feedback, server re-validates. */
const NAME_MAX = 80;
const DESC_MAX = 2000;

export function EventSettingsDialog({ event }: { event: ApiEventDetail }) {
  const { t } = useI18n();
  const updateEvent = useUpdateEvent(event.id);
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="min-h-11 gap-2" aria-label={t("eventSettings.open")}>
          <Settings2 className="size-4" aria-hidden />
          <span className="hidden sm:inline">{t("eventSettings.open")}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto scroll-slim sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("eventSettings.title")}</DialogTitle>
          <DialogDescription>{t("eventSettings.desc")}</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open — draft state resets fresh on every open,
            same pattern as the share dialog's public-address editor. */}
        {open && (
          <EventSettingsFields
            event={event}
            onDone={() => setOpen(false)}
            pending={updateEvent.isPending}
          />
        )}
        {/* R104 — device recovery lives in settings too: the workspace is
            where "losing the browser" hurts, so the save/restore entry sits
            one dialog away from the event it protects. */}
        <RecoveryEntryRow testIdPrefix="settings" />
      </DialogContent>
    </Dialog>
  );
}

function EventSettingsFields({
  event,
  onDone,
  pending,
}: {
  event: ApiEventDetail;
  onDone: () => void;
  pending: boolean;
}) {
  const { t } = useI18n();
  const updateEvent = useUpdateEvent(event.id);

  const [name, setName] = useState(event.name);
  const [gameName, setGameName] = useState(event.gameName);
  const [description, setDescription] = useState(event.description ?? "");
  const [descriptionEs, setDescriptionEs] = useState(event.descriptionEs ?? "");

  const nameInvalid = name.trim().length < 1 || name.trim().length > NAME_MAX;
  const gameInvalid = gameName.trim().length < 1 || gameName.trim().length > NAME_MAX;
  const descInvalid = description.length > DESC_MAX || descriptionEs.length > DESC_MAX;
  const changed =
    name.trim() !== event.name ||
    gameName.trim() !== event.gameName ||
    (description.trim() || null) !== event.description ||
    (descriptionEs.trim() || null) !== event.descriptionEs;
  const canSave = !nameInvalid && !gameInvalid && !descInvalid && changed && !updateEvent.isPending && !pending;

  function save() {
    updateEvent.mutate(
      {
        name: name.trim(),
        gameName: gameName.trim(),
        description: description.trim() || null,
        descriptionEs: descriptionEs.trim() || null,
      },
      {
        onSuccess: () => {
          toast.success(t("eventSettings.saved"));
          onDone();
        },
        onError: (err) => toast.error(err.message || t("eventSettings.failed")),
      }
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) save();
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="event-name">{t("eventSettings.name")}</Label>
        <Input
          id="event-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={NAME_MAX}
          required
          aria-invalid={nameInvalid}
        />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="event-game">{t("eventSettings.game")}</Label>
        <Input
          id="event-game"
          value={gameName}
          onChange={(e) => setGameName(e.target.value)}
          maxLength={NAME_MAX}
          required
          aria-invalid={gameInvalid}
        />
      </div>

      <div className="grid gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <Label htmlFor="event-desc">{t("eventSettings.descEn")}</Label>
          <span className="text-[10px] tabular-nums text-muted-foreground">
            {description.length}/{DESC_MAX}
          </span>
        </div>
        <Textarea
          id="event-desc"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          placeholder={t("eventSettings.descPlaceholder")}
          aria-invalid={descInvalid}
          className="resize-y"
        />
        <p className="text-xs text-muted-foreground">{t("eventSettings.descHint")}</p>
      </div>

      <div className="grid gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <Label htmlFor="event-desc-es" className="gap-2">
            {t("eventSettings.descEs")}
          </Label>
          <span className="text-[10px] tabular-nums text-muted-foreground">
            {descriptionEs.length}/{DESC_MAX}
          </span>
        </div>
        <Textarea
          id="event-desc-es"
          value={descriptionEs}
          onChange={(e) => setDescriptionEs(e.target.value)}
          rows={3}
          placeholder={t("eventSettings.descEsPlaceholder")}
          aria-invalid={descInvalid}
          className="resize-y"
        />
        <p className="text-xs text-muted-foreground">{t("eventSettings.descEsHint")}</p>
      </div>

      <DialogFooter>
        <Button type="submit" className="min-h-11 w-full gap-2 sm:w-auto" disabled={!canSave}>
          {updateEvent.isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            t("eventSettings.save")
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}
