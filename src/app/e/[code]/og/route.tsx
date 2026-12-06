// GET /e/[code]/og — the per-event Open Graph card (1200×630, R70).
//
// Rendered by satori at request time in the same warm design language as the
// root brand card (rose→amber, no blue/indigo), but with the EVENT as the
// headline: name, game chip, code chip. The localization comes from ?lang=
// on the URL — the same parameter the share hop and share messages carry —
// so a card fetched from an es link says "Posiciones en vivo", not English.
//
// Caching: the parent page tags the image URL with ?v=<updatedAt>, so any
// organizer edit (description, name) mints a fresh URL and crawler caches
// bust naturally. The response itself is marked no-store because the URL is
// the cache key, not the resource.

import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { messages } from "@/lib/i18n/messages";

const SIZE = { width: 1200, height: 630 };

export const dynamic = "force-dynamic";

function brandRow() {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
      <div
        style={{
          width: 64,
          height: 64,
          borderRadius: 14,
          background: "#ae5300",
          position: "relative",
          display: "flex",
        }}
      >
        <div
          style={{
            position: "absolute",
            left: 14,
            top: 14,
            width: 36,
            height: 36,
            borderRadius: 7,
            border: "4px solid #fefaf3",
            display: "flex",
          }}
        />
        {[
          [24, 24],
          [40, 24],
          [32, 32],
          [24, 40],
          [40, 40],
        ].map(([cx, cy]) => (
          <div
            key={`${cx}-${cy}`}
            style={{
              position: "absolute",
              left: cx - 4,
              top: cy - 4,
              width: 8,
              height: 8,
              borderRadius: 999,
              background: "#fefaf3",
              display: "flex",
            }}
          />
        ))}
      </div>
      <div
        style={{
          fontSize: 30,
          letterSpacing: 6,
          textTransform: "uppercase" as const,
          opacity: 0.92,
          display: "flex",
        }}
      >
        TableTop Prime
      </div>
    </div>
  );
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const normalized = code.trim().toUpperCase();
  const lang = req.nextUrl.searchParams.get("lang") === "es" ? "es" : "en";

  const event = /^[A-Z0-9]{4,10}$/.test(normalized)
    ? await db.event.findUnique({
        where: { eventCode: normalized },
        select: { name: true, gameName: true },
      })
    : null;

  if (!event) {
    // Unknown code: hand back the plain brand card — no dead image in chats.
    return new ImageResponse(
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          background: "linear-gradient(135deg, #9f1239 0%, #f43f5e 48%, #f59e0b 100%)",
          color: "#ffffff",
        }}
      >
        {brandRow()}
        <div style={{ display: "flex", fontSize: 72, fontWeight: 700, maxWidth: 980 }}>
          {messages[lang].ecard.notFoundTitle}
        </div>
        <div style={{ display: "flex", fontSize: 30, opacity: 0.9 }}>
          {messages[lang].ecard.backHome}
        </div>
      </div>,
      SIZE
    );
  }

  const title = event.name.length > 80 ? `${event.name.slice(0, 77)}…` : event.name;
  const chips = [event.gameName, `${messages[lang].ecard.codeLabel}: ${normalized}`];

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "64px 72px",
        background: "linear-gradient(135deg, #9f1239 0%, #f43f5e 48%, #f59e0b 100%)",
        color: "#ffffff",
      }}
    >
      {brandRow()}

      {/* Event name — the star of the card. maxLines-ish: the slice above
          plus 1.15 leading keeps three long lines inside the 630px box. */}
      <div
        style={{
          display: "flex",
          fontSize: title.length > 40 ? 62 : 80,
          lineHeight: 1.15,
          fontWeight: 700,
          maxWidth: 980,
        }}
      >
        {title}
      </div>

      {/* Chips row: game + code, plus the localized live-standings line. */}
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 24 }}>
        <div style={{ display: "flex", gap: 14 }}>
          {chips.map((chip) => (
            <div
              key={chip}
              style={{
                display: "flex",
                padding: "12px 22px",
                borderRadius: 999,
                border: "1.5px solid rgba(255,255,255,0.45)",
                background: "rgba(255,255,255,0.16)",
                fontSize: 25,
              }}
            >
              {chip}
            </div>
          ))}
        </div>
        <div style={{ display: "flex", fontSize: 26, opacity: 0.9, whiteSpace: "nowrap" as const, paddingBottom: 10 }}>
          {messages[lang].ecard.cardTagline}
        </div>
      </div>
    </div>,
    SIZE
  );
}
