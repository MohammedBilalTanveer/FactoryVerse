/**
 * Outdoor surroundings: undulating grass terrain (flat inside the fence), mud patches, gravel paths and
 * instanced vegetation / rocks / grass tufts from the Blender-generated GLBs in /assets/models/env.
 * Everything is optional: if a GLB fails to load that category is simply skipped.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { FactoryLayout } from '@/types/contracts';
import type { RenderQuality } from '@/types/spatial';
import { siteBounds } from '../architecture/building';
import { groundMaps } from '../materials/textures';
import { applyPbr, loadPbrMap } from '../materials/pbr';
import { GROUND_Y, MAX_COUNTS, TERRAIN_HALF, makePaths, meadowAt, mudAt, scatter, terrainRise, type Instance, type Path, type SiteInfo } from './terrain';
import { fbm } from '../materials/noise';

const GRID: Record<RenderQuality, number> = { high: 90, medium: 66, low: 44 };
const FRACTION: Record<RenderQuality, number> = { high: 1, medium: 0.5, low: 0.16 };
const TUFT_FRACTION: Record<RenderQuality, number> = { high: 1, medium: 0.45, low: 0.12 };

// ───────────────────────────── terrain ─────────────────────────────

function buildTerrain(s: SiteInfo, paths: Path[], n: number): THREE.BufferGeometry {
  const cx = (s.fence[0] + s.fence[2]) / 2;
  const cz = (s.fence[1] + s.fence[3]) / 2;
  const axis: number[] = [];
  for (let i = -n; i <= n; i++) axis.push(Math.sign(i) * TERRAIN_HALF * Math.pow(Math.abs(i) / n, 1.35));
  const w = axis.length;
  const pos = new Float32Array(w * w * 3);
  const uv = new Float32Array(w * w * 2);
  const col = new Float32Array(w * w * 3);
  const mud = new Float32Array(w * w);
  for (let j = 0; j < w; j++) {
    for (let i = 0; i < w; i++) {
      const x = cx + axis[i];
      const z = cz + axis[j];
      const k = j * w + i;
      pos[k * 3] = x;
      pos[k * 3 + 1] = GROUND_Y + terrainRise(x, z, s, paths);
      pos[k * 3 + 2] = z;
      uv[k * 2] = x;
      uv[k * 2 + 1] = z;
      // grass tint (diffuse map is greyscale): mown bright green near the site, longer / darker meadow further out
      const m = fbm(x / 1000 + 0.5, z / 1000 + 0.5, 14, 3, 931);
      const dry = fbm(x / 1000 + 0.5, z / 1000 + 0.5, 30, 2, 937);
      const mw = meadowAt(x, z, s);
      const mown: [number, number, number] = [0.3, 0.7, 0.14];
      const meadow: [number, number, number] = [0.2 + (dry - 0.5) * 0.25, 0.47 + (m - 0.5) * 0.2, 0.11];
      const mu = mudAt(x, z, s, paths);
      const lum = 0.9 + (m - 0.5) * 0.3;
      for (let c = 0; c < 3; c++) col[k * 3 + c] = (mown[c] * (1 - mw) + meadow[c] * mw) * lum * (1 - mu) + 0.9 * mu;
      mud[k] = mudAt(x, z, s, paths);
    }
  }
  const idx = new Uint32Array((w - 1) * (w - 1) * 6);
  let p = 0;
  for (let j = 0; j < w - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      const a = j * w + i;
      idx[p++] = a;
      idx[p++] = a + w;
      idx[p++] = a + 1;
      idx[p++] = a + 1;
      idx[p++] = a + w;
      idx[p++] = a + w + 1;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aMud', new THREE.BufferAttribute(mud, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

function useTerrainMaterial(quality: RenderQuality): THREE.MeshStandardMaterial {
  const mat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, vertexColors: true });
    const fallback = groundMaps(6); // procedural fallback until / unless the real maps load
    m.map = fallback.map ?? null;
    m.normalMap = fallback.normalMap ?? null;
    m.normalScale.set(0.8, 0.8);
    m.roughnessMap = fallback.roughnessMap ?? null;
    const mudUniform = { value: new THREE.DataTexture(new Uint8Array([84, 62, 44, 255]), 1, 1) as THREE.Texture };
    mudUniform.value.needsUpdate = true;
    m.userData.mudUniform = mudUniform;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.mudMap = mudUniform;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aMud;\nvarying float vMud;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMud = aMud;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D mudMap;\nvarying float vMud;')
        .replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
            vec4 g1 = texture2D( map, vMapUv );
            vec4 g2 = texture2D( map, vMapUv * 0.173 + vec2( 0.37, 0.11 ) );
            vec4 mm = texture2D( mudMap, vMapUv * 1.6 );
            diffuseColor *= mix( mix( g1, g2, 0.45 ), mm * 1.25, vMud );
          #endif`,
        );
    };
    m.customProgramCacheKey = () => 'fv-terrain-mud';
    return m;
  }, []);
  useEffect(() => {
    let alive = true;
    void applyPbr(mat, { name: 'sparse_grass', tile: 6, filter: 'saturate(0) brightness(1.8) contrast(1.1)' }, quality, 0.9);
    void loadPbrMap({ name: 'brown_mud_leaves_01', tile: 1, filter: 'brightness(1.1)' }, 'diff').then((t) => {
      if (!alive || !t) return;
      mat.userData.mudUniform.value = t;
    });
    return () => {
      alive = false;
    };
  }, [mat, quality]);
  useEffect(() => () => mat.dispose(), [mat]);
  return mat;
}

function Terrain({ site, paths, quality }: { site: SiteInfo; paths: Path[]; quality: RenderQuality }) {
  const geo = useMemo(() => buildTerrain(site, paths, GRID[quality]), [site, paths, quality]);
  useEffect(() => () => geo.dispose(), [geo]);
  const mat = useTerrainMaterial(quality);
  return <mesh geometry={geo} material={mat} receiveShadow={quality !== 'low'} frustumCulled={false} />;
}

// ───────────────────────────── paths ─────────────────────────────

function Paths({ site, paths, quality }: { site: SiteInfo; paths: Path[]; quality: RenderQuality }) {
  const geo = useMemo(() => {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const hw = 1.9;
    let base = 0;
    for (const path of paths) {
      let run = 0;
      for (let i = 0; i < path.length; i++) {
        const a = path[Math.max(0, i - 1)];
        const b = path[Math.min(path.length - 1, i + 1)];
        let dx = b[0] - a[0];
        let dz = b[1] - a[1];
        const l = Math.hypot(dx, dz) || 1;
        dx /= l;
        dz /= l;
        if (i > 0) run += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
        for (const side of [-1, 1]) {
          const x = path[i][0] - dz * hw * side;
          const z = path[i][1] + dx * hw * side;
          pos.push(x, GROUND_Y + terrainRise(x, z, site, paths) + 0.03, z);
          uv.push(x, z);
        }
        void run;
        if (i > 0) {
          const o = base + (i - 1) * 2;
          idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
        }
      }
      base += path.length * 2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }, [site, paths]);
  const mat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: 0xb8ab98, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });
    return m;
  }, []);
  useEffect(() => {
    void applyPbr(mat, { name: 'gravel_concrete', tile: 3, filter: 'brightness(1.15)' }, quality, 0.8);
  }, [mat, quality]);
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat],
  );
  return <mesh geometry={geo} material={mat} receiveShadow={false} />;
}

// ───────────────────────────── vegetation ─────────────────────────────

interface Part {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}
const gltfCache = new Map<string, Promise<Part[] | null>>();

/** Load a GLB and flatten it into world-space geometry parts (null on failure, so callers skip the category). */
function loadParts(name: string): Promise<Part[] | null> {
  let p = gltfCache.get(name);
  if (!p) {
    p = new GLTFLoader()
      .loadAsync(`/assets/models/env/${name}.glb`)
      .then((gltf) => {
        gltf.scene.updateMatrixWorld(true);
        const parts: Part[] = [];
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
          // Older exports carried a stale default colour layer as COLOR_0 and the painted one as COLOR_1.
          if (geometry.getAttribute('color_1')) {
            geometry.setAttribute('color', geometry.getAttribute('color_1'));
            geometry.deleteAttribute('color_1');
          }
          geometry.computeBoundingSphere();
          const material = mesh.material as THREE.Material;
          parts.push({ geometry, material });
        });
        return parts.length ? parts : null;
      })
      .catch(() => null);
    gltfCache.set(name, p);
  }
  return p;
}

function useParts(names: string[]): (Part[] | null)[] {
  const key = names.join('|');
  const [parts, setParts] = useState<(Part[] | null)[]>(() => names.map(() => null));
  useEffect(() => {
    let alive = true;
    void Promise.all(names.map(loadParts)).then((r) => alive && setParts(r));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return parts;
}

function InstancedPart({ part, items, castShadow, frustum = true }: { part: Part; items: Instance[]; castShadow: boolean; frustum?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    items.forEach((it, i) => {
      o.position.set(it.x, it.y, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.s);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      c.setScalar(it.tint);
      m.setColorAt(i, c);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  }, [items]);
  if (!items.length) return null;
  return <instancedMesh key={items.length} ref={ref} args={[part.geometry, part.material, items.length]} castShadow={castShadow} frustumCulled={frustum} />;
}

const FLOWER_COLOURS = [0xf2d23a, 0xf4f1e6, 0x9a78d6, 0xe98fb4].map((c) => new THREE.Color(c));

/** Tiny instanced wildflower heads (one draw call). */
function Flowers({ items }: { items: Instance[] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.IcosahedronGeometry(0.07, 0), []);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), []);
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat],
  );
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    items.forEach((it, i) => {
      o.position.set(it.x, it.y + 0.3 + it.s * 0.1, it.z);
      o.scale.setScalar(it.s);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, FLOWER_COLOURS[it.variant % 4]);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  }, [items]);
  if (!items.length) return null;
  return <instancedMesh key={items.length} ref={ref} args={[geo, mat, items.length]} />;
}

function Vegetation({ site, paths, quality }: { site: SiteInfo; paths: Path[]; quality: RenderQuality }) {
  const all = useMemo(() => scatter(site, paths), [site, paths]);
  const names = ['tree_broadleaf_a', 'tree_broadleaf_b', 'tree_conifer', 'shrub_a', 'shrub_b', 'rock_a', 'rock_b', 'grass_tuft'];
  const parts = useParts(names);
  const f = FRACTION[quality];
  const cast = quality === 'high';
  const sets = useMemo(() => {
    const fx = all.treesFixed;
    const trees = all.trees.slice(0, fx + Math.round((all.trees.length - fx) * f));
    const shrubs = all.shrubs.slice(0, Math.round(all.shrubs.length * f));
    const rocks = all.rocks.slice(0, Math.round(MAX_COUNTS.rocks * f));
    const tufts = all.tufts.slice(0, Math.round(all.tufts.length * TUFT_FRACTION[quality]));
    const by = (list: Instance[], v: number) => list.filter((i) => i.variant === v);
    return [by(trees, 0), by(trees, 1), by(trees, 2), by(shrubs, 0), by(shrubs, 1), by(rocks, 0), by(rocks, 1), tufts];
  }, [all, f, quality]);
  const flowers = useMemo(() => all.flowers.slice(0, Math.round(all.flowers.length * TUFT_FRACTION[quality])), [all, quality]);
  return (
    <>
      <Flowers items={flowers} />
      {parts.map((ps, i) =>
        ps ? ps.map((part, j) => <InstancedPart key={`${names[i]}:${j}`} part={part} items={sets[i]} castShadow={cast && i < 7 && i !== 3 && i !== 4} />) : null,
      )}
    </>
  );
}

export function Surroundings({ layout, quality }: { layout: FactoryLayout; quality: RenderQuality }) {
  const key = JSON.stringify(layout.buildings.map((b) => b.footprint));
  const site = useMemo<SiteInfo>(() => siteBounds(layout), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const paths = useMemo(() => makePaths(site), [site]);
  return (
    <group name="surroundings">
      <Terrain site={site} paths={paths} quality={quality} />
      <Paths site={site} paths={paths} quality={quality} />
      <Vegetation site={site} paths={paths} quality={quality} />
    </group>
  );
}
