/**
 * Microphone capture: getUserMedia → AudioWorklet (native rate) → StreamingResampler (→ 16 kHz,
 * anti-aliased) → PCM16 LE frames of 20 ms → onFrame. The AudioContext is created at the device's
 * default rate and the *actual* `ctx.sampleRate` drives the resampler.
 */
import { floatToPcm16, INPUT_SAMPLE_RATE, levelOf, pcm16ToBytes, PcmFramer } from './pcm';
import { PCM_CAPTURE_PROCESSOR, pcmCaptureWorkletUrl } from './pcm-capture.worklet';
import { StreamingResampler } from './resampler';

export interface MicCaptureCallbacks {
  onFrame: (pcm16le: ArrayBuffer) => void;
  onLevel: (level: number) => void;
}

export class MicCapture {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private sink: GainNode | null = null;
  private resampler: StreamingResampler | null = null;
  private framer = new PcmFramer(20, INPUT_SAMPLE_RATE);
  private streaming = false;
  private muted = false;
  /** Bumped by `close()`: an `openMic()` that was still waiting must not switch the microphone on afterwards. */
  private generation = 0;
  private readonly cb: MicCaptureCallbacks;
  deviceId: string | undefined;

  constructor(cb: MicCaptureCallbacks) {
    this.cb = cb;
  }

  get open(): boolean {
    return this.ctx !== null;
  }

  get nativeSampleRate(): number | null {
    return this.ctx?.sampleRate ?? null;
  }

  /** Resolves true when the microphone is open, false when `close()` or a newer `openMic()` overtook this call. */
  async openMic(deviceId?: string): Promise<boolean> {
    if (this.ctx && this.deviceId === deviceId) return true;
    const closing = this.close();
    const generation = this.generation;
    await closing;
    if (generation !== this.generation) return false;
    this.deviceId = deviceId;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (generation !== this.generation) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    try {
      await ctx.audioWorklet.addModule(pcmCaptureWorkletUrl());
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      await ctx.close();
      throw e;
    }
    if (generation !== this.generation) {
      stream.getTracks().forEach((t) => t.stop());
      await ctx.close().catch(() => undefined);
      return false;
    }
    stream.getAudioTracks().forEach((t) => (t.enabled = !this.muted)); // muted before the mic was open
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, PCM_CAPTURE_PROCESSOR, { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    const sink = ctx.createGain();
    sink.gain.value = 0; // keep the graph pulled without echoing the mic
    source.connect(node);
    node.connect(sink);
    sink.connect(ctx.destination);
    this.resampler = new StreamingResampler(ctx.sampleRate, INPUT_SAMPLE_RATE);
    node.port.onmessage = (ev: MessageEvent<Float32Array>) => this.onBlock(ev.data);
    this.ctx = ctx;
    this.stream = stream;
    this.node = node;
    this.source = source;
    this.sink = sink;
    return true;
  }

  private onBlock(block: Float32Array): void {
    if (this.muted) {
      this.cb.onLevel(0);
      return;
    }
    this.cb.onLevel(levelOf(block));
    if (!this.streaming || !this.resampler) return;
    const pcm = floatToPcm16(this.resampler.process(block));
    for (const frame of this.framer.push(pcm)) this.cb.onFrame(pcm16ToBytes(frame));
  }

  async startStreaming(): Promise<void> {
    if (this.ctx?.state === 'suspended') await this.ctx.resume();
    this.resampler?.reset();
    this.streaming = true;
  }

  /** Stop streaming and push the remaining partial frame. */
  stopStreaming(): void {
    if (!this.streaming) return;
    this.streaming = false;
    if (this.resampler) {
      const tail = floatToPcm16(this.resampler.flush());
      for (const frame of this.framer.push(tail)) this.cb.onFrame(pcm16ToBytes(frame));
    }
    const rest = this.framer.drain();
    if (rest && rest.length) this.cb.onFrame(pcm16ToBytes(rest));
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  }

  async close(): Promise<void> {
    this.generation += 1;
    this.streaming = false;
    const { ctx, stream, node, source, sink } = this;
    // Forget everything before awaiting, so a microphone opened meanwhile is not wiped when the await returns.
    this.ctx = null;
    this.stream = null;
    this.node = null;
    this.source = null;
    this.sink = null;
    this.resampler = null;
    this.framer = new PcmFramer(20, INPUT_SAMPLE_RATE);
    if (node) node.port.onmessage = null;
    source?.disconnect();
    node?.disconnect();
    sink?.disconnect();
    stream?.getTracks().forEach((t) => t.stop());
    if (ctx && ctx.state !== 'closed') await ctx.close().catch(() => undefined);
  }
}
