/**
 * Static-geometry merging: a procedural model is authored as many small parts (bevelled panels,
 * bolts, hoses…) and then merged per material into a handful of draw calls. Groups flagged
 * `userData.mergeRoot` (animated sub-assemblies) are merged separately so they can still move.
 * Merged geometry receives box-projected UVs in metres so texel density is uniform everywhere.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Box-project UVs (1 UV unit = 1 m) on a NON-indexed geometry, per triangle. */
export function boxUV(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const count = pos.count;
  const uv = new Float32Array(count * 2);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  for (let i = 0; i + 2 < count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    const az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c;
      let u: number;
      let v: number;
      if (ax >= ay && ax >= az) {
        u = p.z;
        v = p.y;
      } else if (ay >= az) {
        u = p.x;
        v = p.z;
      } else {
        u = p.x;
        v = p.y;
      }
      uv[(i + k) * 2] = u;
      uv[(i + k) * 2 + 1] = v;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function prepare(src: THREE.BufferGeometry, matrix: THREE.Matrix4, keepUV: boolean): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  g.applyMatrix4(matrix);
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!keepUV || !g.getAttribute('uv')) boxUV(g);
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
  }
  g.morphAttributes = {};
  g.clearGroups();
  return g;
}

function nearestMergeRoot(o: THREE.Object3D, top: THREE.Object3D): THREE.Object3D {
  let p = o.parent;
  while (p && p !== top) {
    if (p.userData.mergeRoot) return p;
    p = p.parent;
  }
  return top;
}

export interface MergeStats {
  before: number;
  after: number;
}

/** Merge all static meshes under `root` per material (in place). Returns draw-call counts. */
export function mergeStatic(root: THREE.Object3D): MergeStats {
  root.updateMatrixWorld(true);
  const roots: THREE.Object3D[] = [root];
  root.traverse((o) => {
    if (o !== root && o.userData.mergeRoot) roots.push(o);
  });
  const buckets = new Map<THREE.Object3D, Map<string, { mat: THREE.Material; cast: boolean; geos: THREE.BufferGeometry[] }>>();
  const victims: THREE.Mesh[] = [];
  let before = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh || mesh.userData.noMerge) return;
    if (Array.isArray(mesh.material)) return;
    before++;
    const r = nearestMergeRoot(mesh, root);
    const inv = new THREE.Matrix4().copy(r.matrixWorld).invert();
    const rel = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
    const geo = prepare(mesh.geometry, rel, !!mesh.userData.keepUV);
    let map = buckets.get(r);
    if (!map) {
      map = new Map();
      buckets.set(r, map);
    }
    const key = `${mesh.material.uuid}:${mesh.castShadow ? 1 : 0}`;
    let b = map.get(key);
    if (!b) {
      b = { mat: mesh.material, cast: mesh.castShadow, geos: [] };
      map.set(key, b);
    }
    b.geos.push(geo);
    victims.push(mesh);
  });
  for (const m of victims) {
    m.parent?.remove(m);
    m.geometry.dispose();
  }
  let after = 0;
  for (const [r, map] of buckets) {
    for (const b of map.values()) {
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      for (const g of b.geos) if (g !== merged) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const mesh = new THREE.Mesh(merged, b.mat);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = true;
      mesh.name = `merged:${b.mat.name || 'mat'}`;
      r.add(mesh);
      after++;
    }
  }
  return { before, after };
}

/** Dispose every geometry and every NON-shared material under root. */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      if (!m.userData?.shared) m.dispose();
    }
  });
}
