/**
 * UNIT tests for the playback jitter buffer. They evaluate the exact worklet source string that is
 * shipped (pcm-playback.worklet.ts) in a fake AudioWorkletGlobalScope, so what is tested is what runs.
 */
import { describe, expect, it, vi } from 'vitest';
import { PCM_PLAYBACK_PROCESSOR, PCM_PLAYBACK_WORKLET_SOURCE } from './pcm-playback.worklet';

interface RingOpts {
  srcRate?: number;
  outRate?: number;
  prerollMs?: number;
  maxPrerollMs?: number;
  prerollStepMs?: number;
  underrunWindowMs?: number;
}
interface RingEvent {
  type: 'start' | 'underrun' | 'idle';
  offset?: number;
  prerollMs?: number;
  underruns?: number;
}
interface Ring {
  buffered: number;
  prerollMs: number;
  underruns: number;
  gapFrames: number;
  fadeLen: number;
  pushBytes(b: ArrayBuffer | Uint8Array): number;
  pushSamples(s: Float32Array): number;
  flush(): void;
  read(out: Float32Array): void;
  takeEvents(): RingEvent[];
}
type RingCtor = new (o: RingOpts) => Ring;

interface FakePort {
  postMessage: ReturnType<typeof vi.fn>;
  onmessage: ((ev: { data: unknown }) => void) | null;
}
interface Processor {
  port: FakePort;
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}

function loadWorklet(sampleRate = 24000, currentFrame = 0) {
  class FakeProcessor {
    port: FakePort = { postMessage: vi.fn(), onmessage: null };
  }
  const registered: { name?: string; cls?: new (o: unknown) => Processor } = {};
  const factory = new Function(
    'AudioWorkletProcessor',
    'registerProcessor',
    'sampleRate',
    'currentFrame',
    `${PCM_PLAYBACK_WORKLET_SOURCE}\nreturn FvJitterRing;`,
  ) as (...a: unknown[]) => RingCtor;
  const Ring = factory(
    FakeProcessor,
    (name: string, cls: new (o: unknown) => Processor) => Object.assign(registered, { name, cls }),
    sampleRate,
    currentFrame,
  );
  return { Ring, registered };
}

const { Ring } = loadWorklet();
const RATE = 24000;
const BLOCK = 128;

/** Deterministic PRNG so failures reproduce. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Speech-like test signal: random PCM16 values (every sample distinct enough to catch shifts). */
function pcm16Bytes(n: number, seed = 1): { bytes: Uint8Array; samples: Float32Array } {
  const r = rng(seed);
  const bytes = new Uint8Array(n * 2);
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = Math.round((r() * 2 - 1) * 20000) + 0; // + 0 turns -0 into 0
    view.setInt16(i * 2, v, true);
    samples[i] = v / 32768;
  }
  return { bytes, samples };
}

function readBlocks(ring: Ring, blocks: number): Float32Array {
  const out = new Float32Array(blocks * BLOCK);
  for (let b = 0; b < blocks; b++) ring.read(out.subarray(b * BLOCK, (b + 1) * BLOCK));
  return out;
}

/** Index of the first sample of `needle` inside `hay` (exact match of 32 samples). */
function findStart(hay: Float32Array, needle: Float32Array, from = 0): number {
  outer: for (let i = from; i + 32 <= hay.length; i++) {
    for (let k = 0; k < 32; k++) if (hay[i + k] !== needle[k]) continue outer;
    return i;
  }
  return -1;
}

describe('playback jitter ring: PCM16 decode', () => {
  it('decodes identically however the bytes are split, odd byte counts included', () => {
    const { bytes, samples } = pcm16Bytes(500, 7);
    for (const cuts of [[1], [3, 4, 5], [7, 200, 201, 333], [999]]) {
      const ring = new Ring({ prerollMs: 0 });
      let prev = 0;
      for (const c of [...cuts, bytes.length]) {
        ring.pushBytes(bytes.slice(prev, c));
        prev = c;
      }
      expect(ring.buffered).toBe(500);
      const out = new Float32Array(600);
      ring.read(out);
      const fade = ring.fadeLen;
      expect(Array.from(out.subarray(fade, 500))).toEqual(Array.from(samples.subarray(fade, 500)));
    }
  });

  it('decodes negative values and the full Int16 range', () => {
    const bytes = new Uint8Array(8);
    const v = new DataView(bytes.buffer);
    [-32768, -1, 0, 32767].forEach((x, i) => v.setInt16(i * 2, x, true));
    const out = new Float32Array(400);
    // a silent lead first so the fade-in does not touch the values under test
    const lead = new Ring({ prerollMs: 0 });
    lead.pushSamples(new Float32Array(200));
    lead.pushBytes(bytes);
    lead.read(out);
    expect(Array.from(out.subarray(200, 204))).toEqual([-1, -1 / 32768, 0, 32767 / 32768]);
  });
});

describe('playback jitter ring: pre-roll and stitching', () => {
  it('waits the pre-roll time after the first data arrives, then plays every sample in order', () => {
    const ring = new Ring({ prerollMs: 160 });
    const { bytes, samples } = pcm16Bytes(RATE, 3); // 1 s
    ring.pushBytes(bytes.slice(0, 2 * 3000)); // 125 ms of audio
    const silent = readBlocks(ring, 28); // 149 ms of time
    expect(silent.every((x) => x === 0)).toBe(true);
    expect(ring.takeEvents()).toEqual([]);
    ring.pushBytes(bytes.slice(2 * 3000, 2 * 4001)); // odd split on purpose
    ring.pushBytes(bytes.slice(2 * 4001));
    const out = readBlocks(ring, Math.ceil(RATE / BLOCK) + 4);
    const ev = ring.takeEvents();
    expect(ev.map((e) => e.type)).toEqual(['start']);
    expect(ev[0].offset).toBe(0);
    expect(out.subarray(0, 2 * BLOCK).every((x) => x === 0)).toBe(true); // 160 ms reached in block 30
    const start = 2 * BLOCK;
    const fade = ring.fadeLen;
    expect(Array.from(out.subarray(start + fade, start + RATE))).toEqual(Array.from(samples.subarray(fade)));
    expect(ring.underruns).toBe(0);
  });

  it('absorbs real-time delivery with jitter and main-thread stalls up to the pre-roll (no gaps)', () => {
    // Server streams 160 ms chunks at real time (as in the recorded take); the main thread delivers
    // each one late by 0–120 ms (an 8 fps render loop) plus one 140 ms stall.
    const ring = new Ring({ prerollMs: 160 });
    const chunk = 3840;
    const chunks = 40;
    const { bytes, samples } = pcm16Bytes(chunk * chunks, 11);
    const r = rng(5);
    const arrivals = Array.from({ length: chunks }, (_, i) => i * 160 + (i === 20 ? 140 : r() * 120));
    const out = new Float32Array(Math.ceil(((chunks * 160 + 1500) * RATE) / 1000 / BLOCK) * BLOCK);
    let next = 0;
    for (let b = 0; b * BLOCK < out.length; b++) {
      const nowMs = ((b * BLOCK) / RATE) * 1000;
      while (next < chunks && arrivals[next] <= nowMs) {
        ring.pushBytes(bytes.slice(next * chunk * 2, (next + 1) * chunk * 2));
        next++;
      }
      ring.read(out.subarray(b * BLOCK, (b + 1) * BLOCK));
    }
    expect(ring.underruns).toBe(0);
    expect(ring.gapFrames).toBe(0);
    const start = findStart(out, samples.subarray(100), 0) - 100;
    const fade = ring.fadeLen;
    expect(Array.from(out.subarray(start + fade, start + samples.length))).toEqual(Array.from(samples.subarray(fade)));
  });

  it('on a stall longer than the buffer: one underrun, no lost samples, larger pre-roll, no click', () => {
    const ring = new Ring({ prerollMs: 100, prerollStepMs: 60, maxPrerollMs: 400 });
    const { bytes, samples } = pcm16Bytes(RATE, 21);
    ring.pushBytes(bytes.slice(0, 2 * 4800)); // 200 ms
    const a = readBlocks(ring, 80); // 427 ms: 100 ms pre-roll + 200 ms audio, then dry
    expect(ring.takeEvents().map((e) => e.type)).toEqual(['start']);
    const s0 = findStart(a, samples.subarray(100)) - 100;
    // decays instead of jumping to zero at the dry point
    const lastPlayed = s0 + 4799;
    expect(Math.abs(a[lastPlayed + 1])).toBeLessThan(Math.abs(a[lastPlayed]) + 1e-9);
    expect(a[a.length - 1]).toBe(0);
    ring.pushBytes(bytes.slice(2 * 4800)); // late chunk arrives
    const ev = ring.takeEvents();
    expect(ev.map((e) => e.type)).toEqual(['underrun']);
    expect(ev[0].prerollMs).toBeCloseTo(160);
    expect(ring.underruns).toBe(1);
    const b = readBlocks(ring, 200);
    expect(ring.gapFrames).toBeGreaterThan(0);
    // re-buffered up to the grown pre-roll (160 ms), counting the time already spent dry
    const resume = findStart(b, samples.subarray(4900)) - 100;
    const dry = a.length - (s0 + 4800);
    expect(resume + dry).toBeGreaterThanOrEqual(Math.floor(0.16 * RATE));
    expect(resume + dry).toBeLessThanOrEqual(Math.floor(0.16 * RATE) + BLOCK);
    const played = [...Array.from(a.subarray(s0, s0 + 4800)), ...Array.from(b.subarray(resume))];
    // every sample after the fade-ins is present, in order
    const fade = ring.fadeLen;
    expect(played.slice(4800 + fade, RATE)).toEqual(Array.from(samples.subarray(4800 + fade)));
  });

  it('caps the adaptive pre-roll', () => {
    const ring = new Ring({ prerollMs: 100, prerollStepMs: 100, maxPrerollMs: 250 });
    for (let k = 0; k < 5; k++) {
      ring.pushSamples(new Float32Array(RATE));
      readBlocks(ring, Math.ceil((1.5 * RATE) / BLOCK)); // pre-roll, play out and run dry
      ring.takeEvents();
    }
    ring.pushSamples(new Float32Array(10));
    expect(ring.prerollMs).toBe(250);
  });

  it('plays a stream shorter than the pre-roll, then goes idle without counting an underrun', () => {
    const ring = new Ring({ prerollMs: 160, underrunWindowMs: 1000 });
    ring.pushSamples(new Float32Array(1200).fill(0.25)); // 50 ms only
    const out = readBlocks(ring, Math.ceil((0.35 * RATE) / BLOCK));
    expect(out.some((x) => x === 0.25)).toBe(true);
    expect(ring.takeEvents().map((e) => e.type)).toEqual(['start']);
    readBlocks(ring, Math.ceil((1.1 * RATE) / BLOCK));
    expect(ring.takeEvents().map((e) => e.type)).toEqual(['idle']);
    ring.pushSamples(new Float32Array(10)); // next turn, long after: not an underrun
    expect(ring.underruns).toBe(0);
    expect(ring.gapFrames).toBe(0);
    expect(ring.prerollMs).toBeCloseTo(160);
  });

  it('flush (barge-in) drops queued audio and the carried odd byte', () => {
    const ring = new Ring({ prerollMs: 10 });
    ring.pushSamples(new Float32Array(RATE).fill(0.5));
    readBlocks(ring, 4);
    ring.pushBytes(new Uint8Array([0x34])); // dangling odd byte
    ring.flush();
    expect(ring.buffered).toBe(0);
    expect(readBlocks(ring, 4).every((x) => Math.abs(x) < 0.5)).toBe(true);
    const bytes = new Uint8Array(2 * 600);
    new DataView(bytes.buffer).setInt16(2 * 400, 16384, true);
    ring.pushBytes(bytes);
    expect(ring.buffered).toBe(600); // the old odd byte did not shift alignment
    const out = readBlocks(ring, 6);
    expect(out.filter((x) => x === 0.5).length).toBe(1);
    expect(ring.underruns).toBe(0);
  });

  it('grows the ring when the server runs far ahead', () => {
    const ring = new Ring({ prerollMs: 0 });
    const n = 20 * RATE; // 20 s, larger than the initial ~10.9 s ring
    const big = new Float32Array(n);
    for (let i = 0; i < n; i++) big[i] = ((i % 1000) - 500) / 1000;
    ring.pushSamples(big.subarray(0, 1000));
    readBlocks(ring, 2);
    ring.pushSamples(big.subarray(1000));
    expect(ring.buffered).toBe(n - 256);
    const out = readBlocks(ring, Math.ceil(n / BLOCK));
    expect(Array.from(out.subarray(0, n - 256))).toEqual(Array.from(big.subarray(256)));
  });
});

describe('playback jitter ring: resampling fallback (context not at 24 kHz)', () => {
  it('resamples 24 kHz → 48 kHz continuously across arbitrary chunk boundaries', () => {
    const ring = new Ring({ srcRate: 24000, outRate: 48000, prerollMs: 20 });
    const n = 24000;
    const sine = new Float32Array(n);
    for (let i = 0; i < n; i++) sine[i] = 0.5 * Math.cos((2 * Math.PI * 440 * i) / 24000);
    const r = rng(9);
    let off = 0;
    const out = new Float32Array(2 * n + 20 * BLOCK);
    let b = 0;
    while (off < n) {
      const len = 1 + Math.floor(r() * 700);
      ring.pushSamples(sine.subarray(off, off + len));
      off += len;
      ring.read(out.subarray(b * BLOCK, (b + 1) * BLOCK));
      b++;
    }
    while ((b + 1) * BLOCK <= out.length) {
      ring.read(out.subarray(b * BLOCK, (b + 1) * BLOCK));
      b++;
    }
    expect(ring.underruns).toBe(0);
    // no jumps larger than a 440 Hz sine can make between two 48 kHz samples
    const first = out.findIndex((x) => x !== 0);
    const maxStep = 0.5 * 2 * Math.PI * (440 / 48000) * 1.05;
    for (let i = first + ring.fadeLen + 1; i < first + 2 * n - 2; i++) {
      expect(Math.abs(out[i] - out[i - 1])).toBeLessThanOrEqual(maxStep);
    }
    // the interpolated samples land on the source samples at even indices
    for (let i = 200; i < 400; i++) expect(out[first + 2 * i]).toBeCloseTo(sine[i], 6);
  });
});

describe('playback worklet processor', () => {
  it('registers, plays bytes posted over the port, reports start with the audio frame, and flushes', () => {
    const { registered } = loadWorklet(24000, 4800);
    expect(registered.name).toBe(PCM_PLAYBACK_PROCESSOR);
    const proc = new registered.cls!({ processorOptions: { srcRate: 24000, prerollMs: 0 } });
    const bytes = new Uint8Array(2 * 1000);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < 1000; i++) view.setInt16(i * 2, 8192, true);
    proc.port.onmessage!({ data: bytes.buffer });
    const out = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    expect(proc.process([], [out])).toBe(true);
    expect(out[0][BLOCK - 1]).toBe(0.25);
    expect(Array.from(out[1])).toEqual(Array.from(out[0]));
    expect(proc.port.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'start', frame: 4800 }));
    proc.port.onmessage!({ data: { type: 'flush' } });
    const after = [new Float32Array(BLOCK)];
    proc.process([], [after]);
    expect(Math.abs(after[0][BLOCK - 1])).toBeLessThan(0.01);
  });
  it('plays one source at a time: audio of a replaced or detached source never reaches the ring', () => {
    const { registered } = loadWorklet(24000);
    const proc = new registered.cls!({ processorOptions: { srcRate: 24000, prerollMs: 0 } });
    const source = () => ({ onmessage: null as ((e: { data: unknown }) => void) | null, close: vi.fn() });
    const speech = () => {
      const view = new DataView(new ArrayBuffer(2 * 1000));
      for (let i = 0; i < 1000; i++) view.setInt16(i * 2, 8192, true);
      return view.buffer;
    };
    const peak = () => {
      const out = [new Float32Array(BLOCK)];
      proc.process([], [out]);
      return Math.max(...out[0].map(Math.abs));
    };
    const old = source();
    const current = source();
    proc.port.onmessage!({ data: { type: 'port', port: old } });
    expect(old.onmessage).toBeTypeOf('function');
    proc.port.onmessage!({ data: { type: 'port', port: current } });
    expect(old.close).toHaveBeenCalled();
    expect(old.onmessage).toBeNull();
    expect(peak()).toBe(0);
    current.onmessage!({ data: speech() });
    expect(peak()).toBe(0.25);

    proc.port.onmessage!({ data: { type: 'detach' } }); // end of the session, mid-sentence
    expect(current.close).toHaveBeenCalled();
    expect(current.onmessage).toBeNull();
    expect(peak()).toBe(0);
  });
});
