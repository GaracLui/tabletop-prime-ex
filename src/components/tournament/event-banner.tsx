"use client";

// Procedural event banner — deterministic from the event id (same idea as the
// original repo's bannerSeedOffset). Each event gets its own warm gradient
// AND its own pattern family (weave / dots / chevron / waves / stripes) plus
// a hashed angle flip and accent glow, so a wall of events never reads as
// one repeated texture. Still no stored image data; blue/indigo hues are
// excluded by design (warm rose→amber span only).

import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

type PatternFamily = "weave" | "dots" | "chevron" | "waves" | "stripes";

const FAMILIES: PatternFamily[] = ["weave", "dots", "chevron", "waves", "stripes"];

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function bannerTheme(id: string): {
  from: string;
  to: string;
  family: PatternFamily;
  flip: boolean;
  accentX: string;
} {
  const h = hash(id);
  // Warm span, wider than the original band: 340° (rose-magenta) wrapping
  // through red/orange up to 70° (amber). Blue/cyan/violet stay excluded.
  const hue = 340 + (h % 91); // 340..430 → 340..360 + 0..70
  const h1 = hue > 360 ? hue - 360 : hue;
  const h2 = (h1 + 24 + ((h >> 6) % 13)) % 360;
  return {
    from: `hsl(${h1} 68% 40%)`,
    to: `hsl(${h2} 72% 30%)`,
    family: FAMILIES[h % FAMILIES.length],
    flip: (h >> 3) % 2 === 0,
    accentX: (h >> 5) % 2 === 0 ? "18%" : "82%",
  };
}

/** Low-opacity white overlays — every family stays far below the contrast
 *  threshold, so the banner's white title text keeps its legibility. */
function patternStyle(family: PatternFamily, flip: boolean): React.CSSProperties {
  // Mirroring the direction per-event doubles the visual variety for free.
  const dir = flip ? "115deg" : "45deg";
  const anti = flip ? "65deg" : "-45deg";
  switch (family) {
    case "dots":
      return {
        backgroundImage:
          "radial-gradient(circle, rgba(255,255,255,0.16) 1.5px, transparent 1.6px), radial-gradient(circle, rgba(255,255,255,0.09) 1.5px, transparent 1.6px)",
        backgroundSize: "22px 22px, 22px 22px",
        backgroundPosition: "0 0, 11px 11px",
      };
    case "chevron":
      return {
        backgroundImage: `repeating-linear-gradient(${dir}, transparent 0 12px, rgba(255,255,255,0.10) 12px 17px), repeating-linear-gradient(${anti}, transparent 0 12px, rgba(255,255,255,0.10) 12px 17px)`,
      };
    case "waves":
      return {
        backgroundImage: `repeating-radial-gradient(circle at ${flip ? "12%" : "88%"} 150%, transparent 0 16px, rgba(255,255,255,0.08) 16px 18px), repeating-radial-gradient(circle at ${flip ? "12%" : "88%"} 150%, transparent 0 34px, rgba(255,255,255,0.07) 34px 36px)`,
      };
    case "stripes":
      return {
        backgroundImage: `repeating-linear-gradient(${dir}, transparent 0 9px, rgba(255,255,255,0.12) 9px 18px)`,
      };
    case "weave":
    default:
      return {
        backgroundImage: `repeating-linear-gradient(${dir}, transparent 0 14px, rgba(255,255,255,0.07) 14px 28px)`,
      };
  }
}

export function EventBanner({
  eventId,
  title,
  subtitle,
  className,
  size = "card",
}: {
  eventId: string;
  title: string;
  subtitle?: string;
  className?: string;
  size?: "card" | "header";
}) {
  const { from, to, family, flip, accentX } = bannerTheme(eventId);
  const { t } = useI18n();
  const initials = title
    .split(/\s+/)
    .filter((w) => /[a-z0-9]/i.test(w))
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

  return (
    <div
      aria-hidden
      className={cn(
        "relative flex items-center overflow-hidden rounded-lg",
        size === "card" ? "h-14" : "h-24 sm:h-28",
        className
      )}
      style={{ background: `linear-gradient(130deg, ${from}, ${to})` }}
    >
      {/* family pattern — the per-event texture */}
      <div className="absolute inset-0 opacity-70" style={patternStyle(family, flip)} />
      {/* hashed accent glow — position varies per event (left or right) */}
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(ellipse at ${accentX} 0%, rgba(255,255,255,0.18), transparent 55%)`,
        }}
      />
      <span
        className={cn(
          "absolute select-none font-black tracking-tight text-white/20",
          size === "card" ? "-right-1 -top-3 text-6xl" : "-right-2 -top-6 text-8xl"
        )}
      >
        {initials}
      </span>
      {size === "header" && (
        <div className="relative z-10 flex h-full flex-col justify-end p-4 text-white">
          <span className="text-[11px] font-medium uppercase tracking-widest text-white/70">{t("banner.label")}</span>
          <span className="truncate text-lg font-bold drop-shadow-sm sm:text-xl">{title}</span>
          {subtitle && <span className="truncate text-xs text-white/80">{subtitle}</span>}
        </div>
      )}
    </div>
  );
}
