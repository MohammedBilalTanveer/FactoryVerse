/**
 * AudioWorklet processor source for microphone capture.
 *
 * Shipped as a string and loaded through a Blob URL so it works identically in the Vite 8 dev
 * server and production builds (no bundler handling of worklet modules needed, no TS in the
 * worklet scope). The processor only copies channel 0 at the context's native rate and posts
 * ~20 ms blocks to the main thread; resampling to 16 kHz happens in `resampler.ts` (tested).
 */
export const PCM_CAPTURE_PROCESSOR = 'fv-pcm-capture';

export const PCM_CAPTURE_WORKLET_SOURCE = `
class FvPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = Math.max(128, Math.round(sampleRate * 0.02));
    this.buf = new Float32Array(this.block);
    this.n = 0;
  }
  process(inputs) {
    const input = inputs[0];
    const ch = input && input[0];
    if (ch) {
      let i = 0;
      while (i < ch.length) {
        const take = Math.min(ch.length - i, this.block - this.n);
        this.buf.set(ch.subarray(i, i + take), this.n);
        this.n += take;
        i += take;
        if (this.n === this.block) {
          this.port.postMessage(this.buf, [this.buf.buffer]);
          this.buf = new Float32Array(this.block);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('${'fv-pcm-capture'}', FvPcmCapture);
`;

let cachedUrl: string | null = null;

export function pcmCaptureWorkletUrl(): string {
  if (!cachedUrl) {
    cachedUrl = URL.createObjectURL(new Blob([PCM_CAPTURE_WORKLET_SOURCE], { type: 'application/javascript' }));
  }
  return cachedUrl;
}
