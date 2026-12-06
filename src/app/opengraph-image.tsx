import { ImageResponse } from "next/og";

/**
 * R50 SEO — dynamic Open Graph card (1200×630), rendered by satori at request
 * time and cached by the framework. Same warm design language as the
 * procedural event banners (rose→amber, no blue/indigo): a white die mark,
 * the product headline, and feature chips.
 */

export const alt =
  "TableTop Prime — run board game tournaments without the chaos: Swiss pairings, live standings, judge calls, printable QR posters.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const CHIPS = ["Swiss pairings", "Live standings", "Judge calls", "QR posters"];

export default function OpengraphImage() {
  return new ImageResponse(
    (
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
        {/* brand row — the chip is the app icon itself (R58): solid
            --primary rounded square + upright lucide Dice5 mark, matching
            the header badge and the favicon/apple icons 1:1 */}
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
            {/* die outline (lucide dice-5 rect: 18/24 of the glyph box) */}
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
            {/* five pips: corners + center (dot diameter == stroke width) */}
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

        {/* headline */}
        <div
          style={{
            display: "flex",
            fontSize: 78,
            lineHeight: 1.12,
            maxWidth: 980,
            fontWeight: 700,
          }}
        >
          Run board game tournaments without the chaos.
        </div>

        {/* chips row */}
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 24 }}>
          <div style={{ display: "flex", gap: 14 }}>
            {CHIPS.map((chip) => (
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
          <div
            style={{
              display: "flex",
              fontSize: 26,
              opacity: 0.9,
              whiteSpace: "nowrap" as const,
              paddingBottom: 10,
            }}
          >
            Free · EN/ES
          </div>
        </div>
      </div>
    ),
    size,
  );
}
