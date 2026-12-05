/** UNIT tests for the browser audio helpers (resampler, PCM16, framing, playback scheduling). */
import { describe, expect, it } from 'vitest';
import { floatToPcm16, levelOf, pcm16ToBytes, pcm16ToFloat, PcmFramer } from './pcm';
import { scheduleStart } from './playback';
import { resample, StreamingResampler } from './resampler';
import { backoffMs } from './useVoiceSession';

function sine(freq: number, rate: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(rate * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

/** Goertzel power of `freq` in `x` (normalised amplitude). */
function toneAmplitude(x: Float32Array, freq: number, rate: number): number {
  const k = (2 * Math.PI * freq) / rate;
  let s1 = 0;
  let s2 = 0;
  const c = 2 * Math.cos(k);
  for (let i = 0; i < x.length; i++) {
    const s0 = x[i] + c * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - c * s1 * s2;
  return (2 * Math.sqrt(Math.max(power, 0))) / x.length;
}

function mid(x: Float32Array): Float32Array {
  const q = Math.floor(x.length / 10);
  return x.subarray(q, x.length - q);
}

describe('resampler', () => {
  it.each([48000, 44100, 32000, 22050])('length ratio %i → 16000 is correct', (inRate) => {
    const input = sine(440, inRate, 1);
    const out = resample(input, inRate, 16000);
    expect(out.length).toBe(16000);
    // streaming over odd chunk sizes yields (almost) the same number of samples
    const r = new StreamingResampler(inRate, 16000);
    let total = 0;
    for (let i = 0; i < input.length; i += 509) total += r.process(input.subarray(i, i + 509)).length;
    total += r.flush().length;
    expect(Math.abs(total - 16000)).toBeLessThanOrEqual(2);
  });

  it('preserves in-band frequency content (1 kHz at 48k → 16k)', () => {
    const out = resample(sine(1000, 48000, 0.5), 48000, 16000);
    const a1k = toneAmplitude(mid(out), 1000, 16000);
    expect(a1k).toBeGreaterThan(0.45);
    expect(a1k).toBeLessThan(0.55);
    // energy is at 1 kHz, not elsewhere
    expect(toneAmplitude(mid(out), 3000, 16000)).toBeLessThan(0.01);
  });

  it('preserves a 3 kHz tone from 44.1 kHz', () => {
    const out = resample(sine(3000, 44100, 0.5), 44100, 16000);
    expect(toneAmplitude(mid(out), 3000, 16000)).toBeGreaterThan(0.45);
  });

  it('attenuates content above the 8 kHz Nyquist instead of aliasing', () => {
    // 11 kHz at 48k would alias to 5 kHz if decimated naively
    const out = resample(sine(11000, 48000, 0.5), 48000, 16000);
    expect(toneAmplitude(mid(out), 5000, 16000)).toBeLessThan(0.01);
    // naive decimation for comparison really does alias
    const src = sine(11000, 48000, 0.5);
    const naive = new Float32Array(Math.floor(src.length / 3)).map((_, i) => src[i * 3]);
    expect(toneAmplitude(mid(naive), 5000, 16000)).toBeGreaterThan(0.4);
  });

  it('streaming output matches one-shot output', () => {
    const input = sine(700, 48000, 0.25);
    const oneShot = resample(input, 48000, 16000);
    const r = new StreamingResampler(48000, 16000);
    const parts: number[] = [];
    for (let i = 0; i < input.length; i += 960) parts.push(...r.process(input.subarray(i, i + 960)));
    parts.push(...r.flush());
    for (let i = 0; i < 3000; i++) expect(parts[i]).toBeCloseTo(oneShot[i], 5);
  });

  it('is a pass-through at equal rates', () => {
    const x = sine(500, 16000, 0.01);
    expect(Array.from(new StreamingResampler(16000, 16000).process(x))).toEqual(Array.from(x));
  });
});

describe('pcm16', () => {
  it('encodes with clamping and decodes back', () => {
    const pcm = floatToPcm16(Float32Array.from([0, 0.5, -0.5, 1, -1, 2, -3, Number.NaN]));
    expect(Array.from(pcm)).toEqual([0, 16384, -16384, 32767, -32768, 32767, -32768, 0]);
    const back = pcm16ToFloat(pcm);
    expect(back[1]).toBeCloseTo(0.5, 3);
    expect(back[4]).toBe(-1);
  });

  it('round-trips through little-endian bytes', () => {
    const pcm = Int16Array.from([1, -2, 300, -32768, 32767]);
    const bytes = pcm16ToBytes(pcm);
    expect(new Uint8Array(bytes).slice(0, 4)).toEqual(Uint8Array.from([1, 0, 0xfe, 0xff]));
    expect(Array.from(pcm16ToFloat(bytes)).map((v) => Math.round(v * 0x8000))).toEqual(Array.from(pcm));
  });

  it('frames 20 ms at 16 kHz and drains the remainder', () => {
    const f = new PcmFramer(20, 16000);
    expect(f.frameSamples).toBe(320);
    expect(f.push(new Int16Array(500)).length).toBe(1);
    expect(f.push(new Int16Array(200)).length).toBe(1);
    expect(f.drain()?.length).toBe(60);
    expect(f.drain()).toBeNull();
    expect(() => new PcmFramer(100)).toThrow();
  });

  it('level meter maps silence to 0 and full scale to ~1', () => {
    expect(levelOf(new Float32Array(100))).toBe(0);
    expect(levelOf(new Float32Array(100).fill(1))).toBeCloseTo(1, 5);
  });
});

describe('playback scheduling & reconnect backoff', () => {
  it('buffers after underrun and plays contiguously otherwise', () => {
    expect(scheduleStart(10, 0, 0.08)).toBeCloseTo(10.08);
    expect(scheduleStart(10, 10.5, 0.08)).toBe(10.5);
  });
  it('backs off exponentially with a cap', () => {
    expect([1, 2, 3, 4, 10].map(backoffMs)).toEqual([500, 1000, 2000, 4000, 10000]);
  });
});
