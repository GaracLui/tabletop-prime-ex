import type { MetadataRoute } from "next";

/**
 * R50 SEO/PWA — /manifest.webmanifest. Installable venue screens: an
 * add-to-homescreen venue tablet opens standalone (no browser chrome) with
 * the app's warm theme color. R58: theme_color tracks the REAL light
 * --primary token (#ae5300 — the old rose value predated the palette) and
 * the icon set is one mark everywhere: the header-badge dice (src/app/icon.svg)
 * plus the PNG render (apple-icon.png) for engines that want raster icons.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "TableTop Prime — Tournament Manager",
    short_name: "TableTop Prime",
    description:
      "Swiss & round-robin board game tournaments: pairings, score confirmation, live standings, BYE handling, judge calls and printable QR posters.",
    start_url: "/",
    display: "standalone",
    background_color: "#faf9f6",
    theme_color: "#ae5300",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
      {
        src: "/apple-icon.png",
        sizes: "180x180",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
