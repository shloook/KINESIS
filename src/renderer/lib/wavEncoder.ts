/**
 * Pure TypeScript 16 kHz mono 16-bit PCM RIFF/WAVE encoder with linear resampling.
 * Used to feed clean, compact audio buffers directly to on-device OS speech recognizers.
 */
export function encodeMonoWav16k(chunks: Float32Array[], sourceSampleRate: number): Uint8Array {
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  const targetRate = 16000;
  let samples: Float32Array;
  if (sourceSampleRate === targetRate || merged.length === 0) {
    samples = merged;
  } else {
    const ratio = sourceSampleRate / targetRate;
    const newLen = Math.max(1, Math.round(merged.length / ratio));
    samples = new Float32Array(newLen);
    for (let i = 0; i < newLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = merged[idx] ?? 0;
      const b = merged[Math.min(merged.length - 1, idx + 1)] ?? a;
      samples[i] = a + (b - a) * frac;
    }
  }

  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(pos + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let writePos = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(writePos, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    writePos += 2;
  }

  return new Uint8Array(buffer);
}
