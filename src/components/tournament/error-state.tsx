"use client";

// Error state with retry (audit U1 fix): no surface ever shows an eternal
// spinner or a lying empty state — a failed fetch shows THIS card.

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AlertTriangle, RotateCw } from "lucide-react";
import { useI18n } from "@/lib/i18n";

export function ErrorState({
  title,
  message,
  details,
  onRetry,
  pending,
}: {
  title?: string;
  message: string;
  details?: string[];
  onRetry?: () => void;
  pending?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Card className="border-destructive/40">
      <CardContent className="p-6 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-destructive/10">
          <AlertTriangle className="size-5 text-destructive" aria-hidden />
        </div>
        <div className="flex-1 space-y-1">
          <p className="font-semibold">{title ?? t("common.somethingWrong")}</p>
          <p className="text-sm text-muted-foreground">{message}</p>
          {details && details.length > 0 && (
            <ul className="text-xs text-muted-foreground list-disc ps-4 space-y-0.5">
              {details.slice(0, 4).map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
        </div>
        {onRetry && (
          <Button variant="outline" onClick={onRetry} disabled={pending} className="min-h-11 gap-2">
            <RotateCw className={pending ? "size-4 animate-spin" : "size-4"} aria-hidden />
            {pending ? t("common.retrying") : t("common.retry")}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
