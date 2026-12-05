/**
 * Playback of the model's 24 kHz PCM16 audio with a small jitter buffer.
 *
 * Chunks are scheduled back-to-back on the AudioContext clock. After an underrun (or at the start
 * of a turn) playback is delayed by `jitterMs` so network jitter does not cause gaps. Buffers are
 * created at 24 kHz and the AudioContext converts to the device rate on output. `flush()` stops
 * everything immediately (barge-in / `interrupted`).
 */
import { OUTPUT_SAMPLE_RATE, pcm16ToFloat } from './pcm';

/** Pure scheduling rule (unit-tested): when should a chunk arriving at `now` start? */
export function scheduleStart(now: number, nextFree: number, jitterSec: number): number {
  return nextFree > now ? nextFree : now + jitterSec;
}

export class PcmPlayer {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private nextFree = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private firstPlaybackPending = false;
  private readonly jitterSec: number;
  /** Called (browser clock, ms) when the first chunk after a reset becomes audible. */
  onFirstPlayback: ((atMs: number) => void) | null = null;

  constructor(jitterMs = 80) {
    this.jitterSec = jitterMs / 1000;
  }

  private ensure(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.gain = this.ctx.createGain();
      this.gain.connect(this.ctx.destination);
      this.nextFree = 0;
    }
    return this.ctx;
  }

  /** Call from a user gesture (start / push-to-talk) so autoplay policies allow output. */
  async resume(): Promise<void> {
    const ctx = this.ensure();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
  }

  /** Mark the beginning of a new model turn (first-playback latency will be reported again). */
  armFirstPlayback(): void {
    this.firstPlaybackPending = true;
  }

  enqueue(pcm16le: ArrayBuffer): void {
    const ctx = this.ensure();
    const samples = pcm16ToFloat(pcm16le);
    if (samples.length === 0) return;
    const buffer = ctx.createBuffer(1, samples.length, OUTPUT_SAMPLE_RATE);
    buffer.getChannelData(0).set(samples);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.gain!);
    const start = scheduleStart(ctx.currentTime, this.nextFree, this.jitterSec);
    src.start(start);
    this.nextFree = start + buffer.duration;
    this.sources.add(src);
    src.onended = () => this.sources.delete(src);
    if (this.firstPlaybackPending && this.onFirstPlayback) {
      this.firstPlaybackPending = false;
      const delayMs = Math.max(0, (start - ctx.currentTime) * 1000);
      const cb = this.onFirstPlayback;
      setTimeout(() => cb(Date.now()), delayMs);
    }
  }

  get playing(): boolean {
    return this.sources.size > 0;
  }

  /** Drop all queued and playing audio immediately. */
  flush(): void {
    for (const s of this.sources) {
      try {
        s.onended = null;
        s.stop();
        s.disconnect();
      } catch {
        /* already stopped */
      }
    }
    this.sources.clear();
    this.nextFree = 0;
  }

  async close(): Promise<void> {
    this.flush();
    if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close().catch(() => undefined);
    this.ctx = null;
    this.gain = null;
  }
}
