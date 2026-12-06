// WCAG token solver (round 57 audit) — finds oklch lightness values for the
// failing light/dark theme tokens such that every fg/bg pair in the app's
// matrix passes WCAG 2.x AA, then prints the full before/after table.
// OKLCH -> linear sRGB -> relative luminance per CSS Color 4.

function lumOf(L, C, H) {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  const chan = (c) => Math.min(Math.max(c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055, 0), 1);
  const r = chan(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = chan(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bl = chan(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}

function ratioTokens(a, b) {
  const la = lumOf(...a), lb = lumOf(...b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Bisect oklch L so that ratio(target, anchor) crosses `req`. */
function solveL(C, H, anchor, req, { lo = 0.05, hi = 0.98, dir } = {}) {
  // dir +1: need ratio >= req (raise L if anchor is brighter) — infer direction
  const f = (L) => ratioTokens([L, C, H], anchor) - req;
  if (f(lo) * f(hi) > 0) return null;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(lo) * f(mid) <= 0) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

const fmt = (L, C, H) => `oklch(${L.toFixed(3)} ${C} ${H})`;

// ---- LIGHT theme anchors (current tokens) ----
const lBg = [0.985, 0.005, 85];      // background
const lCard = [1, 0, 0];             // card/popover = white
const lMuted = [0.955, 0.01, 80];
const lFg = [0.185, 0.01, 60];

console.log("== LIGHT fixes ==");
// muted-foreground: needs >=4.5 vs card (hardest), bg, muted — darken
const lMf = solveL(0.02, 60, lCard, 4.5);
console.log("muted-foreground ->", fmt(lMf - 0.005, 0.02, 60), "ratio-vs-card", ratioTokens([lMf, 0.02, 60], lCard).toFixed(2));
// primary: window — >=3:1 vs card as non-text, >=4.5 as button bg with dark ink
const lPrimHi = solveL(0.145, 55, lCard, 3);      // upper bound (must be darker than this)
const lPrimLo = solveL(0.145, 55, lFg, 4.5);      // lower bound (dark ink text needs this lightness)
console.log("primary window:", lPrimLo?.toFixed(3), "..", lPrimHi?.toFixed(3));
const lPrim = lPrimLo != null && lPrimHi != null ? (lPrimLo + lPrimHi) / 2 : null;
if (lPrim) {
  console.log("primary ->", fmt(lPrim, 0.145, 55));
  console.log("  ink-text on primary:", ratioTokens(lFg, [lPrim, 0.145, 55]).toFixed(2), "(need 4.5)");
  console.log("  primary on card (icons):", ratioTokens([lPrim, 0.145, 55], lCard).toFixed(2), "(need 3)");
  console.log("  primary on bg (icons):", ratioTokens([lPrim, 0.145, 55], lBg).toFixed(2), "(need 3)");
}
// destructive as small text: >=4.5 vs card
const lDest = solveL(0.245, 27.325, lCard, 4.5);
console.log("destructive ->", fmt(lDest - 0.005, 0.245, 27.325), "vs card", ratioTokens([lDest, 0.245, 27.325], lCard).toFixed(2));
// secondary-foreground / accent-foreground sanity
console.log("secondary-fg on secondary:", ratioTokens([0.3, 0.05, 55], [0.955, 0.015, 80]).toFixed(2), "(need 4.5)");
console.log("accent-fg on accent:", ratioTokens([0.3, 0.05, 55], [0.94, 0.03, 75]).toFixed(2), "(need 4.5)");
console.log("fg on card:", ratioTokens(lFg, lCard).toFixed(2), "| fg on bg:", ratioTokens(lFg, lBg).toFixed(2));

// ---- DARK theme fixes ----
console.log("\n== DARK fixes ==");
const dMuted = [0.26, 0.015, 60];
const dBg = [0.16, 0.012, 60];
const dCard = [0.21, 0.015, 60];
const dMf = solveL(0.02, 75, dMuted, 4.5, { lo: 0.5, hi: 0.98 });
console.log("muted-foreground ->", fmt(dMf + 0.01, 0.02, 75));
console.log("  vs muted:", ratioTokens([dMf, 0.02, 75], dMuted).toFixed(2), "(need 4.5)");
console.log("  vs card:", ratioTokens([dMf, 0.02, 75], dCard).toFixed(2));
console.log("  vs bg:", ratioTokens([dMf, 0.02, 75], dBg).toFixed(2));
// sanity on the rest of dark
console.log("dark primary-fg on primary:", ratioTokens([0.2, 0.05, 55], [0.769, 0.188, 70.08]).toFixed(2));
console.log("dark fg on bg:", ratioTokens([0.96, 0.008, 80], dBg).toFixed(2));
console.log("dark destructive text on card:", ratioTokens([0.704, 0.191, 22.216], dCard).toFixed(2), "(need 4.5 if used as small text)");
console.log("dark secondary-fg on secondary:", ratioTokens([0.96, 0.008, 80], [0.27, 0.02, 60]).toFixed(2));
console.log("dark accent-fg on accent:", ratioTokens([0.96, 0.008, 80], [0.3, 0.04, 65]).toFixed(2));
