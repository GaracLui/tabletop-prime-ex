"use client";

// Rank-movement chip (round 35, shared component round 78): ▲N/▼N vs the
// standings as they stood after the previous locked round, "NEW" for a player
// who debuts in the newest snapshot, a faint dash when someone held rank.
// Deliberately an aggregate story — it never references how points are
// composed, so it stays correct under any scoring formula.
//
// Round 78: extracted from the organizer standings tab so the venue screen
// renders the EXACT same chip (one component, two surfaces — they can never
// drift). `tv` scales it for the big screen's larger table type.

import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import type { Movement } from "@/lib/tournament/movement";

export function MovementBadge({
  m,
  snapshotRound,
  latestRound,
  name,
  tv = false,
}: {
  m: Movement;
  snapshotRound: number;
  latestRound: number;
  name: string;
  /** Big-screen variant: slightly larger type so the room can read it. */
  tv?: boolean;
}) {
  const { t } = useI18n();
  const base = cn(
    "inline-flex items-center gap-0.5 rounded font-semibold leading-4",
    tv ? "mt-1 px-1 text-xs" : "mt-0.5 px-1 text-[10px]"
  );
  if (m.kind === "new") {
    return (
      <span
        className={cn(base, "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300")}
        title={t("standings.movementDebutTitle", { round: latestRound })}
      >
        <span aria-hidden>{t("standings.movementNew")}</span>
        <span className="sr-only">{t("standings.movementDebutAria", { name })}</span>
      </span>
    );
  }
  if (m.kind === "same") {
    return (
      <span
        className={cn(base, "text-muted-foreground/40")}
        title={t("standings.movementSameTitle", { rank: m.prevRank ?? 0, round: snapshotRound })}
      >
        <span aria-hidden>–</span>
        <span className="sr-only">{t("standings.movementSameAria", { name, round: snapshotRound })}</span>
      </span>
    );
  }
  const up = m.kind === "up";
  const pts =
    m.pointsGained === null ? "" : ` · ${m.pointsGained >= 0 ? "+" : "-"}${Math.abs(m.pointsGained)} pts`;
  const prevRank = m.prevRank ?? 0;
  return (
    <span
      className={cn(
        base,
        "tabular-nums",
        up
          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
          : "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
      )}
      title={`${t("standings.movementTitle", { rank: prevRank, round: snapshotRound })}${pts}`}
    >
      <span aria-hidden>
        {up ? "▲" : "▼"}
        {Math.abs(m.delta)}
      </span>
      <span className="sr-only">
        {up
          ? t("standings.movementUpAria", { name, n: m.delta, rank: prevRank, round: snapshotRound })
          : t("standings.movementDownAria", { name, n: Math.abs(m.delta), rank: prevRank, round: snapshotRound })}
      </span>
    </span>
  );
}
