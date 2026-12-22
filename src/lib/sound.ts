// Shared chime synthesis — one lazy AudioContext per tab, reused by every
// caller (judge-call queue, venue fresh results). Created on first play so
// browsers that require a user gesture before audio never see a spurious
// constructor throw; if the context is still suspended the resume() attempt
// is best-effort and the UI's visual signals (pulsing badges, fresh
// highlights) carry the announcement instead.

let ctx: AudioContext | null = null;

export function playChime(
  freqs: number[],
  opts: { gap?: number; peak?: number; type?: OscillatorType } = {},
): void {
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx ??= new Ctor();
    const ac = ctx;
    if (ac.state === "suspended") void ac.resume();
    const { gap = 0.13, peak = 0.07, type = "sine" } = opts;
    const now = ac.currentTime;
    freqs.forEach((freq, i) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      const at = now + i * gap;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(peak, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
      osc.connect(gain).connect(ac.destination);
      osc.start(at);
      osc.stop(at + 0.14);
    });
  } catch {
    /* audio unavailable — the UI's visual signals still announce the event */
  }
}

/** "Result landed" arpeggio for the venue screen — a warm C5–E5–G5 major
 *  arpeggio, clearly distinct from the rising two-tone judge call. */
export function playResultChime(): void {
  playChime([523.25, 659.25, 783.99], { gap: 0.09, peak: 0.055 });
}

/** "Round time's up" chime (PROD-003) — a descending G5–E5–C5 triad so the
 *  room hears the round end without watching the screen. Deliberately the
 *  inversion of the result arpeggio: rising = something good landed, falling
 *  = the clock ran out. Best-effort exactly like every caller here — browsers
 *  that require a gesture simply stay silent and the red pulse carries it. */
export function playTimerUpChime(): void {
  playChime([783.99, 659.25, 523.25], { gap: 0.11, peak: 0.06 });
}
