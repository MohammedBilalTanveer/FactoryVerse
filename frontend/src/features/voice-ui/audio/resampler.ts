/**
 * Streaming sample-rate converter with an anti-aliasing low-pass (windowed-sinc, Blackman window).
 *
 * The browser's AudioContext runs at the device rate (typically 44.1 or 48 kHz). The voice
 * gateway contract requires PCM16 mono at exactly 16 kHz, so microphone audio is *resampled*
 * here — never relabelled. Each output sample is a band-limited interpolation of the input at a
 * fractional position; the kernel's cut-off sits below the lower Nyquist frequency so content
 * above 8 kHz is attenuated instead of folding back as aliasing.
 */

export interface ResamplerOptions {
  /** Kernel half-width in samples of the lower rate (quality vs. CPU). Default 16. */
  halfWidth?: number;
  /** Cut-off as a fraction of the lower Nyquist frequency. Default 0.9. */
  cutoff?: number;
}

function blackman(x: number): number {
  // x in [-1, 1]
  const t = (x + 1) / 2; // 0..1
  return 0.42 - 0.5 * Math.cos(2 * Math.PI * t) + 0.08 * Math.cos(4 * Math.PI * t);
}

function sinc(x: number): number {
  if (x === 0) return 1;
  const px = Math.PI * x;
  return Math.sin(px) / px;
}

export class StreamingResampler {
  readonly inRate: number;
  readonly outRate: number;
  private readonly step: number; // input samples per output sample
  private readonly fc: number; // cut-off, cycles per input sample
  private readonly half: number; // kernel half-width in input samples
  private buf: Float32Array = new Float32Array(0);
  /** Position of the next output sample, in input samples, relative to buf[0]. */
  private pos: number;

  constructor(inRate: number, outRate: number, opts: ResamplerOptions = {}) {
    if (!(inRate > 0) || !(outRate > 0)) throw new Error(`invalid sample rates ${inRate} → ${outRate}`);
    this.inRate = inRate;
    this.outRate = outRate;
    this.step = inRate / outRate;
    const cutoff = opts.cutoff ?? 0.9;
    const nyquistLow = Math.min(inRate, outRate) / 2;
    this.fc = (cutoff * nyquistLow) / inRate;
    // Kernel spans `halfWidth` periods of the lower rate on each side.
    this.half = Math.ceil((opts.halfWidth ?? 16) * Math.max(1, this.step));
    // Start with `half` samples of silent history so the first output is centred on input 0.
    this.buf = new Float32Array(this.half);
    this.pos = this.half;
  }

  /** Feed input samples; returns all output samples that can be produced so far. */
  process(input: Float32Array): Float32Array {
    if (this.inRate === this.outRate) return input.slice();
    const merged = new Float32Array(this.buf.length + input.length);
    merged.set(this.buf, 0);
    merged.set(input, this.buf.length);
    const out: number[] = [];
    const half = this.half;
    const twoFc = 2 * this.fc;
    while (this.pos + half < merged.length) {
      const centre = this.pos;
      const i0 = Math.ceil(centre - half);
      const i1 = Math.floor(centre + half);
      let acc = 0;
      for (let i = i0; i <= i1; i++) {
        const d = i - centre;
        acc += merged[i] * twoFc * sinc(twoFc * d) * blackman(d / half);
      }
      out.push(acc);
      this.pos += this.step;
    }
    // Keep only the history the next call still needs.
    const keepFrom = Math.max(0, Math.floor(this.pos - half) - 1);
    this.buf = merged.slice(keepFrom);
    this.pos -= keepFrom;
    return Float32Array.from(out);
  }

  /** Drain the tail by padding with silence (call at end of a capture burst). */
  flush(): Float32Array {
    if (this.inRate === this.outRate) return new Float32Array(0);
    const out = this.process(new Float32Array(this.half + 1));
    this.reset();
    return out;
  }

  reset(): void {
    this.buf = new Float32Array(this.half);
    this.pos = this.half;
  }
}

/** One-shot convenience wrapper (tests, short clips). */
export function resample(input: Float32Array, inRate: number, outRate: number, opts?: ResamplerOptions): Float32Array {
  const r = new StreamingResampler(inRate, outRate, opts);
  const a = r.process(input);
  const b = r.flush();
  const expected = Math.round((input.length * outRate) / inRate);
  const out = new Float32Array(expected);
  out.set(a.subarray(0, Math.min(a.length, expected)), 0);
  if (a.length < expected) out.set(b.subarray(0, expected - a.length), a.length);
  return out;
}
