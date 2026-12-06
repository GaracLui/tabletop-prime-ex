// Clipboard copy that survives the real world: the async Clipboard API only
// exists on secure origins (https or localhost) — a manager running this on
// the venue LAN over plain http://192.168.x.x has `navigator.clipboard ===
// undefined`, and every `navigator.clipboard?.writeText(x).then(...)` call
// site silently did NOTHING (optional chaining swallows the whole chain — no
// copy, no toast). The textarea + execCommand fallback covers those origins
// (and old webviews); it still fails honestly with `false` when both paths
// are blocked, so callers keep their own error toasts.
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Permission denied / document not focused — fall through to the
      // legacy path before giving up.
    }
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    // Off-screen but focusable and selectable: position fixed (no layout
    // scroll jump), opacity 0, and never display:none (select() no-ops).
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "0";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    // Radix dialogs (and the command palette) run a FocusScope that yanks
    // focus back OUT of anything appended to <body>, which clears the
    // selection before execCommand can copy it. Mounting the textarea inside
    // the dialog the interaction is happening in keeps focus — and the
    // selection — in place. Outside a dialog the anchor is just the body.
    const anchor =
      (document.activeElement instanceof HTMLElement &&
        document.activeElement.closest('[role="dialog"]')) ||
      document.body;
    anchor.appendChild(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
