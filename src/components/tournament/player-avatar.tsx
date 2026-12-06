// R76 performance pass: PlayerAvatar used to live in players-tab.tsx, which
// forced the public venue screen (share-view + the journey dialog) to pull
// the entire 967-line organizer players module into its bundle just for this
// 17-line initials badge. It now lives alone; the venue bundle shrinks, and
// players-tab re-exports nothing — every consumer imports from here directly.

export function PlayerAvatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <span
      className="flex size-9 shrink-0 select-none items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground"
      aria-hidden
    >
      {initials || "?"}
    </span>
  );
}
