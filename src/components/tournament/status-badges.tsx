"use client";

// Contrast-safe status badges (audit U3 fix): tinted backgrounds with dark
// text instead of saturated backgrounds with white text.

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import type { ScoreState } from "@/lib/tournament/types";
import type { TKey } from "@/lib/i18n";
import { AlertTriangle, CheckCircle2, CircleDashed, Clock3 } from "lucide-react";

const SCORE_STATE_META: Record<ScoreState, { labelKey: TKey; className: string; icon: React.ElementType }> = {
  MISSING: { labelKey: "badges.MISSING", className: "badge-missing", icon: CircleDashed },
  PENDING_CONFIRM: { labelKey: "badges.PENDING_CONFIRM", className: "badge-pending", icon: Clock3 },
  LOCKED: { labelKey: "badges.LOCKED", className: "badge-locked", icon: CheckCircle2 },
  DISPUTED: { labelKey: "badges.DISPUTED", className: "badge-disputed", icon: AlertTriangle },
};

export function ScoreStateBadge({ state, className }: { state: ScoreState; className?: string }) {
  const { t } = useI18n();
  const meta = SCORE_STATE_META[state] ?? SCORE_STATE_META.MISSING;
  const Icon = meta.icon;
  return (
    <Badge variant="outline" className={cn("gap-1 font-medium", meta.className, className)}>
      <Icon className="size-3" aria-hidden />
      {t(meta.labelKey)}
    </Badge>
  );
}

const EVENT_STATUS_META: Record<string, { labelKey: TKey; className: string }> = {
  DRAFT: { labelKey: "badges.DRAFT", className: "badge-draft" },
  CHECK_IN: { labelKey: "badges.CHECK_IN", className: "badge-checkin" },
  ACTIVE: { labelKey: "badges.ACTIVE", className: "badge-active" },
  FINISHED: { labelKey: "badges.FINISHED", className: "badge-finished" },
};

export function EventStatusBadge({ status, className }: { status: string; className?: string }) {
  const { t } = useI18n();
  const meta = EVENT_STATUS_META[status] ?? EVENT_STATUS_META.DRAFT;
  return (
    <Badge variant="outline" className={cn("font-medium", meta.className, className)}>
      {t(meta.labelKey)}
    </Badge>
  );
}

export function ByeBadge({ className }: { className?: string }) {
  return (
    <Badge variant="outline" className={cn("gap-1 font-medium badge-pending", className)}>
      BYE
    </Badge>
  );
}
