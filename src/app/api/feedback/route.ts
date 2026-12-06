// R97 — the first-party feedback pipe. Replaces the R95/R96 mailto links,
// which Cloudflare Email Address Obfuscation rewrote into /cdn-cgi/l/email-
// protection tokens (the operator's own anti-spam proxy was breaking the
// loop for real users).
//
// Contract:
//   POST { message, replyTo?, page?, locale?, honey? } → { ok: true }
//   • Rate-limited per IP: 5 / 10 min. An unauthenticated endpoint that
//     sends email is a spam vector — same in-memory limiter as the other
//     public routes (Resend's free tier is ~100/day, so the brake matters).
//   • Honeypot ("honey") must be empty: bots that fill it get an
//     indistinguishable 200 and cost nothing.
//   • Fail-closed: no RESEND_API_KEY or malformed recipient → 503 with a
//     generic message. Nothing about the mail pipeline leaks.
//   • Zero storage: the message exists only inside the outgoing email. No
//     DB writes, no content logs, no cookies — the optional reply address
//     is user-typed, forwarded once as reply_to, never persisted.

import { NextRequest, NextResponse } from "next/server";

import { feedbackRecipient } from "@/lib/feedback";
import { PayloadTooLargeError, clientKey, rateLimit, readJson } from "@/lib/tournament/api";

const MAX_MESSAGE = 2000;
const MAX_CONTEXT = 200;
const RESEND_ENDPOINT = "https://api.resend.com/emails";
const RESEND_TIMEOUT_MS = 8_000;
// Lenient on purpose: it only gates reply_to forwarding, never storage.
const REPLY_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function POST(req: NextRequest) {
  // Cheapest guard first: burn the IP budget before parsing anything.
  if (!rateLimit(clientKey(req, "feedback"), 5, 10 * 60_000)) {
    return json(429, { ok: false, error: "Too many attempts. Try again later." });
  }

  let body: Record<string, unknown>;
  try {
    body = (await readJson(req, 16 * 1024)) as Record<string, unknown>;
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return json(413, { ok: false, error: "Payload too large." });
    }
    return json(400, { ok: false, error: "Invalid JSON body." });
  }

  // Honeypot before anything else: a bot that filled it gets a plausible
  // success and never learns anything about this endpoint.
  if (typeof body.honey === "string" && body.honey.trim() !== "") {
    return json(200, { ok: true });
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (message.length < 2 || message.length > MAX_MESSAGE) {
    return json(400, { ok: false, error: "Message must be 2–2000 characters." });
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const to = feedbackRecipient();
  if (!apiKey || !to) {
    return json(503, { ok: false, error: "Feedback is not available right now." });
  }

  const replyTo =
    typeof body.replyTo === "string" && REPLY_EMAIL_RE.test(body.replyTo.trim())
      ? body.replyTo.trim().slice(0, 254)
      : null;
  const page = typeof body.page === "string" ? body.page.trim().slice(0, MAX_CONTEXT) : "";
  const locale = typeof body.locale === "string" ? body.locale.trim().slice(0, 8) : "";

  const context = [page ? `Page: ${page}` : null, locale ? `Language: ${locale}` : null].filter(
    (line): line is string => line !== null
  );
  const text = [message, context.length ? `\n— context —\n${context.join("\n")}` : ""].join("\n");
  const from = process.env.FEEDBACK_EMAIL_FROM?.trim() || "TableTop Prime <onboarding@resend.dev>";

  try {
    const res = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        from,
        to: [to],
        subject: "TableTop Prime — feedback",
        text,
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      // Status + error NAME only. Resend's error MESSAGE can embed the key
      // owner's address (the sandbox-restriction 403 literally names the
      // signup inbox), so the message never reaches the log or the client.
      let errName = "";
      try {
        errName = ((await res.json()) as { name?: string })?.name ?? "";
      } catch {
        /* non-JSON error body — the status alone still tells the story */
      }
      console.error(
        `[feedback] resend send failed: HTTP ${res.status}${errName ? ` ${errName}` : ""}`
      );
      if (res.status === 403) {
        // Static text, zero secrets — makes this exact incident class
        // self-diagnosable from the Vercel logs (R98).
        console.error(
          "[feedback] hint: 403 is usually Resend's unverified-domain sandbox — verify the " +
            "domain at resend.com/domains and set FEEDBACK_EMAIL_FROM, or deliver only to " +
            "the API key owner's own address"
        );
      }
      return json(502, { ok: false, error: "Could not send right now. Please try again later." });
    }
  } catch {
    console.error("[feedback] resend send errored (network/timeout)");
    return json(502, { ok: false, error: "Could not send right now. Please try again later." });
  }

  return json(200, { ok: true });
}
