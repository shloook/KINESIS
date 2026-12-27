export type EqLevels = readonly [number, number, number, number, number];

export const SILENT_EQ_LEVELS: EqLevels = [0, 0, 0, 0, 0];

/**
 * RMS amplitude noise gate (0..1) tuned so quiet room hum / laptop fan noise
 * never triggers equalizer movement while normal speech modulates immediately.
 */
export const NOISE_GATE_RMS_THRESHOLD = 0.015;

/**
 * Per-bin normalized spectral noise floor (0..1) subtracted after the RMS gate
 * opens so background hiss does not inflate resting bars.
 */
const SPECTRAL_NOISE_FLOOR = 0.1;

/** Five vocal-spectrum FFT bin ranges spanning low fundamental through sibilance. */
const VOCAL_BAND_RANGES: ReadonlyArray<readonly [number, number]> = [
  [1, 3],
  [3, 6],
  [6, 11],
  [11, 18],
  [18, 28],
];

export interface EqualizerFrame {
  speaking: boolean;
  rms: number;
  bands: EqLevels;
}

/**
 * Computes real-time 5-band equalizer levels from Web Audio AnalyserNode buffers.
 * Immediately returns flat zeroed resting levels whenever input falls below the noise gate.
 */
export function computeEqualizerBands(
  timeDomainData: ArrayLike<number>,
  frequencyData: ArrayLike<number>,
  noiseGateRms: number = NOISE_GATE_RMS_THRESHOLD
): EqualizerFrame {
  let sumSq = 0;
  let samples = 0;
  for (let i = 0; i < timeDomainData.length; i += 2) {
    const centered = (timeDomainData[i] - 128) / 128;
    sumSq += centered * centered;
    samples += 1;
  }
  const rms = samples > 0 ? Math.sqrt(sumSq / samples) : 0;

  if (rms <= noiseGateRms || frequencyData.length === 0) {
    return { speaking: false, rms, bands: SILENT_EQ_LEVELS };
  }

  const amplitudeBoost = Math.min(1.35, (rms - noiseGateRms) * 18);
  const bands = VOCAL_BAND_RANGES.map(([startBin, endBin]) => {
    const hi = Math.min(frequencyData.length, endBin);
    const lo = Math.min(hi, startBin);
    const count = Math.max(1, hi - lo);
    let sum = 0;
    for (let b = lo; b < hi; b += 1) {
      sum += frequencyData[b] ?? 0;
    }
    const normalized = sum / (count * 255);
    const gated = Math.max(0, (normalized - SPECTRAL_NOISE_FLOOR) / (1 - SPECTRAL_NOISE_FLOOR));
    return Math.min(1, gated * (0.72 + amplitudeBoost));
  }) as unknown as EqLevels;

  return { speaking: true, rms, bands };
}
