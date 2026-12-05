/** Deterministic, tileable noise helpers for procedural texture generation (no DOM needed). */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(i: number, j: number, seed: number): number {
  let h = (i * 374761393 + j * 668265263 + seed * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const fade = (t: number) => t * t * (3 - 2 * t);

/** Periodic value noise in [0,1]; `period` lattice cells across the unit square (tileable). */
export function valueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const p = (n: number) => ((n % period) + period) % period;
  const a = hash2(p(xi), p(yi), seed);
  const b = hash2(p(xi + 1), p(yi), seed);
  const c = hash2(p(xi), p(yi + 1), seed);
  const d = hash2(p(xi + 1), p(yi + 1), seed);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}

/** Tileable fractal noise in ~[0,1]. */
export function fbm(u: number, v: number, basePeriod: number, octaves: number, seed: number, gain = 0.5): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(u, v, period, seed + o * 17);
    norm += amp;
    amp *= gain;
    period *= 2;
  }
  return sum / norm;
}

/** Tileable cellular (Worley F1) noise in ~[0,1] plus the id of the nearest cell. */
export function cellular(u: number, v: number, cells: number, seed: number): { d: number; id: number } {
  const x = u * cells;
  const y = v * cells;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let best = 9;
  let id = 0;
  for (let dj = -1; dj <= 1; dj++) {
    for (let di = -1; di <= 1; di++) {
      const ci = xi + di;
      const cj = yi + dj;
      const wi = ((ci % cells) + cells) % cells;
      const wj = ((cj % cells) + cells) % cells;
      const px = ci + hash2(wi, wj, seed);
      const py = cj + hash2(wi, wj, seed + 7);
      const d = Math.hypot(px - x, py - y);
      if (d < best) {
        best = d;
        id = hash2(wi, wj, seed + 13);
      }
    }
  }
  return { d: Math.min(1, best), id };
}

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
