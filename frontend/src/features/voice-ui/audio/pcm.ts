/** PCM16 little-endian helpers and fixed-duration framing for the /ws/voice protocol. */

export const INPUT_SAMPLE_RATE = 16000;
export const OUTPUT_SAMPLE_RATE = 24000;

/** Float [-1, 1] → Int16 (clamped; asymmetric scale so -1 → -32768 and 1 → 32767). */
export function floatToPcm16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, Number.isFinite(input[i]) ? input[i] : 0));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/** Int16 PCM (Int16Array or raw little-endian bytes) → Float [-1, 1). */
export function pcm16ToFloat(input: Int16Array | ArrayBuffer): Float32Array {
  let samples: Int16Array;
  if (input instanceof Int16Array) {
    samples = input;
  } else {
    const view = new DataView(input);
    const n = Math.floor(input.byteLength / 2);
    samples = new Int16Array(n);
    for (let i = 0; i < n; i++) samples[i] = view.getInt16(i * 2, true);
  }
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] / 0x8000;
  return out;
}

/** Int16Array → little-endian ArrayBuffer (explicit, independent of platform endianness). */
export function pcm16ToBytes(samples: Int16Array): ArrayBuffer {
  const buf = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < samples.length; i++) view.setInt16(i * 2, samples[i], true);
  return buf;
}

/** Root-mean-square level mapped to a 0..1 meter value (≈ -60 dBFS → 0, 0 dBFS → 1). */
export function levelOf(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / samples.length);
  if (rms <= 0) return 0;
  const db = 20 * Math.log10(rms);
  return Math.max(0, Math.min(1, (db + 60) / 60));
}

/** Accumulates Int16 samples and emits fixed-size frames (default 20 ms at 16 kHz = 320 samples). */
export class PcmFramer {
  private pending: Int16Array = new Int16Array(0);
  readonly frameSamples: number;

  constructor(frameMs = 20, sampleRate = INPUT_SAMPLE_RATE) {
    if (frameMs < 20 || frameMs > 40) throw new Error('frameMs must be within 20–40 ms');
    this.frameSamples = Math.round((sampleRate * frameMs) / 1000);
  }

  push(samples: Int16Array): Int16Array[] {
    const merged = new Int16Array(this.pending.length + samples.length);
    merged.set(this.pending, 0);
    merged.set(samples, this.pending.length);
    const frames: Int16Array[] = [];
    let off = 0;
    while (merged.length - off >= this.frameSamples) {
      frames.push(merged.slice(off, off + this.frameSamples));
      off += this.frameSamples;
    }
    this.pending = merged.slice(off);
    return frames;
  }

  /** Remaining samples (shorter than a frame) — sent before audio.stream_end. */
  drain(): Int16Array | null {
    if (this.pending.length === 0) return null;
    const rest = this.pending;
    this.pending = new Int16Array(0);
    return rest;
  }
}
