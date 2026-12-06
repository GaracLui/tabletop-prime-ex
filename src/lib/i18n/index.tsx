"use client";

// Lightweight typed i18n: LanguageProvider + useI18n() + LanguageSwitcher.
// - Dictionaries live in ./messages (en is the type source; es must match).
// - Language persists in localStorage (key: ttp-lang) and drives
//   document.documentElement.lang. First visit honors navigator.language.
// - R84: the language resolves through a useSyncExternalStore store so the
//   stored/link preference applies BEFORE the first paint (no EN→ES reflow);
//   SSR + hydration render "en" and the client snapshot lands pre-paint.

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { Check, Globe } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { messages, type Lang, type Messages } from "@/lib/i18n/messages";

const LANG_KEY = "ttp-lang";
const LANGS: Lang[] = ["en", "es"];

type Interpolation = Record<string, string | number>;

// Dotted-path keys derived from the en dictionary — unknown keys fail at
// compile time, missing es keys fail the Messages type check.
type Join<K extends string, P extends string> = `${K}${P extends "" ? "" : "."}${P}`;
type Paths<T> = T extends string ? "" : { [K in keyof T & string]: Join<K, Paths<T[K]>> }[keyof T & string];
export type TKey = Exclude<Paths<Messages>, "">;

function resolve(dict: Messages, key: TKey): string {
  let cur: unknown = dict;
  for (const part of key.split(".")) {
    if (cur && typeof cur === "object" && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return key; // unreachable for typed keys — safety net at runtime
    }
  }
  return typeof cur === "string" ? cur : key;
}

function interpolate(template: string, params?: Interpolation): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m));
}

type I18nValue = {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: TKey, params?: Interpolation) => string;
  // Localized ordinal for a 1-based placement ("1st"/"1.º", "9th"/"9.º").
  ordinal: (n: number) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

// ---------------------------------------------------------------------------
// R84 Lighthouse round — pre-paint locale store.
//
// The provider used to hydrate the language in a mount effect behind a
// setTimeout: every Spanish visitor (or ?lang=es venue link) painted English
// first and reflowed to Spanish a frame later — Lighthouse caught that as a
// layout-shift culprit (the footer block scored 0.135 on the venue run).
// useSyncExternalStore gives the hydration-safe version of "read the real
// value before paint": SSR + the hydration pass render "en" (matching the
// server, zero mismatch), then the client snapshot is applied synchronously
// before the browser paints, so the first painted frame already carries the
// right language. A module-level store also gives setLang honest multi-tab
// behavior via the storage event.
// ---------------------------------------------------------------------------

const localeListeners = new Set<() => void>();

/** In-session override — set by (a) a venue ?lang link (transient, round 41:
 * applies for the session, never persisted) and (b) the header switcher
 * (persisted). An explicit user choice always wins over the link. */
let localeOverride: Lang | null = null;

function resolveLang(): Lang {
  if (typeof window === "undefined") return "en";
  // R106: a top-level ?lang=<xx> search param is an EXPLICIT language link —
  // the hreflang alternate a Spanish visitor (or crawler-adjacent human)
  // clicks from search results. Same rule as the venue hash link below: an
  // explicit link wins over BOTH the stored preference and navigator.language,
  // latched for the session; a later switcher choice overwrites the latch.
  // The server resolves the SAME param (proxy → x-ttp-lang), so hydration
  // always agrees with the SSR pass — no mismatch, no EN→ES reflow.
  const q = new URLSearchParams(window.location.search).get("lang");
  if (q && (LANGS as string[]).includes(q.toLowerCase())) {
    if (localeOverride === null) localeOverride = q.toLowerCase() as Lang;
    return localeOverride;
  }
  // Venue deep-link override (round 41): a QR/link carrying ?lang=<xx> (the
  // hash query of #/share/<CODE>) wins over BOTH the stored preference and
  // navigator.language — the organizer who printed that paper explicitly
  // chose the language visitors should read. Latched for the session here;
  // a later switcher choice overwrites the latch without touching storage.
  const m = /^#\/share\/[A-Z0-9]{4,10}\?.*?\blang=([a-z]{2})\b/i.exec(window.location.hash);
  if (m && (LANGS as string[]).includes(m[1].toLowerCase())) {
    if (localeOverride === null) localeOverride = m[1].toLowerCase() as Lang;
    return localeOverride;
  }
  if (localeOverride !== null) return localeOverride;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(LANG_KEY);
  } catch {
    stored = null;
  }
  if (stored && (LANGS as string[]).includes(stored)) return stored as Lang;
  if (typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("es")) return "es";
  return "en";
}

function notifyLocale() {
  localeListeners.forEach((l) => l());
}

function onStorageLocale(e: StorageEvent) {
  if (e.key === LANG_KEY) notifyLocale();
}

export function subscribeLocale(onStoreChange: () => void): () => void {
  localeListeners.add(onStoreChange);
  if (localeListeners.size === 1) window.addEventListener("storage", onStorageLocale);
  return () => {
    localeListeners.delete(onStoreChange);
    if (localeListeners.size === 0) window.removeEventListener("storage", onStorageLocale);
  };
}

export function getLangSnapshot(): Lang {
  return resolveLang();
}

function setLangStore(next: Lang) {
  localeOverride = next;
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {
    // storage unavailable (private mode) — language still applies for the session
  }
  notifyLocale();
}

export function I18nProvider({
  children,
  serverLang = "en",
}: {
  children: React.ReactNode;
  /** R106: the request-resolved language (proxy reads ?lang= into
   * x-ttp-lang; layout passes it here). Drives the SSR/hydration snapshot so
   * /?lang=es renders Spanish dictionaries server-side — crawlers get real
   * Spanish HTML, and the client snapshot (which latches the same param)
   * agrees with it, so hydration stays silent. */
  serverLang?: Lang;
}) {
  // Pre-paint locale (see the store block above): SSR + the hydration pass
  // render the REQUEST's language, the resolved language applied before the
  // first paint. Stable per serverLang so useSyncExternalStore can memoize.
  const getServerSnapshot = useMemo(() => () => serverLang, [serverLang]);
  const lang = useSyncExternalStore(subscribeLocale, getLangSnapshot, getServerSnapshot);

  // Reflects the active language for AT (screen readers announce the right
  // voice) — an attribute flip, not a layout shift.
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo<I18nValue>(() => {
    const t = (key: TKey, params?: Interpolation) => {
      const template = resolve(messages[lang], key) || resolve(messages.en, key);
      return interpolate(template, params);
    };
    return {
      lang,
      setLang: (next: Lang) => {
        setLangStore(next);
      },
      t,
      ordinal: (n: number) => {
        if (n >= 1 && n <= 8) return t(`common.ord${n}` as TKey);
        return interpolate(t("common.ordinalN"), { n });
      },
    };
  }, [lang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside <I18nProvider>");
  return ctx;
}

const LANG_LABEL: Record<Lang, TKey> = { en: "header.langEn", es: "header.langEs" };

/** Header control: globe button showing the active code, EN/ES items. */
export function LanguageSwitcher() {
  const { lang, setLang, t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="size-11 gap-1.5 px-2 font-semibold"
          aria-label={t("header.language")}
        >
          <Globe className="size-5" aria-hidden />
          <span className="text-xs uppercase tracking-wide">{lang}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {LANGS.map((l) => (
          <DropdownMenuItem
            key={l}
            onClick={() => setLang(l)}
            className="min-h-11 gap-2"
            aria-current={l === lang ? "true" : undefined}
          >
            <span className="w-4">
              {l === lang && <Check className="size-4 text-primary" aria-hidden />}
            </span>
            {t(LANG_LABEL[l])}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
