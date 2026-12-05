/**
 * Real CC0 PBR maps (Poly Haven 1k, served from /assets/textures/<name>/). Loaded asynchronously and swapped
 * onto the shared material library; the procedural textures stay as the fallback if loading fails.
 * Low quality: diffuse only (no normal / roughness maps).
 */
import * as THREE from 'three';
import type { RenderQuality } from '@/types/spatial';
import type { MaterialLibrary } from './library';

const BASE = '/assets/textures';
const cache = new Map<string, Promise<THREE.Texture | null>>();

export interface PbrSpec {
  name: string;
  /** metres per texture tile (UVs are in metres) */
  tile: number;
  /** canvas filter applied to the diffuse map (brightness / desaturation); skipped if unsupported */
  filter?: string;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`failed to load ${url}`));
    img.src = url;
  });
}

export function loadPbrMap(spec: PbrSpec, kind: 'diff' | 'nor_gl' | 'rough'): Promise<THREE.Texture | null> {
  const key = `${spec.name}:${kind}:${spec.tile}:${spec.filter ?? ''}`;
  let p = cache.get(key);
  if (!p) {
    const url = `${BASE}/${spec.name}/${spec.name}_${kind}_1k.jpg`;
    p = loadImage(url)
      .then((img) => {
        let tex: THREE.Texture;
        if (kind === 'diff' && spec.filter) {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext('2d');
          if (ctx) {
            ctx.filter = spec.filter;
            ctx.drawImage(img, 0, 0);
          }
          tex = new THREE.CanvasTexture(c);
        } else {
          tex = new THREE.Texture(img);
        }
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = kind === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.repeat.set(1 / spec.tile, 1 / spec.tile);
        tex.anisotropy = 8;
        tex.needsUpdate = true;
        return tex;
      })
      .catch(() => null);
    cache.set(key, p);
  }
  return p;
}

/** Apply a PBR set to a material; any map that fails to load leaves the procedural one in place. */
export async function applyPbr(m: THREE.MeshStandardMaterial, spec: PbrSpec, quality: RenderQuality, normalScale = 1, color?: THREE.ColorRepresentation): Promise<void> {
  const full = quality !== 'low';
  const [d, n, r] = await Promise.all([
    loadPbrMap(spec, 'diff'),
    full ? loadPbrMap(spec, 'nor_gl') : Promise.resolve(null),
    full ? loadPbrMap(spec, 'rough') : Promise.resolve(null),
  ]);
  if (!d) return; // failed: keep procedural set entirely (consistent repeat/scale)
  m.map = d;
  if (n) {
    m.normalMap = n;
    m.normalScale.set(normalScale, normalScale);
  }
  if (r) m.roughnessMap = r;
  if (color !== undefined) m.color.set(color);
  m.needsUpdate = true;
}

export function applyPbrToLibrary(lib: MaterialLibrary, quality: RenderQuality): void {
  const concrete: PbrSpec = { name: 'concrete_floor_worn_001', tile: 4 };
  const wall: PbrSpec = { name: 'concrete_wall_008', tile: 3 };
  void applyPbr(lib.concrete, concrete, quality, 0.8);
  void applyPbr(lib.paving, { name: 'concrete_floor_worn_001', tile: 3 }, quality, 0.8, 0xd8d4cc);
  void applyPbr(lib.plinth, wall, quality, 0.8, 0xe0ddd6);
  void applyPbr(lib.kerb, wall, quality, 0.8, 0xd0cdc6);
  void applyPbr(lib.asphalt, { name: 'asphalt_02', tile: 4 }, quality, 1);
  void applyPbr(lib.ground, { name: 'sparse_grass', tile: 5 }, quality, 1);
  void applyPbr(lib.cladding, { name: 'corrugated_iron_02', tile: 1.2, filter: 'brightness(2.1) saturate(0.35)' }, quality, 1, 0xc6ced4);
  void applyPbr(lib.claddingDark, { name: 'corrugated_iron_02', tile: 1.2, filter: 'brightness(1.5) saturate(0.3)' }, quality, 1, 0x5a6268);
  void applyPbr(lib.treadPlate, { name: 'metal_plate', tile: 0.8, filter: 'brightness(1.9) saturate(0.15)' }, quality, 1, 0xc8ccd0);
}
