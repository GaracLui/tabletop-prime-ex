// WCAG contrast audit (round 57) — CORRECT math edition.
// WCAG relative luminance weights the LINEAR sRGB channels directly (no gamma
// re-encoding). Self-test: known WebAIM pairs must reproduce.
//   #ffffff vs #767676  -> 4.54:1
//   #ffffff vs #b45309 (amber-700, oklch(0.553 0.135 48.97)) -> ~5.03:1
//   #171412-ish dark bg vs #f5f5f4-ish text -> high single digits

type Lin = [number, number, number];

function oklchToLinear(L: number, C: number, H: number): Lin {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  const clip = (c: number) => Math.min(Math.max(c, 0), 1);
  return [
    clip(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** WCAG 2.x relative luminance — LINEAR channels, weighted, no gamma. */
function lum(c: Lin): number {
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function ratio(a: Lin, b: Lin): number {
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function hexToLin(hex: string): Lin {
  const n = parseInt(hex.slice(1), 16);
  const enc = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  return enc.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as Lin;
}

// --- self tests against published values ---
const t1 = ratio([1, 1, 1], hexToLin("#767676"));
const t2 = ratio([1, 1, 1], oklchToLinear(0.553, 0.135, 48.97));
console.log(`selftest white/#767676 = ${t1.toFixed(2)} (expect 4.54)`);
console.log(`selftest white/amber700(oklch) = ${t2.toFixed(2)} (expect ~5.0)`);
if (Math.abs(t1 - 4.54) > 0.02 || Math.abs(t2 - 5.03) > 0.15) {
  console.error("SELFTEST FAILED — math still wrong");
  process.exit(1);
}

type Tok = [number, number, number]; // oklch L C H
const R = (fg: Tok, bg: Tok) => ratio(oklchToLinear(...fg), oklchToLinear(...bg));

// ---- LIGHT (current tokens from globals.css) ----
const L = {
  bg: [0.985, 0.005, 85] as Tok,
  fg: [0.185, 0.01, 60] as Tok,
  card: [1, 0, 0] as Tok,
  primary: [0.545, 0.145, 55] as Tok,
  primFg: [0.985, 0.01, 80] as Tok,
  secondary: [0.955, 0.015, 80] as Tok,
  secFg: [0.3, 0.05, 55] as Tok,
  muted: [0.955, 0.01, 80] as Tok,
  mutedFg: [0.44, 0.02, 60] as Tok,
  accent: [0.94, 0.03, 75] as Tok,
  accFg: [0.3, 0.05, 55] as Tok,
  destructive: [0.577, 0.245, 27.325] as Tok,
  ring: [0.62, 0.13, 60] as Tok,
};
console.log("\n== LIGHT (current) ==");
const lp: Array<[string, Tok, Tok, number]> = [
  ["fg on bg", L.fg, L.bg, 4.5],
  ["fg on card", L.fg, L.card, 4.5],
  ["mutedFg on bg", L.mutedFg, L.bg, 4.5],
  ["mutedFg on card", L.mutedFg, L.card, 4.5],
  ["mutedFg on muted", L.mutedFg, L.muted, 4.5],
  ["primFg on primary (btn)", L.primFg, L.primary, 4.5],
  ["secFg on secondary", L.secFg, L.secondary, 4.5],
  ["accFg on accent", L.accFg, L.accent, 4.5],
  ["primary icons/text on bg", L.primary, L.bg, 3],
  ["primary icons/text on card", L.primary, L.card, 3],
  ["ring on bg (focus)", L.ring, L.bg, 3],
  ["destructive text on bg", L.destructive, L.bg, 4.5],
  ["destructive text on card", L.destructive, L.card, 4.5],
  ["white on destructive (btn)", L.primFg, L.destructive, 4.5],
];
for (const [name, f, b, req] of lp) {
  const r = R(f, b);
  console.log(`${r >= req ? "PASS" : "FAIL"}  ${name}: ${r.toFixed(2)}:1 (req ${req})`);
}

// ---- DARK (current tokens) ----
const D = {
  bg: [0.16, 0.012, 60] as Tok,
  fg: [0.96, 0.008, 80] as Tok,
  card: [0.21, 0.015, 60] as Tok,
  primary: [0.769, 0.188, 70.08] as Tok,
  primFg: [0.2, 0.05, 55] as Tok,
  secondary: [0.27, 0.02, 60] as Tok,
  secFg: [0.96, 0.008, 80] as Tok,
  muted: [0.26, 0.015, 60] as Tok,
  mutedFg: [0.71, 0.02, 75] as Tok,
  accent: [0.3, 0.04, 65] as Tok,
  accFg: [0.96, 0.008, 80] as Tok,
  destructive: [0.704, 0.191, 22.216] as Tok,
  ring: [0.769, 0.188, 70.08] as Tok,
};
console.log("\n== DARK (current) ==");
const dp: Array<[string, Tok, Tok, number]> = [
  ["fg on bg", D.fg, D.bg, 4.5],
  ["fg on card", D.fg, D.card, 4.5],
  ["mutedFg on bg", D.mutedFg, D.bg, 4.5],
  ["mutedFg on card", D.mutedFg, D.card, 4.5],
  ["mutedFg on muted", D.mutedFg, D.muted, 4.5],
  ["primFg on primary (btn)", D.primFg, D.primary, 4.5],
  ["secFg on secondary", D.secFg, D.secondary, 4.5],
  ["accFg on accent", D.accFg, D.accent, 4.5],
  ["primary icons/text on bg", D.primary, D.bg, 3],
  ["primary icons/text on card", D.primary, D.card, 3],
  ["ring on bg (focus)", D.ring, D.bg, 3],
  ["destructive text on bg", D.destructive, D.bg, 4.5],
  ["destructive text on card", D.destructive, D.card, 4.5],
  ["primFg on destructive (btn)", D.primFg, D.destructive, 3, ],
];
for (const [name, f, b, req] of dp) {
  const r = R(f, b);
  console.log(`${r >= req ? "PASS" : "FAIL"}  ${name}: ${r.toFixed(2)}:1 (req ${req})`);
}
