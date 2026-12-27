/**
 * Zero-latency Web Audio API sound feedback matching Google Search voice chimes.
 * 100% synthetic — zero network requests, zero audio asset files.
 */
let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedCtx || sharedCtx.state === 'closed') {
      sharedCtx = new Ctor();
    }
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  gainPeak: number,
  type: OscillatorType = 'sine'
): void {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

/** Crisp ascending two-tone chime when voice listening starts (Google Search mic style). */
export function playStartChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 440, 0, 0.11, 0.11, 'sine');
  playTone(ctx, 659.25, 0.085, 0.16, 0.12, 'sine');
}

/** Bright resolving upward chime when speech is captured successfully. */
export function playSuccessChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 587.33, 0, 0.1, 0.1, 'sine');
  playTone(ctx, 880, 0.08, 0.18, 0.11, 'sine');
}

/** Gentle descending two-tone chime when listening is stopped or cancelled. */
export function playStopChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 523.25, 0, 0.1, 0.09, 'sine');
  playTone(ctx, 392, 0.08, 0.15, 0.09, 'sine');
}

/** Soft muted low double-pulse when mic permission or recognition fails. */
export function playErrorTone(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 260, 0, 0.11, 0.08, 'triangle');
  playTone(ctx, 220, 0.13, 0.16, 0.07, 'triangle');
}
