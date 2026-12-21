// Shared body-level print host (round 11; framed by print-shell's PrintDialog
// since UI-003): every paper surface (table slips, BYE slip, posters, bracket,
// standings sheets) renders its paper output through this singleton div,
// a DIRECT child of <body>. The @media print rules in globals.css key off
// that position and hide every other direct child of <body>, so the paper
// output is exactly what a dialog portals in — deterministic display-based
// isolation (the visibility-based pattern proved unreliable in headless
// print). Created lazily on first dialog open (client-only), never in SSR.
// Screen CSS keeps .print-root display:none; print CSS makes it the only
// visible thing on the paper.

let printHost: HTMLDivElement | null = null;

export function getPrintHost(): HTMLDivElement {
  if (!printHost) {
    printHost = document.createElement("div");
    printHost.className = "print-root";
    document.body.appendChild(printHost);
  }
  return printHost;
}
