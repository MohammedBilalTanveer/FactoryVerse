/**
 * Pure terrain + placement helpers for the outdoor surroundings (no three.js scene objects; unit-testable).
 * Flat inside / just outside the fence, then gentle hills and a low berm rising away from the site.
 */
import { fbm, mulberry32, smoothstep } from '../materials/noise';

export type Rect = [number, number, number, number];
export const GROUND_Y = -0.12; // grass surface used by architecture/building.ts (GT)
export const OUTER_RADIUS = 250; // vegetation reaches this far from the fence
export const TERRAIN_HALF = 620; // terrain half-extent from the site centre

export interface SiteInfo {
  fence: Rect;
  apron: Rect;
  gateZ: number;
}

export type Path = [number, number][];

/** Distance from a point to an axis-aligned rect (0 inside). */
export function rectDist(x: number, z: number, r: Rect): number {
  const dx = Math.max(r[0] - x, 0, x - r[2]);
  const dz = Math.max(r[1] - z, 0, z - r[3]);
  return Math.hypot(dx, dz);
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

export function pathDist(x: number, z: number, paths: Path[]): number {
  let d = Infinity;
  for (const p of paths) for (let i = 0; i + 1 < p.length; i++) d = Math.min(d, segDist(x, z, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]));
  return d;
}

/** Three dirt/gravel paths leading away from the site (west gate road, south track, north-east track). */
export function makePaths(s: SiteInfo): Path[] {
  const [fx0, fz0, fx1, fz1] = s.fence;
  const cx = (fx0 + fx1) / 2;
  const mk = (x0: number, z0: number, dx: number, dz: number, len: number, wob: number, seed: number): Path => {
    const pts: Path = [];
    const n = Math.ceil(len / 12);
    const nx = -dz;
    const nz = dx;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * len;
      const w = Math.sin(t * 0.021 + seed) * wob + Math.sin(t * 0.057 + seed * 2.3) * wob * 0.35;
      pts.push([x0 + dx * t + nx * w, z0 + dz * t + nz * w]);
    }
    return pts;
  };
  return [
    mk(fx0 - 1, s.gateZ, -1, 0, 255, 9, 1.3),
    mk(cx + 22, fz1 + 5, 0.15, 0.989, 250, 8, 4.1),
    mk(fx1 - 30, fz0 - 5, 0.55, -0.835, 240, 7, 2.2),
  ];
}

const NOISE_SPAN = 1000;
const n01 = (x: number, z: number, period: number, oct: number, seed: number) => fbm(x / NOISE_SPAN + 0.5, z / NOISE_SPAN + 0.5, period, oct, seed);

/** Terrain height above GROUND_Y (>= ~0). */
export function terrainRise(x: number, z: number, s: SiteInfo, paths: Path[]): number {
  const d = rectDist(x, z, s.fence);
  if (d <= 10) return 0;
  const rise = smoothstep(10, 70, d);
  const far = smoothstep(60, 220, d);
  const hills = (n01(x, z, 6, 4, 901) - 0.5) * 2; // ~[-1,1]
  const ramp = smoothstep(35, 260, d) * 9; // overall rise away from the plant
  const berm = 1.7 * Math.exp(-(((d - 24) / 7) ** 2)) * (0.55 + 0.9 * n01(x, z, 12, 2, 907));
  let h = rise * (hills * (2.2 + 8 * far)) + ramp + berm;
  h = Math.max(h, 0);
  const pd = pathDist(x, z, paths);
  h *= smoothstep(1.5, 7, pd); // paths lie on level ground
  return h;
}

/** Mud-patch weight 0..1 (patches + path shoulders). */
export function mudAt(x: number, z: number, s: SiteInfo, paths: Path[]): number {
  const d = rectDist(x, z, s.fence);
  const patches = smoothstep(0.56, 0.66, n01(x, z, 22, 3, 911));
  const shoulder = 1 - smoothstep(1.6, 4.2, pathDist(x, z, paths));
  const nearSite = smoothstep(2, 6, d); // keep fence line clean grass
  return Math.min(1, Math.max(patches * nearSite * 0.85, shoulder * 0.8));
}

export interface Instance {
  x: number;
  y: number;
  z: number;
  yaw: number;
  s: number;
  variant: number;
  tint: number;
}

export const MAX_COUNTS = { rocks: 110, tufts: 3200 };

export interface Scatter {
  /** specimen trees (always kept) followed by a shuffled list (take a prefix for lower quality) */
  trees: Instance[];
  treesFixed: number;
  shrubs: Instance[];
  rocks: Instance[];
  tufts: Instance[];
  flowers: Instance[]; // variant = colour index
}

/** Mown (bright, near the site) vs meadow (longer, darker, further out) weight, 0 = mown, 1 = meadow. */
export function meadowAt(x: number, z: number, s: SiteInfo): number {
  const d = rectDist(x, z, s.fence);
  const far = smoothstep(14, 110, d);
  const patch = smoothstep(0.45, 0.6, n01(x, z, 8, 3, 941)) * smoothstep(8, 30, d);
  return Math.min(1, Math.max(far, patch));
}

function shuffle<T>(a: T[], r: () => number): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Deterministic full-density scatter, clustered like real woodland, clear of the fence, paths and site. */
export function scatter(s: SiteInfo, paths: Path[]): Scatter {
  const rnd = mulberry32(20261204);
  const [fx0, fz0, fx1, fz1] = s.fence;
  const w = fx1 - fx0;
  const h = fz1 - fz0;
  const y = (x: number, z: number) => GROUND_Y + terrainRise(x, z, s, paths);

  /** Point on the rounded rectangle at offset D outside the fence, arc-length parameter u. */
  const perimeterLength = (D: number) => 2 * (w + h) + 2 * Math.PI * D;
  const pointAt = (u0: number, D: number): [number, number] => {
    let u = ((u0 % perimeterLength(D)) + perimeterLength(D)) % perimeterLength(D);
    const arc = (Math.PI * D) / 2;
    if (u < w) return [fx0 + u, fz0 - D];
    u -= w;
    if (u < arc) { const a = u / D; return [fx1 + Math.sin(a) * D, fz0 - Math.cos(a) * D]; }
    u -= arc;
    if (u < h) return [fx1 + D, fz0 + u];
    u -= h;
    if (u < arc) { const a = u / D; return [fx1 + Math.cos(a) * D, fz1 + Math.sin(a) * D]; }
    u -= arc;
    if (u < w) return [fx1 - u, fz1 + D];
    u -= w;
    if (u < arc) { const a = u / D; return [fx0 - Math.sin(a) * D, fz1 + Math.cos(a) * D]; }
    u -= arc;
    if (u < h) return [fx0 - D, fz1 - u];
    u -= h;
    const a = u / D;
    return [fx0 - Math.cos(a) * D, fz0 - Math.sin(a) * D];
  };

  const ok = (x: number, z: number, minD: number, pathClear: number) => {
    const d = rectDist(x, z, s.fence);
    return d >= minD && d <= OUTER_RADIUS + 5 && pathDist(x, z, paths) >= pathClear;
  };
  const inst = (x: number, z: number, extra: Partial<Instance> = {}): Instance => ({ x, y: y(x, z), z, yaw: rnd() * Math.PI * 2, s: 1, variant: 0, tint: 0.85 + rnd() * 0.3, ...extra });
  const gap = (x: number, z: number) => smoothstep(0.34, 0.5, n01(x, z, 9, 3, 921)); // natural openings in belts
  /** broadleaf a/b (0,1) or conifer (2); `conifer` = probability bias 0..1 */
  const species = (conifer: number, x: number, z: number) => {
    const hill = terrainRise(x, z, s, paths);
    const c = conifer + (hill > 4.5 ? 0.25 : 0);
    return rnd() < c ? 2 : rnd() < 0.5 ? 0 : 1;
  };
  const sz = (lo: number, hi: number, bias = 1) => (lo + rnd() * (hi - lo)) * bias;

  const rest: Instance[] = [];
  const shrubs: Instance[] = [];

  // 1) inner tree belt on/around the berm (d≈29..44): jittered rows with natural gaps
  const L1 = perimeterLength(36);
  for (let u = 0; u < L1; u += 6.5) {
    const [x, z] = pointAt(u + rnd() * 3, 29 + rnd() * 15);
    if (!ok(x, z, 20, 4.5) || gap(x, z) < rnd()) continue;
    rest.push(inst(x, z, { variant: species(0.3, x, z), s: sz(0.75, 1.3) }));
    if (rnd() < 0.5) {
      const a = rnd() * 6.28;
      const px = x + Math.cos(a) * 4;
      const pz = z + Math.sin(a) * 4;
      if (ok(px, pz, 14, 3)) shrubs.push(inst(px, pz, { variant: rnd() < 0.5 ? 0 : 1, s: sz(0.8, 1.4) }));
    }
  }
  // 2) copses / woodland blocks (d 55..225), species-biased per copse, Gaussian spread
  for (let c = 0; c < 22; c++) {
    const [cx, cz] = pointAt(rnd() * perimeterLength(130), 55 + rnd() * 170);
    const rad = 14 + rnd() * 20;
    const n = Math.round(24 + rnd() * 32);
    const bias = rnd() < 0.4 ? 0.8 : rnd() < 0.5 ? 0.1 : 0.4;
    const big = 0.85 + rnd() * 0.35;
    for (let i = 0; i < n; i++) {
      const a = rnd() * 6.28;
      const rr = rad * Math.sqrt(-2 * Math.log(1 - rnd() * 0.97)) * 0.55;
      const x = cx + Math.cos(a) * rr;
      const z = cz + Math.sin(a) * rr;
      if (!ok(x, z, 24, 4.5)) continue;
      rest.push(inst(x, z, { variant: species(bias, x, z), s: sz(0.7, 1.4, big) }));
      if (rnd() < 0.28) {
        const px = x + (rnd() - 0.5) * 7;
        const pz = z + (rnd() - 0.5) * 7;
        if (ok(px, pz, 20, 3)) shrubs.push(inst(px, pz, { variant: rnd() < 0.6 ? 0 : 1, s: sz(0.8, 1.5) }));
      }
    }
  }
  // 3) continuous far tree line (d≈205..245), mostly conifers, thick band
  const L3 = perimeterLength(225);
  for (let u = 0; u < L3; u += 6.5) {
    const [x, z] = pointAt(u + rnd() * 4, 205 + rnd() * 40);
    if (!ok(x, z, 100, 4.5)) continue;
    rest.push(inst(x, z, { variant: species(0.6, x, z), s: sz(0.9, 1.5) }));
  }
  // 4) sparse singles
  for (let i = 0, t = 0; i < 60 && t < 4000; t++) {
    const [x, z] = pointAt(rnd() * perimeterLength(120), 25 + rnd() * 190);
    if (!ok(x, z, 20, 4.5)) continue;
    i++;
    rest.push(inst(x, z, { variant: species(0.35, x, z), s: sz(0.8, 1.4) }));
  }
  // hedge / shrub row just outside the fence (gate and paths left open)
  const L4 = perimeterLength(3.5);
  for (let u = 0; u < L4; u += 3) {
    const [x, z] = pointAt(u + rnd() * 1.2, 3.2 + rnd() * 1.2);
    if (!ok(x, z, 2, 3.2)) continue;
    shrubs.push(inst(x, z, { variant: 0, s: sz(0.9, 1.25) }));
  }
  // scattered shrubs
  for (let i = 0, t = 0; i < 90 && t < 3000; t++) {
    const [x, z] = pointAt(rnd() * perimeterLength(60), 8 + rnd() * 110);
    if (!ok(x, z, 7, 3) || gap(x, z) < 0.4) continue;
    i++;
    shrubs.push(inst(x, z, { variant: rnd() < 0.55 ? 0 : 1, s: sz(0.7, 1.5) }));
  }

  // specimen trees flanking the west gate / car park / entrance approach and at the corners (always kept)
  const fixed: Instance[] = [];
  const spec: [number, number, number][] = [
    [-9, -26, 1.25], [-12, 27, 1.15], [-18, -42, 1.3], [-20, 44, 1.2], [-30, 6, 1.0],
  ];
  for (const [dx, dz, k] of spec) {
    const x = fx0 + dx;
    const z = s.gateZ + dz;
    if (ok(x, z, 4, 5)) fixed.push(inst(x, z, { variant: 1, s: k }));
  }
  for (const [x, z] of [[fx1 + 8, fz1 - 14], [fx1 - 40, fz0 - 9], [fx1 - 60, fz1 + 9]] as [number, number][]) {
    if (ok(x, z, 4, 5)) fixed.push(inst(x, z, { variant: 0, s: 1.15 }));
  }

  // rocks
  const rocks: Instance[] = [];
  for (let i = 0, t = 0; i < MAX_COUNTS.rocks && t < 4000; t++) {
    const [x, z] = pointAt(rnd() * perimeterLength(70), 6 + rnd() * 180);
    if (!ok(x, z, 6, 2.5)) continue;
    i++;
    rocks.push(inst(x, z, { variant: rnd() < 0.5 ? 0 : 1, s: 0.5 + rnd() * rnd() * 2.2 }));
  }

  // grass tufts: strip between apron and fence (inside) + band outside, denser near the fence
  const tufts: Instance[] = [];
  const [ax0, az0, ax1, az1] = s.apron;
  for (let i = 0; i < 360; i++) {
    const side = Math.floor(rnd() * 4);
    const t = rnd();
    const off = 0.7 + rnd() * 2.8;
    let x = 0;
    let z = 0;
    if (side === 0) { x = fx0 + t * w; z = fz0 + off; }
    else if (side === 1) { x = fx0 + t * w; z = fz1 - off; }
    else if (side === 2) { x = fx0 + off; z = fz0 + t * h; }
    else { x = fx1 - off; z = fz0 + t * h; }
    if (x > ax0 && x < ax1 && z > az0 && z < az1) continue;
    if (side === 2 && Math.abs(z - s.gateZ) < 5) continue;
    tufts.push({ x, y: GROUND_Y, z, yaw: rnd() * 6.28, s: 0.8 + rnd() * 0.8, variant: 0, tint: 0.85 + rnd() * 0.3 });
  }
  for (let i = 0, t = 0; i < MAX_COUNTS.tufts && t < MAX_COUNTS.tufts * 40; t++) {
    const [x, z] = pointAt(rnd() * perimeterLength(20), 0.6 + -Math.log(1 - rnd() * 0.98) * 16);
    if (!ok(x, z, 0.6, 2.0)) continue;
    i++;
    tufts.push(inst(x, z, { s: 0.8 + rnd() * 1.0 + meadowAt(x, z, s) * 0.5 }));
  }
  // wildflower specks in drifts near the edges
  const flowers: Instance[] = [];
  for (let c = 0, t = 0; c < 70 && t < 3000; t++) {
    const [cx, cz] = pointAt(rnd() * perimeterLength(20), 2 + rnd() * 70);
    if (!ok(cx, cz, 2, 2.5)) continue;
    c++;
    const col = Math.floor(rnd() * 4);
    const n = 10 + Math.floor(rnd() * 22);
    for (let i = 0; i < n; i++) {
      const a = rnd() * 6.28;
      const rr = rnd() * 2.2;
      const x = cx + Math.cos(a) * rr;
      const z = cz + Math.sin(a) * rr;
      if (!ok(x, z, 0.6, 2)) continue;
      flowers.push(inst(x, z, { variant: rnd() < 0.8 ? col : Math.floor(rnd() * 4), s: 0.7 + rnd() * 0.7 }));
    }
  }

  return {
    trees: [...fixed, ...shuffle(rest, rnd)],
    treesFixed: fixed.length,
    shrubs: shuffle(shrubs, rnd),
    rocks,
    tufts: shuffle(tufts, rnd),
    flowers: shuffle(flowers, rnd),
  };
}
