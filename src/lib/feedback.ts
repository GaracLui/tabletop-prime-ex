// Priority #2 "close the feedback loop" — the single place that decides how
// user feedback reaches the operator. SERVER-ONLY by design — keep it that
// way: nothing in here may be imported by a client component.
//
// R97: mailto is GONE. The domain is proxied through Cloudflare, whose Email
// Address Obfuscation (on by default for proxied zones) rewrote every mailto
// in the served HTML into /cdn-cgi/l/email-protection tokens — real visitors
// clicking "Feedback" landed on Cloudflare's "You are unable to access this
// email address" interstitial. A first-party form wins on every axis:
//   • works on devices with no mail client configured;
//   • the message travels POST /api/feedback → Resend → the operator's
//     inbox. Nothing is stored: still zero cookies, zero stored PII.
//
// R99 — the variable is FEEDBACK_EMAIL (was NEXT_PUBLIC_FEEDBACK_EMAIL).
// The rename is NOT cosmetic, and the operator was right to demand it: a
// NEXT_PUBLIC_ var referenced in client-imported code is INLINED into the
// JS bundle at build time, and the R99 audit found the literal recipient
// address inside /_next/static/chunks/*.js (every battery check stayed
// green because they only asserted the HTML was clean). Now the address is
// read ONLY here (layout gate + API route), at RUNTIME; the client learns
// just a boolean via the R99 feedback gate (context fed from the server
// layout), so there is nothing to inline and nothing to leak.
//
// The switch stays the operator's env vars, managed in Vercel:
//   FEEDBACK_EMAIL — the inbox that receives feedback. Server-only, read at
//     request time (the layout opts into dynamic rendering), so changing it
//     takes effect on the next request — no redeploy needed.
//   RESEND_API_KEY — server-only secret that powers the send. Missing →
//     the route answers 503 fail-closed.
//   FEEDBACK_EMAIL_FROM — optional verified sender, e.g.
//     "TableTop Prime <feedback@tabletopprime.com>". Without a verified
//     domain, Resend delivers only to the account's own address (the
//     default onboarding sender covers the sign-up-with-your-own-inbox
//     setup).
//
//   Resend's sandbox rule (the R98 403): without a verified sending domain,
//   Resend delivers ONLY to the address that owns the API key. Two supported
//   setups:
//     • Fast, zero DNS — FEEDBACK_EMAIL = the key owner's own inbox (the
//       Resend signup address); keep the default onboarding sender. Works
//       immediately.
//     • Branded — verify the domain at resend.com/domains (in Cloudflare,
//       add the records exactly as shown and leave the DKIM CNAMEs "DNS
//       only", never proxied), then FEEDBACK_EMAIL_FROM =
//       "TableTop Prime <any@that-domain>" and the recipient can be any
//       reachable inbox. Resend only SENDS: a domain-alias recipient such as
//       feedback@tabletopprime.com still needs a real mailbox behind it
//       (e.g. Cloudflare Email Routing → personal inbox) or mail bounces.
//       If the zone already carries a v=spf1 TXT (Email Routing adds one),
//       merge Resend's include into that single record — two SPF records
//       mean permerror for everyone.

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

function configuredRecipient(): string | null {
  const current = process.env.FEEDBACK_EMAIL?.trim();
  return current && EMAIL_RE.test(current) ? current : null;
}

/** Server-side gate for the client anchors: call from a SERVER component
 *  (the layout) and pass the result into <FeedbackGateProvider>. false →
 *  footer + Help render no feedback affordance at all (the R96 contract:
 *  unset/malformed → hidden, never a dead end). */
export function feedbackEnabledServer(): boolean {
  return configuredRecipient() !== null;
}

/** Server-side runtime check for the API route: re-validates the env var
 *  (the client gate is a boolean and must never be trusted alone). */
export function feedbackRecipient(): string | null {
  return configuredRecipient();
}
