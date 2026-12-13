/**
 * Playback of the model's 24 kHz PCM16 audio.
 *
 * All timing-critical work runs on the audio thread in an AudioWorklet (pcm-playback.worklet.ts):
 * PCM16 decode, a jitter buffer with pre-roll, sample-accurate stitching of chunks, adaptive
 * re-buffering after an underrun. Normally the audio does not touch the main thread at all: the
 * voice-socket worker posts it straight into the worklet through `createSourcePort()`. `enqueue()`
 * (main thread → worklet) remains as the fallback path.
 *
 * The AudioContext is created at 24 kHz when the browser allows it (the browser then converts to
 * the device rate in its own mixer); otherwise the worklet resamples with carried state.
 * `flush()` drops everything immediately (barge-in / `interrupted`).
 */
import { OUTPUT_SAMPLE_RATE } from './pcm';
import { PCM_PLAYBACK_PROCESSOR, pcmPlaybackWorkletUrl } from './pcm-playback.worklet';

export interface PlaybackStats {
  /** Times playback ran dry while speech was still streaming. */
  underruns: number;
  /** Total silence (ms) caused by those underruns, including re-buffering. */
  gapMs: number;
  /** Current (adaptive) pre-roll. */
  prerollMs: number;
}

type WorkletEvent =
  | { type: 'start'; frame: number; gapMs: number; prerollMs: number }
  | { type: 'underrun'; underruns: number; gapMs: number; prerollMs: number }
  | { type: 'idle'; gapMs: number; prerollMs: number };

export interface PcmPlayerOptions {
  /** Audio buffered before playback starts (and again after an underrun). Default 160 ms. */
  prerollMs?: number;
  /** Upper bound for the adaptive pre-roll. Default 400 ms. */
  maxPrerollMs?: number;
}

export class PcmPlayer {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private loading: Promise<void> | null = null;
  /** Chunks received before the worklet module finished loading. */
  private pending: ArrayBuffer[] = [];
  private firstPlaybackPending = false;
  private active = false;
  /** Bumped when the source is detached: a port still waiting for the worklet to load is then dropped. */
  private sourceEpoch = 0;
  private readonly opts: Required<PcmPlayerOptions>;
  readonly stats: PlaybackStats = { underruns: 0, gapMs: 0, prerollMs: 0 };
  /** Called (browser clock, ms) when the first chunk after `armFirstPlayback()` becomes audible. */
  onFirstPlayback: ((atMs: number) => void) | null = null;

  constructor(opts: PcmPlayerOptions = {}) {
    this.opts = { prerollMs: opts.prerollMs ?? 160, maxPrerollMs: opts.maxPrerollMs ?? 400 };
    this.stats.prerollMs = this.opts.prerollMs;
  }

  private ensure(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      let ctx: AudioContext;
      try {
        ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: OUTPUT_SAMPLE_RATE });
      } catch {
        ctx = new AudioContext({ latencyHint: 'interactive' }); // worklet resamples instead
      }
      const gain = ctx.createGain();
      gain.connect(ctx.destination);
      this.ctx = ctx;
      this.node = null;
      this.active = false;
      this.loading = ctx.audioWorklet
        .addModule(pcmPlaybackWorkletUrl())
        .then(() => {
          if (this.ctx !== ctx || ctx.state === 'closed') return;
          const node = new AudioWorkletNode(ctx, PCM_PLAYBACK_PROCESSOR, {
            numberOfInputs: 0,
            numberOfOutputs: 1,
            outputChannelCount: [1],
            processorOptions: { srcRate: OUTPUT_SAMPLE_RATE, prerollMs: this.opts.prerollMs, maxPrerollMs: this.opts.maxPrerollMs },
          });
          node.port.onmessage = (ev: MessageEvent<WorkletEvent>) => this.onWorkletEvent(ctx, ev.data);
          node.connect(gain);
          this.node = node;
          for (const buf of this.pending) node.port.postMessage(buf, [buf]);
          this.pending = [];
        })
        .catch((e: unknown) => {
          // A context closed while its module was loading (e.g. React StrictMode's dev double mount) is not a failure.
          if (this.ctx !== ctx || ctx.state === 'closed') return;
          console.error('[voice] playback worklet failed to load', e);
        });
    }
    return this.ctx;
  }

  private onWorkletEvent(ctx: AudioContext, e: WorkletEvent): void {
    this.stats.gapMs = e.gapMs;
    this.stats.prerollMs = e.prerollMs;
    if (e.type === 'underrun') {
      this.stats.underruns = e.underruns;
    } else if (e.type === 'start') {
      this.active = true;
      if (this.firstPlaybackPending && this.onFirstPlayback) {
        this.firstPlaybackPending = false;
        // The message reaches us late if the main thread is busy; correct by the audio clock.
        const lateMs = Math.max(0, (ctx.currentTime - e.frame / ctx.sampleRate) * 1000);
        this.onFirstPlayback(Date.now() - lateMs);
      }
    } else if (e.type === 'idle') {
      this.active = false;
    }
  }

  /** Call from a user gesture (start / push-to-talk) so autoplay policies allow output. */
  async resume(): Promise<void> {
    const ctx = this.ensure();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
  }

  /** Resolves once the worklet is running (tests / dev harness). */
  async ready(): Promise<void> {
    this.ensure();
    await this.loading;
  }

  /**
   * A MessagePort whose messages (PCM16 bytes, `{ type: 'flush' }`) go straight to the worklet.
   * Hand it to the voice-socket worker. Messages sent before the worklet has loaded are queued by
   * the channel and delivered once it is running. A new port replaces the previous one.
   */
  createSourcePort(): MessagePort | null {
    if (typeof MessageChannel === 'undefined' || typeof AudioContext === 'undefined') return null;
    this.ensure();
    const { port1, port2 } = new MessageChannel();
    const loading = this.loading;
    const epoch = ++this.sourceEpoch;
    void loading?.then(() => {
      if (this.node && this.loading === loading && this.sourceEpoch === epoch) this.node.port.postMessage({ type: 'port', port: port1 }, [port1]);
      else port1.close();
    });
    return port2;
  }

  /** Mark the beginning of a new model turn (first-playback latency will be reported again). */
  armFirstPlayback(): void {
    this.firstPlaybackPending = true;
  }

  /** Queue raw PCM16 LE bytes. The buffer is transferred to the audio thread (do not reuse it). */
  enqueue(pcm16le: ArrayBuffer): void {
    this.ensure();
    if (pcm16le.byteLength === 0) return;
    this.active = true;
    if (this.node) this.node.port.postMessage(pcm16le, [pcm16le]);
    else this.pending.push(pcm16le);
  }

  /** True while a stream is buffered or playing (until the worklet reports it went idle). */
  get playing(): boolean {
    return this.active;
  }

  /** Drop all queued and playing audio immediately. */
  flush(): void {
    this.pending = [];
    this.active = false;
    this.node?.port.postMessage({ type: 'flush' });
  }

  /** End of a session: drop all audio and ignore whatever its socket still has in flight. */
  detachSource(): void {
    this.sourceEpoch += 1;
    this.pending = [];
    this.active = false;
    this.node?.port.postMessage({ type: 'detach' });
  }

  async close(): Promise<void> {
    this.detachSource();
    this.node?.disconnect();
    this.node = null;
    if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close().catch(() => undefined);
    this.ctx = null;
    this.loading = null;
  }
}
