/**
 * Procedural PBR texture generators (DataTexture, no DOM, no downloads).
 * Every generator is cached by key. Textures assume UVs in METRES (see models/merge.ts boxUV),
 * so `repeat = 1 / tileMetres`.
 */
import * as THREE from 'three';
import { cellular, clamp01, fbm, mulberry32, smoothstep, valueNoise } from './noise';

export interface SurfaceMaps {
  map?: THREE.Texture;
  normalMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
  alphaMap?: THREE.Texture;
}

type PixelFn = (u: number, v: number, px: number, py: number, out: Float32Array) => void;
/** out = [r, g, b, roughness, height, alpha] all 0..1 */

const cache = new Map<string, SurfaceMaps>();

function makeTex(data: Uint8Array, size: number, srgb: boolean, anisotropy = 8): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface BuildOpts {
  size: number;
  tile: number; // metres per texture tile
  normalStrength: number;
  wantMap?: boolean;
  wantRough?: boolean;
  wantNormal?: boolean;
  wantAlpha?: boolean;
  anisotropy?: number;
}

function build(fn: PixelFn, o: BuildOpts): SurfaceMaps {
  const { size } = o;
  const n = size * size;
  const col = new Uint8Array(n * 4);
  const rough = new Uint8Array(n * 4);
  const alpha = new Uint8Array(n * 4);
  const height = new Float32Array(n);
  const out = new Float32Array(6);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      out.fill(0);
      out[3] = 1;
      out[5] = 1;
      fn((x + 0.5) / size, (y + 0.5) / size, x, y, out);
      const i = y * size + x;
      col[i * 4] = clamp01(out[0]) * 255;
      col[i * 4 + 1] = clamp01(out[1]) * 255;
      col[i * 4 + 2] = clamp01(out[2]) * 255;
      col[i * 4 + 3] = 255;
      const r = clamp01(out[3]) * 255;
      rough[i * 4] = r;
      rough[i * 4 + 1] = r;
      rough[i * 4 + 2] = r;
      rough[i * 4 + 3] = 255;
      const a = clamp01(out[5]) * 255;
      alpha[i * 4] = a;
      alpha[i * 4 + 1] = a;
      alpha[i * 4 + 2] = a;
      alpha[i * 4 + 3] = 255;
      height[i] = out[4];
    }
  }
  const res: SurfaceMaps = {};
  const rep = 1 / o.tile;
  const aniso = o.anisotropy ?? 8;
  if (o.wantMap !== false) res.map = makeTex(col, size, true, aniso);
  if (o.wantRough !== false) res.roughnessMap = makeTex(rough, size, false, aniso);
  if (o.wantAlpha) res.alphaMap = makeTex(alpha, size, false, aniso);
  if (o.wantNormal !== false) {
    const nm = new Uint8Array(n * 4);
    const s = o.normalStrength;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const xl = (x - 1 + size) % size;
        const xr = (x + 1) % size;
        const yu = (y - 1 + size) % size;
        const yd = (y + 1) % size;
        const dx = (height[y * size + xr] - height[y * size + xl]) * s;
        const dy = (height[yd * size + x] - height[yu * size + x]) * s;
        const len = Math.hypot(dx, dy, 1);
        const i = (y * size + x) * 4;
        nm[i] = ((-dx / len) * 0.5 + 0.5) * 255;
        nm[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
        nm[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
        nm[i + 3] = 255;
      }
    }
    res.normalMap = makeTex(nm, size, false, aniso);
  }
  for (const t of Object.values(res)) (t as THREE.Texture).repeat.set(rep, rep);
  return res;
}

function cached(key: string, make: () => SurfaceMaps): SurfaceMaps {
  let v = cache.get(key);
  if (!v) {
    v = make();
    cache.set(key, v);
  }
  return v;
}

/** Anisotropic periodic value noise (separate periods along u and v). */
function aniso(u: number, v: number, pu: number, pv: number, seed: number): number {
  const x = u * pu;
  const y = v * pv;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const f = (t: number) => t * t * (3 - 2 * t);
  const xf = f(x - xi);
  const yf = f(y - yi);
  const h = (i: number, j: number) => {
    const a = ((i % pu) + pu) % pu;
    const b = ((j % pv) + pv) % pv;
    let k = (a * 374761393 + b * 668265263 + seed * 982451653) | 0;
    k = Math.imul(k ^ (k >>> 13), 1274126177);
    return ((k ^ (k >>> 16)) >>> 0) / 4294967296;
  };
  const a = h(xi, yi);
  const b = h(xi + 1, yi);
  const c = h(xi, yi + 1);
  const d = h(xi + 1, yi + 1);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}

const hashPx = (x: number, y: number, seed: number) => {
  let k = (x * 73856093) ^ (y * 19349663) ^ (seed * 83492791);
  k = Math.imul(k ^ (k >>> 13), 1274126177);
  return ((k ^ (k >>> 16)) >>> 0) / 4294967296;
};

// ─────────────────────────── floors ───────────────────────────

/** Power-floated / sealed concrete with stains, aggregate speckle and saw-cut joints every `tile` m. */
export function concreteMaps(tile = 6): SurfaceMaps {
  return cached(`concrete:${tile}`, () => {
    const size = 256; // placeholder: replaced by the Poly Haven map (materials/pbr.ts) once loaded
    const jointPx = 1.2 / size;
    return build(
      (u, v, px, py, o) => {
        const mottle = fbm(u, v, 4, 5, 11);
        const stain = smoothstep(0.55, 0.75, fbm(u, v, 3, 4, 23));
        const wear = fbm(u, v, 8, 3, 31);
        const spk = hashPx(px, py, 5);
        let g = 0.56 + (mottle - 0.5) * 0.12 - stain * 0.08 + (wear - 0.5) * 0.04;
        if (spk > 0.985) g -= 0.1;
        else if (spk < 0.012) g += 0.06;
        const edge = Math.min(u, v, 1 - u, 1 - v);
        const joint = edge < jointPx ? 1 : 0;
        if (joint) g *= 0.45;
        o[0] = g * 1.02;
        o[1] = g;
        o[2] = g * 0.96;
        o[3] = 0.42 + stain * 0.22 + (mottle - 0.5) * 0.18 + joint * 0.3;
        o[4] = fbm(u, v, 32, 3, 47) * 0.25 - joint * 1.5;
      },
      { size, tile, normalStrength: 2.2, anisotropy: 16 },
    );
  });
}

/** Grey epoxy resin: smooth, slight orange peel, scuffs and faint tyre marks. */
export function epoxyMaps(tile = 4): SurfaceMaps {
  return cached(`epoxy:${tile}`, () =>
    build(
      (u, v, _px, _py, o) => {
        const mot = fbm(u, v, 3, 4, 101);
        const scuff = smoothstep(0.66, 0.85, aniso(u, v, 8, 40, 103) * 0.4 + fbm(u, v, 10, 3, 107) * 0.6);
        const tyre = smoothstep(0.75, 0.92, aniso(u, v, 3, 48, 109)) * smoothstep(0.5, 0.75, fbm(u, v, 3, 2, 113)) * 0.5;
        const g = 0.47 + (mot - 0.5) * 0.04 + scuff * 0.03 - tyre * 0.05;
        o[0] = g * 0.97;
        o[1] = g * 1.0;
        o[2] = g * 1.04;
        o[3] = 0.36 + scuff * 0.2 + tyre * 0.1 + (mot - 0.5) * 0.1;
        o[4] = valueNoise(u, v, 96, 127) * 0.12;
      },
      { size: 512, tile, normalStrength: 1.2, anisotropy: 16 },
    ),
  );
}

/** Light lab vinyl sheet with chip speckle and seams every tile. */
export function vinylMaps(tile = 2): SurfaceMaps {
  return cached(`vinyl:${tile}`, () =>
    build(
      (u, v, px, py, o) => {
        const s = hashPx(px, py, 211);
        const mot = fbm(u, v, 4, 3, 213);
        let r = 0.72 + (mot - 0.5) * 0.04;
        let g = 0.71 + (mot - 0.5) * 0.04;
        let b = 0.68 + (mot - 0.5) * 0.04;
        if (s > 0.96) {
          r -= 0.18;
          g -= 0.18;
          b -= 0.16;
        } else if (s < 0.03) {
          r += 0.06;
          g += 0.05;
          b += 0.02;
        }
        const seam = u < 1 / 256 ? 1 : 0;
        o[0] = r - seam * 0.15;
        o[1] = g - seam * 0.15;
        o[2] = b - seam * 0.15;
        o[3] = 0.5 + (mot - 0.5) * 0.15;
        o[4] = -seam;
      },
      { size: 256, tile, normalStrength: 1.0, anisotropy: 16 },
    ),
  );
}

export function asphaltMaps(tile = 8): SurfaceMaps {
  return cached(`asphalt:${tile}`, () =>
    build(
      (u, v, px, py, o) => {
        const agg = hashPx(px, py, 301);
        const mot = fbm(u, v, 4, 5, 303);
        const patch = smoothstep(0.58, 0.7, fbm(u, v, 3, 3, 307));
        const wheel = smoothstep(0.55, 0.9, aniso(u, v, 2, 3, 311)) * 0.5;
        const crack = 1 - smoothstep(0.0, 0.012, Math.abs(fbm(u, v, 6, 3, 313) - 0.5));
        let g = 0.2 + (mot - 0.5) * 0.07 - patch * 0.035 - wheel * 0.03;
        if (agg > 0.9) g += 0.1 * (agg - 0.9) * 10;
        g -= crack * 0.06;
        o[0] = g * 1.0;
        o[1] = g * 1.0;
        o[2] = g * 1.04;
        o[3] = 0.9 - patch * 0.12 + wheel * 0.05 - crack * 0.05;
        o[4] = agg * 0.5 + mot * 0.4 - crack * 1.2;
      },
      { size: 256, tile, normalStrength: 2.0, anisotropy: 16 }, // placeholder until the Poly Haven map loads (materials/pbr.ts)
    ),
  );
}

/** Muted, desaturated site ground (mown grass / dry soil mottling) — deliberately low chroma. */
export function groundMaps(tile = 20): SurfaceMaps {
  return cached(`ground:${tile}`, () =>
    build(
      (u, v, px, py, o) => {
        const a = fbm(u, v, 5, 5, 401);
        const b = fbm(u, v, 24, 3, 403);
        const c = fbm(u, v, 2, 2, 409);
        const s = hashPx(px, py, 405);
        const soil = smoothstep(0.48, 0.7, a);
        const blade = (s - 0.5) * 0.05;
        const lum = 0.5 + (b - 0.5) * 0.18 + (c - 0.5) * 0.12 + blade;
        // grass: grey-olive, soil: warm grey-brown
        const r = (0.27 * (1 - soil) + 0.34 * soil) * lum * 1.9;
        const g = (0.3 * (1 - soil) + 0.31 * soil) * lum * 1.9;
        const bl = (0.2 * (1 - soil) + 0.25 * soil) * lum * 1.9;
        o[0] = r;
        o[1] = g;
        o[2] = bl;
        o[3] = 0.96;
        o[4] = b * 0.8 + (s > 0.8 ? 0.2 : 0);
      },
      { size: 256, tile, normalStrength: 2.0, anisotropy: 16 }, // placeholder until the Poly Haven map loads (materials/pbr.ts)
    ),
  );
}

/** Standing-seam metal roof sheet: raised seams every 0.5 m along U (run down the slope), faint pan oil-canning. */
export function standingSeamMaps(tile = 1): SurfaceMaps {
  return cached(`seam:${tile}`, () =>
    build(
      (u, v, _px, _py, o) => {
        const p = (u * 2) % 1;
        const seam = p < 0.035 || p > 0.965 ? 1 : p < 0.06 || p > 0.94 ? 0.45 : 0;
        const pan = fbm(u, v, 3, 3, 1001);
        const streak = aniso(u, v, 16, 3, 1003);
        const g = 0.9 - (streak - 0.5) * 0.08 - (pan - 0.5) * 0.06 - seam * 0.05;
        o[0] = g;
        o[1] = g;
        o[2] = g * 1.02;
        o[3] = 0.5 + (pan - 0.5) * 0.3 + (streak - 0.5) * 0.15;
        o[4] = seam * 1.6 + (pan - 0.5) * 0.15;
      },
      { size: 512, tile, normalStrength: 2.2, anisotropy: 16 },
    ),
  );
}

// ─────────────────────────── metals & paint ───────────────────────────

/** Subtle orange-peel normal + roughness variation for powder-coated / painted steel. */
export function orangePeelMaps(tile = 0.35): SurfaceMaps {
  return cached(`peel:${tile}`, () =>
    build(
      (u, v, _px, _py, o) => {
        const n = valueNoise(u, v, 48, 501) * 0.6 + valueNoise(u, v, 96, 503) * 0.4;
        const smudge = fbm(u, v, 3, 3, 507);
        o[3] = 0.86 + (smudge - 0.5) * 0.25;
        o[4] = n;
        o[0] = o[1] = o[2] = 0.96 + (smudge - 0.5) * 0.06;
      },
      { size: 256, tile, normalStrength: 0.9 },
    ),
  );
}

/** Brushed stainless / ground steel: fine streaks along U. */
export function brushedMaps(tile = 0.6): SurfaceMaps {
  return cached(`brushed:${tile}`, () =>
    build(
      (u, v, _px, _py, o) => {
        const streak = aniso(u, v, 3, 192, 601) * 0.6 + aniso(u, v, 6, 384, 603) * 0.4;
        const mot = fbm(u, v, 3, 3, 607);
        const g = 0.9 + (streak - 0.5) * 0.12 + (mot - 0.5) * 0.06;
        o[0] = g;
        o[1] = g;
        o[2] = g * 1.01;
        o[3] = 0.85 + (streak - 0.5) * 0.35 + (mot - 0.5) * 0.15;
        o[4] = streak * 0.6;
      },
      { size: 256, tile, normalStrength: 0.8 },
    ),
  );
}

/** Hot-dip galvanised steel with crystalline spangle. */
export function galvanisedMaps(tile = 0.8): SurfaceMaps {
  return cached(`galv:${tile}`, () =>
    build(
      (u, v, _px, _py, o) => {
        const c = cellular(u, v, 18, 701);
        const dull = fbm(u, v, 3, 3, 703);
        const g = 0.84 + (c.id - 0.5) * 0.16 + (dull - 0.5) * 0.1;
        o[0] = g;
        o[1] = g;
        o[2] = g * 1.02;
        o[3] = 0.75 + (c.id - 0.5) * 0.5 + (dull - 0.5) * 0.2;
        o[4] = c.id * 0.4;
      },
      { size: 256, tile, normalStrength: 0.6 },
    ),
  );
}

/** Trapezoidal profiled cladding sheet (ribs vary along U) with vertical weathering streaks. */
export function corrugatedMaps(tile = 1): SurfaceMaps {
  return cached(`corr:${tile}`, () => {
    const ribs = 5;
    return build(
      (u, v, _px, _py, o) => {
        const p = (u * ribs) % 1;
        // trapezoid: crown 0.25, flanks 0.15, pan 0.45
        let h: number;
        if (p < 0.25) h = 1;
        else if (p < 0.4) h = 1 - (p - 0.25) / 0.15;
        else if (p < 0.85) h = 0;
        else h = (p - 0.85) / 0.15;
        const streak = aniso(u, v, 24, 2, 801);
        const dirt = fbm(u, v, 2, 3, 803);
        const g = 0.97 - smoothstep(0.55, 0.9, streak) * 0.07 - (dirt - 0.5) * 0.04;
        o[0] = g;
        o[1] = g;
        o[2] = g;
        o[3] = 0.9 + (streak - 0.5) * 0.2;
        o[4] = h * 3.2 + valueNoise(u, v, 64, 805) * 0.05;
      },
      { size: 256, tile, normalStrength: 1.4 },
    );
  });
}

/** Horizontal slat profile for roller shutters (ribs vary along V). */
export function slatMaps(tile = 0.5): SurfaceMaps {
  return cached(`slat:${tile}`, () =>
    build(
      (u, v, _px, _py, o) => {
        const p = (v * 6) % 1;
        const h = Math.sin(p * Math.PI) ** 0.6 - (p < 0.06 ? 0.6 : 0);
        const n = fbm(u, v, 4, 3, 901);
        o[0] = o[1] = o[2] = 0.95 + (n - 0.5) * 0.06 - (p < 0.06 ? 0.25 : 0);
        o[3] = 0.85 + (n - 0.5) * 0.2;
        o[4] = h;
      },
      { size: 256, tile, normalStrength: 2.4 },
    ),
  );
}

/** Diamond tread / checker plate (dock levellers, platforms, drains). */
export function treadPlateMaps(tile = 0.3): SurfaceMaps {
  return cached(`tread:${tile}`, () =>
    build(
      (u, v, _px, _py, o) => {
        const cells = 6;
        const cu = (u * cells) % 1;
        const cv = (v * cells) % 1;
        const odd = Math.floor(v * cells) % 2;
        const a = odd ? Math.abs(cu - cv) : Math.abs(cu + cv - 1);
        const bump = smoothstep(0.12, 0.0, a) * smoothstep(0.08, 0.2, Math.min(cu, cv, 1 - cu, 1 - cv));
        const n = fbm(u, v, 4, 3, 1001);
        o[0] = o[1] = o[2] = 0.88 + (n - 0.5) * 0.1;
        o[3] = 0.8 - bump * 0.25 + (n - 0.5) * 0.2;
        o[4] = bump;
      },
      { size: 256, tile, normalStrength: 3.0 },
    ),
  );
}

/** Painted concrete blockwork, 390 × 190 mm units, stretcher bond. Tile = 0.8 m square. */
export function blockworkMaps(): SurfaceMaps {
  return cached('block', () =>
    build(
      (u, v, _px, _py, o) => {
        const course = Math.floor(v * 4);
        const off = course % 2 ? 0.25 : 0;
        const bu = (u + off) * 2;
        const bx = bu % 1;
        const by = (v * 4) % 1;
        const id = Math.floor(bu) + course * 7;
        const jx = 0.012 / 0.4;
        const jy = 0.012 / 0.2;
        const joint = bx < jx || by < jy ? 1 : 0;
        const face = fbm(u, v, 16, 4, 1101);
        const tint = (((id * 9301 + 49297) % 233280) / 233280 - 0.5) * 0.03;
        const g = 0.78 + tint + (face - 0.5) * 0.06 - joint * 0.1;
        o[0] = g;
        o[1] = g * 0.995;
        o[2] = g * 0.98;
        o[3] = 0.82 + (face - 0.5) * 0.2;
        o[4] = face * 0.5 - joint * 1.2;
      },
      { size: 512, tile: 0.8, normalStrength: 2.0 },
    ),
  );
}

// ─────────────────────────── other surfaces ───────────────────────────

export function rubberMaps(tile = 0.5): SurfaceMaps {
  return cached(`rubber:${tile}`, () =>
    build(
      (u, v, px, py, o) => {
        const weave = (Math.sin(u * Math.PI * 2 * 64) * Math.sin(v * Math.PI * 2 * 64)) * 0.5 + 0.5;
        const streak = aniso(u, v, 2, 64, 1201);
        const s = hashPx(px, py, 1203);
        const g = 0.09 + (streak - 0.5) * 0.03 + (s > 0.97 ? 0.04 : 0);
        o[0] = g;
        o[1] = g;
        o[2] = g;
        o[3] = 0.82 + (streak - 0.5) * 0.2;
        o[4] = weave * 0.3 + streak * 0.3;
      },
      { size: 256, tile, normalStrength: 1.2 },
    ),
  );
}

/** Welded wire mesh (50 mm aperture) — alpha + subtle normal. */
export function wireMeshMaps(tile = 0.1): SurfaceMaps {
  return cached(`mesh:${tile}`, () =>
    build(
      (u, v, _px, _py, o) => {
        const cu = (u * 2) % 1;
        const cv = (v * 2) % 1;
        const w = 0.05;
        const wire = cu < w || cv < w ? 1 : 0;
        o[0] = o[1] = o[2] = 1;
        o[3] = 0.6;
        o[4] = wire;
        o[5] = wire;
      },
      { size: 128, tile, normalStrength: 1.0, wantAlpha: true, wantMap: false, wantRough: false, anisotropy: 4 },
    ),
  );
}

/** Yellow / black 45° hazard stripes. */
export function hazardMaps(tile = 0.4): SurfaceMaps {
  return cached(`hazard:${tile}`, () =>
    build(
      (u, v, _px, _py, o) => {
        const s = ((u + v) * 4) % 1;
        const y = s < 0.5;
        const n = fbm(u, v, 8, 3, 1301);
        if (y) {
          o[0] = 0.92;
          o[1] = 0.7;
          o[2] = 0.06;
        } else {
          o[0] = o[1] = o[2] = 0.05;
        }
        o[0] *= 0.94 + n * 0.08;
        o[1] *= 0.94 + n * 0.08;
        o[2] *= 0.94 + n * 0.08;
        o[3] = 0.55 + (n - 0.5) * 0.2;
        o[4] = n * 0.2;
      },
      { size: 128, tile, normalStrength: 0.5 },
    ),
  );
}

/** Floor hatching decal (diagonal stripes on transparent). */
export function hatchMaps(tile = 0.8): SurfaceMaps {
  return cached(`hatch:${tile}`, () =>
    build(
      (u, v, _px, _py, o) => {
        const s = ((u + v) * 4) % 1;
        o[0] = o[1] = o[2] = 1;
        o[5] = s < 0.45 ? 1 : 0;
        o[3] = 0.6;
      },
      { size: 128, tile, normalStrength: 0, wantAlpha: true, wantMap: false, wantRough: false, wantNormal: false },
    ),
  );
}

export function woodMaps(tile = 1.2): SurfaceMaps {
  return cached(`wood:${tile}`, () =>
    build(
      (u, v, _px, _py, o) => {
        const grain = aniso(u, v, 2, 96, 1401) * 0.6 + aniso(u, v, 4, 220, 1403) * 0.4;
        const knot = smoothstep(0.8, 0.95, fbm(u, v, 5, 2, 1405));
        const tone = fbm(u, v, 2, 3, 1407);
        const k = 0.9 + (grain - 0.5) * 0.25 - knot * 0.25 + (tone - 0.5) * 0.15;
        o[0] = 0.66 * k;
        o[1] = 0.53 * k;
        o[2] = 0.37 * k;
        o[3] = 0.88;
        o[4] = grain * 0.6;
      },
      { size: 256, tile, normalStrength: 1.2 },
    ),
  );
}

export function cardboardMaps(tile = 0.6): SurfaceMaps {
  return cached(`card:${tile}`, () =>
    build(
      (u, v, px, py, o) => {
        const f = fbm(u, v, 8, 4, 1501);
        const s = hashPx(px, py, 1503);
        const k = 0.92 + (f - 0.5) * 0.12 + (s > 0.98 ? -0.06 : 0);
        o[0] = 0.6 * k;
        o[1] = 0.46 * k;
        o[2] = 0.31 * k;
        o[3] = 0.92;
        o[4] = f * 0.3;
      },
      { size: 256, tile, normalStrength: 0.8 },
    ),
  );
}

/** Black honed granite with speckle (CMM table, surface plates). */
export function graniteMaps(tile = 0.8): SurfaceMaps {
  return cached(`granite:${tile}`, () =>
    build(
      (u, v, px, py, o) => {
        const c = cellular(u, v, 40, 1601);
        const s = hashPx(px, py, 1603);
        let g = 0.07 + c.id * 0.05;
        if (s > 0.94) g += 0.25 * s;
        o[0] = g;
        o[1] = g;
        o[2] = g * 1.05;
        o[3] = 0.28 + c.id * 0.12;
        o[4] = c.id * 0.1;
      },
      { size: 256, tile, normalStrength: 0.3 },
    ),
  );
}

/** Seeded random helper exported for props that scatter instances deterministically. */
export function seededRandom(seed: number): () => number {
  return mulberry32(seed);
}
