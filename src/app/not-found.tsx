import { ArrowLeft, Dice5, LifeBuoy } from "lucide-react";

/**
 * R93 SEO audit — branded 404. Junk URLs used to hit Next.js's default
 * unbranded error page: no way back, no links, dead end for both humans and
 * the occasional crawler. The 404 STATUS is what keeps junk out of the index
 * (correct by default); this only makes the landing honest and gives every
 * dead end a route back to the app or the Help & FAQ.
 */
export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 px-4 py-12 text-center">
      <span
        className="flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm"
        aria-hidden
      >
        <Dice5 className="size-7" />
      </span>
      <div className="space-y-2">
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
          Page not found
        </h1>
        <p className="text-sm text-muted-foreground">
          The address doesn&apos;t match anything on TableTop Prime.
        </p>
        <p className="text-sm text-muted-foreground" lang="es">
          La dirección no corresponde a nada en TableTop Prime.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <a
          href="/"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Back to the app
        </a>
        <a
          href="/help"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <LifeBuoy className="size-4" aria-hidden />
          Help &amp; FAQ
        </a>
      </div>
    </div>
  );
}
