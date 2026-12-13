/**
 * AudioWorklet processor source for the assistant's speech (24 kHz PCM16 LE from /ws/voice).
 *
 * Why a worklet: the old player scheduled one AudioBufferSourceNode per chunk from the main thread.
 * The server streams audio at roughly real time (160 ms chunks), so the browser only ever had about
 * 80 ms queued. A main-thread stall longer than that (the 3D render loop runs at ~8 fps on an
 * iGPU, so a frame can take 120 ms) made the queue run dry, and the scheduler then restarted 80 ms
 * *later*: an audible gap in the middle of a word ("t… he").
 *
 * Audio arrives either from the voice-socket Web Worker over a MessagePort handed in with
 * \`{ type: 'port', port }\` (normal path: no main thread involved at all) or as raw bytes posted
 * by the main thread (fallback). Everything else runs on the audio thread:
 *   - PCM16 decode with a carried odd byte, so chunk boundaries never shift sample alignment;
 *   - a growable ring buffer with a pre-roll (jitter buffer) before playback starts;
 *   - sample-accurate reading straight across chunk boundaries (with a stateful linear resampler
 *     when the AudioContext could not be created at 24 kHz);
 *   - on a real underrun: a short decay instead of a click, then re-buffering with a larger
 *     pre-roll (adaptive, capped) so the same stall does not repeat;
 *   - `flush` (barge-in / `interrupted`) drops everything immediately.
 *
 * Shipped as a string and loaded through a Blob URL, like the capture worklet. The same source is
 * evaluated in the unit tests (audio.playback.test.ts), so what is tested is what ships.
 */
export const PCM_PLAYBACK_PROCESSOR = 'fv-pcm-playback';

export const PCM_PLAYBACK_WORKLET_SOURCE = `
class FvJitterRing {
  /**
   * opts: srcRate (Hz of the PCM), outRate (Hz of the AudioContext), prerollMs, maxPrerollMs,
   * prerollStepMs, underrunWindowMs (data arriving within this long of running dry counts as an
   * underrun; longer silences are the end of speech).
   *
   * The pre-roll is a *time* delay: playback starts prerollMs after the first data of a stream
   * arrives. The server streams at about real time, so the buffer level when chunk k is due is
   * prerollMs minus how much later chunk k was delivered than the first one. A sample-count
   * threshold would give no protection at all, since one 160 ms chunk already fills it.
   */
  constructor(opts) {
    const o = opts || {};
    this.srcRate = o.srcRate || 24000;
    this.outRate = o.outRate || this.srcRate;
    this.step = this.srcRate / this.outRate;
    this.prerollBase = Math.max(0, o.prerollMs == null ? 160 : o.prerollMs);
    this.prerollMax = Math.max(this.prerollBase, o.maxPrerollMs == null ? 400 : o.maxPrerollMs);
    this.prerollStep = Math.max(0, o.prerollStepMs == null ? 60 : o.prerollStepMs);
    this.preroll = this.prerollBase; // ms, adaptive
    this.underrunWindowFrames = Math.round((this.outRate * (o.underrunWindowMs == null ? 1000 : o.underrunWindowMs)) / 1000);
    this.buf = new Float32Array(1 << 18); // ~10.9 s at 24 kHz; grows if the server runs far ahead
    this.mask = this.buf.length - 1;
    this.r = 0; // absolute read index (samples consumed)
    this.w = 0; // absolute write index (samples written)
    this.frac = 0; // fractional read position between r and r + 1 (resampling only)
    this.odd = -1; // low byte carried over from a chunk with an odd byte count
    this.playing = false;
    this.active = false; // inside a stream (between first data and going idle)
    this.starvedFrames = -1; // output frames since playback ran dry (-1: not starved)
    this.waitFrames = -1; // output frames waited since data arrived while not playing (-1: not waiting)
    this.fadeIn = 0; // samples of fade-in remaining
    this.fadeLen = Math.max(1, Math.round(this.outRate * 0.003));
    this.tail = 0; // last output value, decayed on underrun to avoid a click
    this.underruns = 0;
    this.gapFrames = 0; // output frames of silence caused by underruns (dry time + re-buffering)
    this.rebuffering = false;
    this.events = [];
  }

  get buffered() {
    return this.w - this.r;
  }

  get prerollMs() {
    return this.preroll;
  }

  ensureCapacity(extra) {
    const need = this.buffered + extra;
    if (need <= this.buf.length) return;
    let size = this.buf.length;
    while (size < need) size *= 2;
    const next = new Float32Array(size);
    for (let i = this.r; i < this.w; i++) next[i & (size - 1)] = this.buf[i & this.mask];
    this.buf = next;
    this.mask = size - 1;
  }

  onWrite(n) {
    if (n <= 0) return;
    if (this.starvedFrames >= 0) {
      // Ran dry and data came back soon after: that was an underrun (late delivery), not the end of
      // speech. Grow the pre-roll so the same stall is absorbed next time.
      if (this.active && this.starvedFrames <= this.underrunWindowFrames) {
        this.underruns += 1;
        this.gapFrames += this.starvedFrames;
        this.rebuffering = true;
        // The time spent dry already pushed playback later than the arrivals by that much (the
        // headroom was 0 when the buffer emptied), so it counts toward the re-buffer wait: the gap
        // is max(pre-roll, dry time) instead of dry time + pre-roll.
        this.waitFrames = this.starvedFrames;
        this.preroll = Math.min(this.prerollMax, this.preroll + this.prerollStep);
        this.events.push({ type: 'underrun', prerollMs: this.prerollMs, underruns: this.underruns });
      }
      this.starvedFrames = -1;
    }
    if (!this.playing && this.waitFrames < 0) this.waitFrames = 0;
    this.active = true;
  }

  /** Raw little-endian PCM16 bytes (any length, odd counts included). */
  pushBytes(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const total = u8.length + (this.odd >= 0 ? 1 : 0);
    const n = total >> 1;
    this.ensureCapacity(n);
    let i = 0;
    let w = this.w;
    if (this.odd >= 0 && u8.length > 0) {
      const v = this.odd | (u8[0] << 8);
      this.buf[w++ & this.mask] = (v >= 32768 ? v - 65536 : v) / 32768;
      this.odd = -1;
      i = 1;
    }
    for (; i + 1 < u8.length; i += 2) {
      const v = u8[i] | (u8[i + 1] << 8);
      this.buf[w++ & this.mask] = (v >= 32768 ? v - 65536 : v) / 32768;
    }
    if (i < u8.length) this.odd = u8[i];
    const written = w - this.w;
    this.w = w;
    this.onWrite(written);
    return written;
  }

  /** Float samples at srcRate (tests / synthetic input). */
  pushSamples(samples) {
    this.ensureCapacity(samples.length);
    for (let i = 0; i < samples.length; i++) this.buf[(this.w + i) & this.mask] = samples[i];
    this.w += samples.length;
    this.onWrite(samples.length);
    return samples.length;
  }

  /** Drop everything now (barge-in). The adapted pre-roll is kept: the network has not changed. */
  flush() {
    this.r = this.w = 0;
    this.frac = 0;
    this.odd = -1;
    this.playing = false;
    this.active = false;
    this.starvedFrames = -1;
    this.rebuffering = false;
    this.waitFrames = -1;
    this.fadeIn = 0;
    this.tail = 0;
  }

  /** Fill \`out\` (Float32Array of output frames). Never blocks; silence when there is nothing to play. */
  read(out) {
    const n = out.length;
    let i = 0;
    while (i < n) {
      const need = this.frac > 0 ? 2 : 1;
      if (!this.playing) {
        const ready = this.buffered >= need && this.waitFrames >= 0 && (this.waitFrames * 1000) / this.outRate >= this.preroll;
        if (!ready) break;
        this.playing = true;
        this.waitFrames = -1;
        this.rebuffering = false;
        this.fadeIn = this.fadeLen;
        this.events.push({ type: 'start', offset: i });
      }
      // Sample-accurate read across chunk boundaries: one ring, one continuous read position.
      if (this.buffered < need) {
        this.playing = false;
        this.starvedFrames = 0;
        this.waitFrames = -1;
        break;
      }
      const a = this.buf[this.r & this.mask];
      let v = this.frac > 0 ? a + (this.buf[(this.r + 1) & this.mask] - a) * this.frac : a;
      if (this.fadeIn > 0) {
        v *= 1 - this.fadeIn / (this.fadeLen + 1);
        this.fadeIn -= 1;
      }
      out[i++] = v;
      this.tail = v;
      this.frac += this.step;
      if (this.frac >= 1) {
        const adv = Math.floor(this.frac);
        this.r += adv;
        this.frac -= adv;
      }
    }
    const silentFrom = i;
    // Silence for the rest of the block: decay from the last value instead of jumping to zero.
    for (; i < n; i++) {
      this.tail *= 0.92;
      if (Math.abs(this.tail) < 1e-5) this.tail = 0;
      out[i] = this.tail;
    }
    if (this.rebuffering && !this.playing) this.gapFrames += n - silentFrom;
    if (!this.playing && this.waitFrames >= 0) this.waitFrames += n - silentFrom;
    if (this.starvedFrames >= 0) {
      this.starvedFrames += n - silentFrom;
      if (this.active && this.starvedFrames > this.underrunWindowFrames) {
        // Nothing for a long while: speech ended (or a tool-call pause). Not an underrun.
        this.active = false;
        this.starvedFrames = -1;
        this.r = this.w = 0; // empty now (a lone leftover sample is dropped); keeps indices small
        this.frac = 0;
        this.events.push({ type: 'idle' });
      }
    }
  }

  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}

if (typeof AudioWorkletProcessor !== 'undefined' && typeof registerProcessor === 'function') {
  class FvPcmPlayback extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const p = (options && options.processorOptions) || {};
      this.ring = new FvJitterRing(Object.assign({}, p, { outRate: sampleRate }));
      // One source at a time. A port that is replaced or detached is closed here, on the audio thread, so audio
      // the old socket still had in flight can never reach the ring of a newer session.
      this.source = null;
      const detach = () => {
        if (!this.source) return;
        this.source.onmessage = null;
        this.source.close();
        this.source = null;
      };
      const onData = (ev) => {
        const d = ev.data;
        if (d instanceof ArrayBuffer) this.ring.pushBytes(d);
        else if (d && d.type === 'flush') this.ring.flush();
        else if (d && d.type === 'detach') {
          detach();
          this.ring.flush();
        } else if (d && d.type === 'port' && d.port) {
          // A direct line from the voice-socket worker: audio and barge-in flushes skip the main thread.
          detach();
          this.source = d.port;
          d.port.onmessage = onData;
        }
      };
      this.port.onmessage = onData;
    }
    process(_inputs, outputs) {
      const out = outputs[0];
      if (!out || !out[0]) return true;
      this.ring.read(out[0]);
      for (let c = 1; c < out.length; c++) out[c].set(out[0]);
      const events = this.ring.takeEvents();
      for (let k = 0; k < events.length; k++) {
        const e = events[k];
        if (e.type === 'start') e.frame = currentFrame + e.offset;
        e.gapMs = (this.ring.gapFrames * 1000) / sampleRate;
        e.prerollMs = this.ring.prerollMs;
        this.port.postMessage(e);
      }
      return true;
    }
  }
  registerProcessor('${PCM_PLAYBACK_PROCESSOR}', FvPcmPlayback);
}
`;

let cachedUrl: string | null = null;

export function pcmPlaybackWorkletUrl(): string {
  if (!cachedUrl) {
    cachedUrl = URL.createObjectURL(new Blob([PCM_PLAYBACK_WORKLET_SOURCE], { type: 'application/javascript' }));
  }
  return cachedUrl;
}
