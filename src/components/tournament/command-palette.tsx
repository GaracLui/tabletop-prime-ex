"use client";

// ⌘K command palette (round 32): one keystroke to jump between tabs, find a
// player, fire lifecycle actions or open the venue screen. Role-aware by
// construction — staff devices get navigation/links/sign-out only, exactly
// like the workspace surfaces they mirror; lifecycle items render from the
// same status conditions as the header buttons, so the palette never offers
// an action the server would refuse.

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useTheme } from "next-themes";
import {
  BellRing,
  ClipboardList,
  Command as CommandIcon,
  ExternalLink,
  Flag,
  ListOrdered,
  LogOut,
  MonitorPlay,
  Moon,
  Play,
  RotateCcw,
  Shuffle,
  Sun,
  Trophy,
  Undo2,
  User,
  UserCheck,
  Users,
} from "lucide-react";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { useI18n } from "@/lib/i18n";
import { copyText } from "@/lib/clipboard";
import type { ApiEventDetail } from "@/lib/tournament/client";
import type { WorkspaceTab } from "@/components/tournament/command-center";

interface CommandPaletteProps {
  event: ApiEventDetail;
  /** Full organizer control vs staff sign-in (mirrors the workspace authority). */
  authority: "organizer" | "staff";
  onNavigate: (tab: WorkspaceTab) => void;
  onSetStatus: (status: "DRAFT" | "CHECK_IN" | "ACTIVE" | "FINISHED") => void;
  statusPending: boolean;
  onQuickPair: () => void;
  quickPairPending: boolean;
  onSignOut: () => void;
  signOutPending: boolean;
  /** Deep link: navigate to Players AND open that player's journey dialog
   *  (the workspace owns the state; the tab consumes it on mount). */
  onFocusPlayer: (playerId: string) => void;
}

const TAB_I18N: Record<WorkspaceTab, string> = {
  rounds: "workspace.tabRounds",
  scoring: "workspace.tabScoring",
  standings: "workspace.tabStandings",
  players: "workspace.tabPlayers",
  judges: "workspace.tabJudges",
} as const;

export function CommandPalette({
  event,
  authority,
  onNavigate,
  onSetStatus,
  statusPending,
  onQuickPair,
  quickPairPending,
  onSignOut,
  signOutPending,
  onFocusPlayer,
}: CommandPaletteProps) {
  const { t, lang } = useI18n();
  const { resolvedTheme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);

  // ⌘K / Ctrl+K toggles from anywhere in the workspace. preventDefault keeps
  // Chrome's address-bar Ctrl+K focus from stealing the keystroke.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const run = useCallback((action: () => void) => {
    setOpen(false);
    action();
  }, []);

  const unresolvedCount = useMemo(
    () =>
      event.rounds.reduce(
        (sum, r) =>
          sum + r.stats.pending + r.stats.disputed + (r.stats.total - r.stats.locked - r.stats.pending - r.stats.disputed),
        0
      ),
    [event.rounds]
  );

  const canPairNext = event.status === "ACTIVE" && event.currentRound < event.totalRounds;
  const shareBase = event.publicBaseUrl || (typeof window !== "undefined" ? window.location.origin : "");

  const copyShareLink = useCallback(async () => {
    // lang rides along (round 41): the pasted link opens the venue in the
    // organizer's language (applied transiently on the venue side).
    const url = `${shareBase}/#/share/${event.eventCode}?lang=${lang}`;
    const ok = await copyText(url);
    if (ok) toast.success(t("share.linkCopied"));
    else toast.error(t("share.copyFailed"));
  }, [shareBase, event.eventCode, lang, t]);

  const openVenue = useCallback(() => {
    const url = `${shareBase}/#/share/${event.eventCode}?lang=${lang}`;
    window.open(url, "_blank", "noopener,noreferrer");
  }, [shareBase, event.eventCode, lang]);

  const navItems: Array<{ tab: WorkspaceTab; icon: typeof ListOrdered; badge?: number }> = [
    { tab: "rounds", icon: ListOrdered },
    { tab: "scoring", icon: ClipboardList, badge: unresolvedCount },
    { tab: "standings", icon: Trophy },
    { tab: "players", icon: Users },
    { tab: "judges", icon: BellRing, badge: undefined },
  ];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("palette.triggerAria")}
        aria-keyshortcuts="Meta+K Control+K"
        className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-lg border bg-muted/50 px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <CommandIcon className="size-4 shrink-0" aria-hidden />
        <span className="hidden sm:inline">{t("palette.triggerLabel")}</span>
        <kbd className="pointer-events-none hidden h-5 select-none items-center gap-0.5 rounded border bg-background px-1.5 font-mono text-[10px] font-semibold text-muted-foreground sm:inline-flex">
          ⌘K
        </kbd>
      </button>

      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title={t("palette.title")}
        description={t("palette.description")}
      >
        <CommandInput placeholder={t("palette.placeholder")} />
        <CommandList>
          <CommandEmpty>{t("palette.empty")}</CommandEmpty>

          {/* Go to — the five workspace tabs */}
          <CommandGroup heading={t("palette.groupNavigate")}>
            {navItems.map(({ tab, icon: Icon, badge }) => (
              <CommandItem
                key={tab}
                value={`${t(TAB_I18N[tab] as never)} ${tab}`}
                onSelect={() => run(() => onNavigate(tab))}
              >
                <Icon className="size-4" aria-hidden />
                <span>{t(TAB_I18N[tab] as never)}</span>
                {badge !== undefined && badge > 0 && (
                  <span className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-amber-500/90 px-1.5 text-[11px] font-semibold text-amber-950">
                    {badge}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>

          {/* Players — type a name, land on their journey. Staff included:
              the journey is read-only everywhere, so this is safe to offer. */}
          {event.players.length > 0 && (
            <CommandGroup heading={t("palette.groupPlayers")}>
              {event.players.map((player) => (
                <CommandItem
                  key={player.id}
                  value={`${player.name} ${t("palette.groupPlayers")}`}
                  onSelect={() => run(() => onFocusPlayer(player.id))}
                >
                  <User className="size-4" aria-hidden />
                  <span>{player.name}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {player.dropped
                      ? t("players.droppedHint")
                      : player.checkedIn
                        ? t("players.checkedIn")
                        : t("players.notCheckedIn")}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {/* Lifecycle actions — organizer only, same status gates as the
              header buttons. Staff devices never see this group. */}
          {authority === "organizer" && (
            <>
              <CommandSeparator />
              <CommandGroup heading={t("palette.groupActions")}>
                {event.status === "DRAFT" && (
                  <CommandItem
                    value={t("workspace.openCheckIn")}
                    disabled={statusPending}
                    onSelect={() => run(() => onSetStatus("CHECK_IN"))}
                  >
                    <UserCheck className="size-4" aria-hidden />
                    {t("workspace.openCheckIn")}
                  </CommandItem>
                )}
                {event.status === "CHECK_IN" && (
                  <CommandItem
                    value={t("workspace.backToDraft")}
                    disabled={statusPending}
                    onSelect={() => run(() => onSetStatus("DRAFT"))}
                  >
                    <Undo2 className="size-4" aria-hidden />
                    {t("workspace.backToDraft")}
                  </CommandItem>
                )}
                {(event.status === "DRAFT" || event.status === "CHECK_IN") && (
                  <CommandItem
                    value={t("workspace.startEvent")}
                    disabled={statusPending || event.checkedInCount < 2}
                    onSelect={() => run(() => onSetStatus("ACTIVE"))}
                  >
                    <Play className="size-4" aria-hidden />
                    {t("workspace.startEvent")}
                    {event.checkedInCount < 2 && (
                      <span className="ml-auto text-xs text-muted-foreground">{t("palette.needTwoCheckins")}</span>
                    )}
                  </CommandItem>
                )}
                {event.status === "ACTIVE" && (
                  <CommandItem
                    value={t("workspace.checkinDesk")}
                    disabled={statusPending}
                    onSelect={() => run(() => onSetStatus("CHECK_IN"))}
                  >
                    <UserCheck className="size-4" aria-hidden />
                    {t("workspace.checkinDesk")}
                  </CommandItem>
                )}
                {canPairNext && (
                  <CommandItem
                    value={t("palette.quickPair")}
                    disabled={statusPending || quickPairPending || unresolvedCount > 0}
                    onSelect={() => run(onQuickPair)}
                  >
                    <Shuffle className="size-4" aria-hidden />
                    {t("palette.quickPair")}
                    {unresolvedCount > 0 && (
                      <span className="ml-auto text-xs text-muted-foreground">
                        {t("workspace.awaitingMany", { count: unresolvedCount })}
                      </span>
                    )}
                  </CommandItem>
                )}
                {event.status === "ACTIVE" && (
                  <CommandItem
                    value={t("workspace.finishEvent")}
                    disabled={statusPending}
                    onSelect={() => run(() => onSetStatus("FINISHED"))}
                  >
                    <Flag className="size-4" aria-hidden />
                    {t("workspace.finishEvent")}
                  </CommandItem>
                )}
                {event.status === "FINISHED" && (
                  <CommandItem
                    value={t("workspace.reopenEvent")}
                    disabled={statusPending}
                    onSelect={() => run(() => onSetStatus("ACTIVE"))}
                  >
                    <RotateCcw className="size-4" aria-hidden />
                    {t("workspace.reopenEvent")}
                  </CommandItem>
                )}
              </CommandGroup>
            </>
          )}

          {/* Links & preferences + session */}
          <CommandSeparator />
          <CommandGroup heading={t("palette.groupLinks")}>
            <CommandItem value={t("palette.copyShare")} onSelect={() => run(copyShareLink)}>
              <ExternalLink className="size-4 rotate-45" aria-hidden />
              {t("palette.copyShare")}
              <span className="ml-auto font-mono text-xs tracking-widest text-muted-foreground">{event.eventCode}</span>
            </CommandItem>
            <CommandItem value={t("palette.openVenue")} onSelect={() => run(openVenue)}>
              <MonitorPlay className="size-4" aria-hidden />
              {t("palette.openVenue")}
            </CommandItem>
            <CommandItem
              value={t("palette.toggleTheme")}
              onSelect={() =>
                run(() => setTheme(resolvedTheme === "dark" ? "light" : "dark"))
              }
            >
              {resolvedTheme === "dark" ? (
                <Sun className="size-4" aria-hidden />
              ) : (
                <Moon className="size-4" aria-hidden />
              )}
              {t("palette.toggleTheme")}
            </CommandItem>
            {authority === "staff" && (
              <CommandItem
                value={t("staff.signOutShort")}
                disabled={signOutPending}
                onSelect={() => run(onSignOut)}
              >
                <LogOut className="size-4" aria-hidden />
                {t("staff.signOutShort")}
              </CommandItem>
            )}
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </>
  );
}
