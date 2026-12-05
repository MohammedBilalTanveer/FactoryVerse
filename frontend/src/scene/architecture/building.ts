/**
 * Procedural architecture generated from FactoryLayout (buildings, zones, walls) — no hard-coded
 * coordinates. Produces merged static geometry plus "cutaway" groups (roofs, upper wall bands)
 * that the scene hides when the camera is above the eaves (dollhouse view).
 */
import * as THREE from 'three';
import type { Asset, Building, FactoryLayout, Rect, WallOpening, WallSegment, Zone } from '@/types/contracts';
import type { MaterialLibrary } from '../materials/library';
import { exitSignTexture, plateTexture, zoneSignTexture } from '../materials/canvasText';
import { Kit, type V3 } from '../models/kit';
import { mergeStatic } from '../models/merge';
import { mulberry32 } from '../materials/noise';
import { assetFootprintRect, pointInRect, rectCenter } from '../utils/coords';

export interface CutawayGroup {
  group: THREE.Group;
  /** outward wall normal in plan (null = roof / interior: hide whenever camera above eaves) */
  normal: [number, number] | null;
  center: [number, number];
  eave: number;
  /** building the group belongs to (roof, upper wall band); undefined when unknown */
  buildingId?: string;
}

export interface BuildingBuild {
  root: THREE.Group;
  cutaways: CutawayGroup[];
  /** fixture positions for high-bay lights */
  fixtures: { position: V3; scale: number }[];
}

const SPLIT = 4.0; // lower wall band always visible

const OPENING_HEIGHT: Record<WallOpening['kind'], number> = {
  OPEN_BAY: 99,
  PERSONNEL_DOOR: 2.3,
  ROLLER_DOOR: 5.0,
  MAIN_ENTRANCE: 4.0,
  LOADING_DOCK: 3.8,
  DOOR: 2.3,
  WINDOW: 2.1, // v1 renders windows as full-height cuts up to the head height (3-D session refines with a sill)
};

function floorMaterial(m: MaterialLibrary, finish: string): THREE.Material {
  switch (finish) {
    case 'EPOXY_GREY':
      return m.epoxy;
    case 'LAB_VINYL':
      return m.vinyl;
    default:
      return m.concrete;
  }
}

/** Box between two points (struts, braces, chords). */
function strut(k: Kit, a: V3, b: V3, w: number, d: number, mat: THREE.Material, shadow = true): void {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  if (len < 1e-4) return;
  const mid = va.clone().add(vb).multiplyScalar(0.5);
  const mesh = k.box(w, len, d, mat, [mid.x, mid.y, mid.z], { shadow });
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.sub(va).normalize());
}

interface Frame {
  ux: number;
  uz: number;
  yaw: number;
  /** sign so that local +Z points outward */
  out: number;
  len: number;
  at: (d: number, off: number) => [number, number];
}

function wallFrame(seg: WallSegment, center: [number, number] | null): Frame {
  const [x0, z0] = seg.from;
  const [x1, z1] = seg.to;
  const len = Math.hypot(x1 - x0, z1 - z0);
  const ux = (x1 - x0) / len;
  const uz = (z1 - z0) / len;
  const yaw = Math.atan2(-uz, ux);
  // local +Z in world = (-uz, ux)
  let out = 1;
  if (center) {
    const mx = (x0 + x1) / 2 - center[0];
    const mz = (z0 + z1) / 2 - center[1];
    out = -uz * mx + ux * mz >= 0 ? 1 : -1;
  }
  return {
    ux,
    uz,
    yaw,
    out,
    len,
    at: (d, off) => [x0 + ux * d + -uz * off * out, z0 + uz * d + ux * off * out],
  };
}

/** Piece of wall: box along the wall from d0..d1, y0..y1, offset (outward +) and thickness. */
function piece(k: Kit, f: Frame, d0: number, d1: number, y0: number, y1: number, off: number, t: number, mat: THREE.Material, shadow = true): void {
  if (d1 - d0 < 1e-3 || y1 - y0 < 1e-3) return;
  const [cx, cz] = f.at((d0 + d1) / 2, off);
  k.box(d1 - d0, y1 - y0, t, mat, [cx, (y0 + y1) / 2, cz], { rot: [0, f.yaw, 0], shadow });
}

function solidRanges(len: number, openings: WallOpening[]): { a: number; b: number; opening?: WallOpening }[] {
  const ops = [...openings].sort((p, q) => p.from - q.from);
  const out: { a: number; b: number; opening?: WallOpening }[] = [];
  let cur = 0;
  for (const o of ops) {
    if (o.from > cur) out.push({ a: cur, b: o.from });
    out.push({ a: o.from, b: o.to, opening: o });
    cur = o.to;
  }
  if (cur < len) out.push({ a: cur, b: len });
  return out;
}

// ─────────────────────────── exterior walls ───────────────────────────

function exteriorWall(lower: Kit, upper: Kit, m: MaterialLibrary, seg: WallSegment, b: Building): void {
  const f = wallFrame(seg, rectCenter(b.footprint));
  const H = seg.height;
  const clerestory = H >= 9;
  const cl0 = H - 2.6;
  const cl1 = H - 1.4;
  for (const r of solidRanges(f.len, seg.openings)) {
    const oh = r.opening ? OPENING_HEIGHT[r.opening.kind] : 0;
    const bottom = r.opening ? oh : 0;
    if (!r.opening) {
      piece(lower, f, r.a, r.b, 0, 1.2, 0, 0.25, m.plinth);
      piece(lower, f, r.a, r.b, 1.2, 1.26, 0.12, 0.3, m.claddingDark); // plinth drip flashing
      piece(lower, f, r.a, r.b, 1.2, SPLIT, 0.06, 0.08, m.cladding);
    } else if (bottom < SPLIT) {
      piece(lower, f, r.a, r.b, bottom, SPLIT, 0.06, 0.08, m.cladding);
    }
    const u0 = Math.max(SPLIT, bottom);
    if (clerestory && u0 < cl0) {
      piece(upper, f, r.a, r.b, u0, cl0, 0.06, 0.08, m.cladding);
      piece(upper, f, r.a, r.b, cl0, cl1, 0.06, 0.05, m.skylight, false);
      piece(upper, f, r.a, r.b, cl1, H, 0.06, 0.08, m.cladding);
    } else {
      piece(upper, f, r.a, r.b, u0, H, 0.06, 0.08, m.cladding);
    }
    // coping / cut-line trim on the always-visible lower band
    if (!r.opening || bottom < SPLIT) piece(lower, f, r.a, r.b, SPLIT - 0.08, SPLIT + 0.04, 0.08, 0.3, m.claddingDark);
    // inside girts
    for (const gy of [2.4, 5.2, 8.0]) {
      if (gy >= H - 0.3 || (r.opening && gy < bottom + 0.2)) continue;
      piece(gy < SPLIT ? lower : upper, f, r.a, r.b, gy - 0.1, gy + 0.1, -0.03, 0.06, m.galvanised);
    }
    // eaves gutter / flashing
    piece(upper, f, r.a, r.b, H - 0.15, H + 0.05, 0.22, 0.25, m.claddingDark);
    if (r.opening) openingDetail(lower, upper, m, f, r.opening, H);
  }
  // corner trims
  for (const d of [0, f.len]) {
    const [x, z] = f.at(d, 0.08);
    upper.box(0.22, H - SPLIT, 0.22, m.claddingDark, [x, (H + SPLIT) / 2, z]);
    lower.box(0.22, SPLIT, 0.22, m.claddingDark, [x, SPLIT / 2, z]);
  }
}

function openingDetail(k: Kit, upper: Kit, m: MaterialLibrary, f: Frame, o: WallOpening, H: number): void {
  const w = o.to - o.from;
  const mid = (o.from + o.to) / 2;
  const oh = OPENING_HEIGHT[o.kind];
  const rot: V3 = [0, f.yaw, 0];
  const at = (d: number, off: number, y: number): V3 => {
    const [x, z] = f.at(d, off);
    return [x, y, z];
  };
  // jambs
  for (const d of [o.from, o.to]) k.box(0.12, oh, 0.3, m.claddingDark, at(d, 0.02, oh / 2), { rot });
  k.box(w + 0.24, 0.2, 0.3, m.claddingDark, at(mid, 0.02, oh + 0.1), { rot });
  if (o.kind === 'MAIN_ENTRANCE') {
    // aluminium curtain wall: fixed side lights, transom, sliding leaves parked open
    const g = m.glazing;
    for (const d of [o.from + 0.05, o.from + 0.75, o.to - 0.75, o.to - 0.05]) k.box(0.06, oh, 0.12, m.aluminium, at(d, 0.0, oh / 2), { rot });
    k.box(w, 0.08, 0.12, m.aluminium, at(mid, 0, 3.0), { rot });
    k.box(0.7, 2.95, 0.02, g, at(o.from + 0.4, 0, 1.5), { rot });
    k.box(0.7, 2.95, 0.02, g, at(o.to - 0.4, 0, 1.5), { rot });
    k.box(w - 0.1, oh - 3.05, 0.02, g, at(mid, 0, (3.04 + oh) / 2), { rot });
    for (const d of [o.from + 0.45, o.to - 0.45]) {
      k.box(0.75, 2.9, 0.05, m.aluminium, at(d, -0.12, 1.47), { rot });
      k.box(0.65, 2.75, 0.02, g, at(d, -0.12, 1.47), { rot });
    }
    // canopy with soffit lights
    k.box(w + 2.4, 0.25, 2.4, m.claddingDark, at(mid, 1.3, oh + 0.35), { rot });
    for (const d of [mid - 1.2, mid, mid + 1.2]) k.box(0.5, 0.02, 0.5, m.fixtureDiffuser, at(d, 1.3, oh + 0.22), { rot, shadow: false });
    const sign = new THREE.MeshStandardMaterial({ map: plateTexture('MAIN ENTRANCE', '#1d2a3a', '#f4f6f8'), roughness: 0.5 });
    sign.userData = { shared: true };
    const [sx, sz] = f.at(mid, 2.52);
    const s = k.plane(3.2, 0.8, sign, [sx, oh + 0.35, sz], { rot: [0, f.yaw + (f.out > 0 ? 0 : Math.PI), 0] });
    s.userData.keepUV = true;
    // threshold mat
    k.box(w - 0.2, 0.012, 2.0, m.rubber, at(mid, -1.0, 0.006), { rot, shadow: false });
  } else if (o.kind === 'ROLLER_DOOR' || o.kind === 'LOADING_DOCK') {
    const open = o.kind === 'ROLLER_DOOR';
    // guide channels + roller box on the inside face
    for (const d of [o.from + 0.08, o.to - 0.08]) k.box(0.1, oh, 0.14, m.galvanised, at(d, -0.2, oh / 2), { rot });
    k.box(w + 0.3, 0.6, 0.6, m.galvanised, at(mid, -0.45, oh + 0.35), { rot });
    const curtain = open ? 0.7 : oh;
    k.box(w - 0.1, curtain, 0.05, m.rollerSlat, at(mid, -0.22, oh - curtain / 2), { rot });
    if (!open) {
      k.box(w - 0.2, 0.06, 0.06, m.rubber, at(mid, -0.22, 0.03), { rot });
      // dock leveller (inside) + shelter, bumpers and dock light (outside)
      k.box(w - 0.4, 0.04, 2.6, m.treadPlate, at(mid, -1.45, 0.02), { rot });
      k.box(w - 0.4, 0.05, 0.12, m.hazard, at(mid, -0.12, 0.025), { rot, shadow: false });
      k.box(w + 1.2, 0.5, 0.8, m.rubber, at(mid, 0.5, oh + 0.3), { rot });
      for (const d of [o.from - 0.35, o.to + 0.35]) {
        k.box(0.5, oh + 0.5, 0.8, m.rubber, at(d, 0.5, (oh + 0.5) / 2), { rot });
        k.box(0.25, 0.45, 0.15, m.rubber, at(d + (d < mid ? 0.6 : -0.6), 0.25, 0.9), { rot });
      }
      k.box(0.08, 0.08, 1.1, m.machineDark, at(o.to + 0.9, -0.6, 3.0), { rot });
      k.box(0.25, 0.18, 0.25, m.machineDark, at(o.to + 0.9, -1.15, 3.0), { rot });
      const lbl = new THREE.MeshStandardMaterial({ map: plateTexture(o.label.toUpperCase(), '#e0a614', '#111'), roughness: 0.5 });
      lbl.userData = { shared: true };
      k.plane(1.2, 0.3, lbl, at(mid, -0.56, oh + 0.85), { rot: [0, f.yaw + (f.out > 0 ? Math.PI : 0), 0] });
    } else {
      // hazard-striped jamb protectors + bollards inside & outside
      for (const d of [o.from - 0.25, o.to + 0.25]) {
        for (const off of [-0.6, 0.6]) {
          k.cyl(0.11, 1.2, m.safetyYellow, at(d, off, 0.6), { seg: 16 });
          k.cyl(0.115, 0.08, m.plasticBlack, at(d, off, 0.95), { seg: 16 });
        }
      }
    }
  } else if (o.kind === 'PERSONNEL_DOOR') {
    // two leaves swung open outward
    const leaf = w / 2 - 0.05;
    for (const [d, sgn] of [[o.from + 0.05, 1], [o.to - 0.05, -1]] as [number, number][]) {
      const [x, z] = f.at(d, 0.05 + leaf / 2);
      k.box(0.05, oh - 0.05, leaf, m.machineGrey, [x, oh / 2, z], { rot });
      void sgn;
    }
  }
  // exit sign above the opening (inside)
  if (o.kind !== 'OPEN_BAY' && o.kind !== 'LOADING_DOCK') {
    const [x, z] = f.at(mid, -0.25);
    k.box(0.62, 0.32, 0.06, m.plasticBlack, [x, oh + 0.75, z], { rot });
    const [x2, z2] = f.at(mid, -0.285);
    k.plane(0.56, 0.28, m.exitSign, [x2, oh + 0.75, z2], { rot: [0, f.yaw + (f.out > 0 ? Math.PI : 0), 0] });
  }
  void upper;
  void H;
}

// ─────────────────────────── interior partitions ───────────────────────────

function interiorWall(low: Kit, up: Kit, m: MaterialLibrary, seg: WallSegment): void {
  const f = wallFrame(seg, null);
  const H = seg.height;
  const mat = seg.material ?? 'BLOCKWORK';
  const rot: V3 = [0, f.yaw, 0];
  const pos = (d: number, y: number, off = 0): V3 => {
    const [x, z] = f.at(d, off);
    return [x, y, z];
  };
  for (const r of solidRanges(f.len, seg.openings)) {
    const o = r.opening;
    const oh = o ? Math.min(OPENING_HEIGHT[o.kind], H) : 0;
    if (mat === 'BLOCKWORK') {
      const y0 = o ? oh : 0;
      if (y0 < H) {
        piece(low, f, r.a, r.b, y0, Math.min(H, SPLIT), 0, 0.2, m.blockwork);
        if (H > SPLIT) piece(up, f, r.a, r.b, Math.max(y0, SPLIT), H, 0, 0.2, m.blockwork);
      }
      if (!o) piece(low, f, r.a, r.b, 0, 0.12, 0, 0.22, m.machineDark);
      if (o && o.kind === 'PERSONNEL_DOOR') {
        for (const d of [r.a, r.b]) low.box(0.08, oh, 0.24, m.machineGrey, pos(d, oh / 2), { rot });
        low.box(r.b - r.a + 0.16, 0.08, 0.24, m.machineGrey, pos((r.a + r.b) / 2, oh + 0.04), { rot });
        // leaf open at 90°
        const [x, z] = f.at(r.a + 0.05, 0.12 + (r.b - r.a - 0.1) / 2);
        low.box(0.05, oh - 0.05, r.b - r.a - 0.1, m.machineGrey, [x, oh / 2, z], { rot });
        const [sx, sz] = f.at((r.a + r.b) / 2, -0.11);
        low.plane(0.5, 0.13, fireDoorMat(), [sx, oh + 0.3, sz], { rot: [0, f.yaw + Math.PI, 0] });
      }
      continue;
    }
    if (o) {
      if (o.kind === 'OPEN_BAY') {
        for (const d of [r.a - 0.3, r.b + 0.3]) {
          for (const off of [-0.5, 0.5]) {
            low.cyl(0.1, 1.1, m.safetyYellow, pos(d, 0.55, off), { seg: 14 });
            low.cyl(0.105, 0.08, m.plasticBlack, pos(d, 0.85, off), { seg: 14 });
          }
        }
      } else if (o.kind === 'PERSONNEL_DOOR') {
        for (const d of [r.a, r.b]) low.box(0.07, oh, 0.1, m.aluminium, pos(d, oh / 2), { rot });
        low.box(r.b - r.a, 0.07, 0.1, m.aluminium, pos((r.a + r.b) / 2, oh), { rot });
        if (H > oh + 0.1) {
          const g = mat === 'GLAZED_PARTITION' ? m.glass : mat === 'WELDING_SCREEN' ? m.weldScreen : m.meshGuard;
          low.box(r.b - r.a, H - oh - 0.07, 0.02, g, pos((r.a + r.b) / 2, (H + oh) / 2), { rot, shadow: false });
        }
        // glass leaf parked open
        const [x, z] = f.at(r.a + 0.05, 0.08 + (r.b - r.a) / 4);
        low.box(0.04, oh - 0.05, (r.b - r.a) / 2, m.aluminium, [x, oh / 2, z], { rot });
      }
      continue;
    }
    if (mat === 'GLAZED_PARTITION') {
      piece(low, f, r.a, r.b, 0, 0.1, 0, 0.12, m.aluminium);
      piece(low, f, r.a, r.b, 2.2, 2.27, 0, 0.1, m.aluminium);
      piece(low, f, r.a, r.b, H - 0.07, H, 0, 0.1, m.aluminium);
      piece(low, f, r.a, r.b, 0.1, H - 0.07, 0, 0.02, m.glass, false);
      piece(low, f, r.a, r.b, 1.0, 1.05, 0.02, 0.01, m.machineWhite, false);
      const n = Math.max(1, Math.round((r.b - r.a) / 1.2));
      for (let i = 0; i <= n; i++) low.box(0.06, H, 0.1, m.aluminium, pos(r.a + ((r.b - r.a) * i) / n, H / 2), { rot });
    } else {
      const screen = mat === 'WELDING_SCREEN';
      const n = Math.max(1, Math.round((r.b - r.a) / 2.5));
      for (let i = 0; i <= n; i++) {
        const d = r.a + ((r.b - r.a) * i) / n;
        low.box(0.08, H, 0.08, screen ? m.machineDark : m.safetyYellow, pos(d, H / 2), { rot, r: 0.006 });
        low.box(0.18, 0.01, 0.18, screen ? m.machineDark : m.safetyYellow, pos(d, 0.005), { rot });
      }
      piece(low, f, r.a, r.b, 0.05, 0.3, 0, 0.004, screen ? m.machineDark : m.galvanised);
      piece(low, f, r.a, r.b, 0.3, H - 0.06, 0, 0.004, screen ? m.weldScreen : m.meshGuard, false);
      for (const y of [0.3, 2.2, H - 0.03]) piece(low, f, r.a, r.b, y - 0.025, y + 0.025, 0, 0.04, screen ? m.machineDark : m.safetyYellow);
    }
  }
}

let fireMat: THREE.MeshStandardMaterial | null = null;
function fireDoorMat(): THREE.MeshStandardMaterial {
  if (!fireMat) {
    fireMat = new THREE.MeshStandardMaterial({ map: plateTexture('FIRE DOOR', '#1d6fb8', '#ffffff'), roughness: 0.5 });
    fireMat.userData = { shared: true };
  }
  return fireMat;
}

// ─────────────────────────── structure & roof ───────────────────────────

function structure(k: Kit, roof: Kit, m: MaterialLibrary, b: Building, layout: FactoryLayout, assets: Asset[], fixtures: BuildingBuild['fixtures']): void {
  const [x0, z0, x1, z1] = b.footprint;
  const { spacingX, spacingZ } = b.structuralGrid;
  const eave = b.eaveHeight;
  const ridge = b.ridgeHeight;
  const zm = (z0 + z1) / 2;
  const roofY = (z: number) => eave + (ridge - eave) * (1 - Math.abs(z - zm) / ((z1 - z0) / 2));
  const xs: number[] = [];
  for (let x = x0; x <= x1 + 1e-6; x += spacingX) xs.push(x);
  if (xs[xs.length - 1] < x1 - 0.5) xs.push(x1);
  const zs: number[] = [];
  for (let z = z0; z <= z1 + 1e-6; z += spacingZ) zs.push(z);
  if (zs[zs.length - 1] < z1 - 0.5) zs.push(z1);
  const big = eave > 8;
  const colH = big ? 0.4 : 0.25;
  const blocked = assets.map((a) => assetFootprintRect(a, 0.7));
  const openings: { seg: WallSegment; o: WallOpening }[] = [];
  for (const seg of [...layout.walls.exterior, ...layout.walls.interior]) for (const o of seg.openings) openings.push({ seg, o });
  const inOpening = (x: number, z: number) =>
    openings.some(({ seg, o }) => {
      const f = wallFrame(seg, null);
      const dx = x - seg.from[0];
      const dz = z - seg.from[1];
      const along = dx * f.ux + dz * f.uz;
      const across = Math.abs(-dx * f.uz + dz * f.ux);
      return across < 0.6 && along > o.from - 0.4 && along < o.to + 0.4;
    });
  const circulation = layout.zones.filter((zn) => zn.zoneType === 'CIRCULATION').map((zn) => zn.bounds);
  for (const x of xs) {
    for (const z of zs) {
      const perimeter = x === x0 || x === x1 || z === z0 || z === z1;
      if (!perimeter) {
        if (blocked.some((r) => pointInRect(x, z, r))) continue;
        if (circulation.some((r) => x > r[0] && x < r[2] && z > r[1] && z < r[3])) continue;
      }
      if (inOpening(x, z)) continue;
      const inset = perimeter ? 0.35 : 0;
      const cx = x === x0 ? x + inset : x === x1 ? x - inset : x;
      const cz = z === z0 ? z + inset : z === z1 ? z - inset : z;
      const h = big ? eave - 1.0 : eave - 0.3;
      k.ibeam(h, colH, colH * 0.75, 0.014, 0.022, m.structuralSteel, [cx, h / 2, cz], { axis: 'y' });
      k.box(colH + 0.2, 0.025, colH + 0.2, m.structuralSteel, [cx, 0.0125, cz]);
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.cyl(0.018, 0.05, m.galvanised, [cx + dx * (colH / 2 + 0.05), 0.04, cz + dz * (colH / 2 + 0.05)], { seg: 6, shadow: false });
      if (!perimeter && big) {
        // column protection at floor level
        k.box(colH + 0.25, 0.6, colH + 0.25, m.safetyYellow, [cx, 0.3, cz], { r: 0.03 });
        k.box(colH + 0.27, 0.1, colH + 0.27, m.plasticBlack, [cx, 0.45, cz]);
      }
    }
  }
  // lattice trusses on every x grid line (span along z)
  const chord = big ? 0.16 : 0.12;
  const bottom = big ? eave - 1.0 : eave - 0.3;
  const panel = 2.0;
  for (const x of xs) {
    const cx = x === x0 ? x + 0.35 : x === x1 ? x - 0.35 : x;
    strut(k, [cx, eave, z0], [cx, ridge, zm], chord, chord, m.structuralSteel);
    strut(k, [cx, ridge, zm], [cx, eave, z1], chord, chord, m.structuralSteel);
    strut(k, [cx, bottom, z0], [cx, bottom, z1], chord, chord, m.structuralSteel);
    const n = Math.round((z1 - z0) / panel);
    for (let i = 0; i <= n; i++) {
      const z = z0 + ((z1 - z0) * i) / n;
      strut(k, [cx, bottom, z], [cx, roofY(z), z], 0.07, 0.07, m.structuralSteel, false);
      if (i < n) {
        const zn = z0 + ((z1 - z0) * (i + 1)) / n;
        const up = z < zm ? [zn, z] : [z, zn];
        strut(k, [cx, bottom, up[1]], [cx, roofY(up[0]), up[0]], 0.06, 0.06, m.structuralSteel, false);
      }
    }
  }
  // longitudinal ties at bottom chord level
  for (const z of zs) strut(k, [x0 + 0.35, bottom, z], [x1 - 0.35, bottom, z], 0.08, 0.08, m.structuralSteel, false);
  // purlins (roof group) every ~1.6 m along the slopes
  for (let z = z0 + 0.4; z < z1; z += 1.6) {
    const y = roofY(z) + chord / 2 + 0.1;
    roof.box(x1 - x0, 0.2, 0.08, m.galvanised, [(x0 + x1) / 2, y, z], { shadow: false });
  }
  // roof sheets with skylight strips
  const slopeLen = Math.hypot((z1 - z0) / 2, ridge - eave);
  const ang = Math.atan2(ridge - eave, (z1 - z0) / 2);
  for (const side of [-1, 1]) {
    const bands = Math.round(slopeLen / 4);
    for (let i = 0; i < bands; i++) {
      const s0 = (i / bands) * slopeLen;
      const s1 = ((i + 1) / bands) * slopeLen;
      const isSky = big && i % 2 === 1 && i < bands - 1;
      const sm = (s0 + s1) / 2;
      const zc = side < 0 ? z0 + Math.cos(ang) * sm : z1 - Math.cos(ang) * sm;
      const yc = eave + Math.sin(ang) * sm + chord / 2 + 0.28;
      roof.box(x1 - x0 + 0.6, isSky ? 0.04 : 0.12, s1 - s0 + 0.02, isSky ? m.skylight : m.roofSheet, [(x0 + x1) / 2, yc, zc], {
        rot: [side < 0 ? -ang : ang, 0, 0],
        shadow: false,
      });
    }
  }
  roof.box(x1 - x0 + 0.6, 0.18, 0.5, m.claddingDark, [(x0 + x1) / 2, ridge + chord / 2 + 0.33, zm], { shadow: false });
  // high-bay fixture grid (between trusses)
  const fy = big ? bottom - 0.6 : eave - 0.8;
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < zs.length - 1; j++) {
      const fx = (xs[i] + xs[i + 1]) / 2;
      const fz = (zs[j] + zs[j + 1]) / 2;
      fixtures.push({ position: [fx, fy, fz], scale: big ? 1 : 0.8 });
      k.cyl(0.006, bottom - fy, m.galvanised, [fx, (bottom + fy) / 2, fz], { seg: 4, shadow: false });
    }
  }
}

// ─────────────────────────── floors, markings, signage ───────────────────────────

function floors(k: Kit, m: MaterialLibrary, layout: FactoryLayout): void {
  for (const b of layout.buildings) {
    const [x0, z0, x1, z1] = b.footprint;
    k.boxMM([x0 - 0.3, -0.4, z0 - 0.3], [x1 + 0.3, -0.01, z1 + 0.3], m.concrete, { shadow: false });
  }
  for (const zn of layout.zones) {
    const [x0, z0, x1, z1] = zn.bounds;
    k.boxMM([x0, -0.05, z0], [x1, 0, z1], floorMaterial(m, zn.floorFinish), { shadow: false });
  }
}

function line(k: Kit, mat: THREE.Material, x0: number, z0: number, x1: number, z1: number, w = 0.1): void {
  const len = Math.hypot(x1 - x0, z1 - z0);
  if (len < 0.01) return;
  const yaw = Math.atan2(-(z1 - z0), x1 - x0);
  k.box(len, 0.004, w, mat, [(x0 + x1) / 2, 0.003, (z0 + z1) / 2], { rot: [0, yaw, 0], shadow: false });
}

function rectLines(k: Kit, mat: THREE.Material, r: Rect, w = 0.1): void {
  line(k, mat, r[0], r[1], r[2], r[1], w);
  line(k, mat, r[2], r[1], r[2], r[3], w);
  line(k, mat, r[2], r[3], r[0], r[3], w);
  line(k, mat, r[0], r[3], r[0], r[1], w);
}

function markings(k: Kit, m: MaterialLibrary, layout: FactoryLayout, assets: Asset[]): void {
  for (const zn of layout.zones) {
    const [x0, z0, x1, z1] = zn.bounds;
    if (zn.zoneType === 'CIRCULATION') {
      // pedestrian walkway on the north edge, forklift lane south of it
      const wz0 = z0 + 0.3;
      const wz1 = wz0 + 1.3;
      k.box(x1 - x0 - 1, 0.003, wz1 - wz0, m.walkwayGreen, [(x0 + x1) / 2, 0.0015, (wz0 + wz1) / 2], { shadow: false });
      line(k, m.lineYellow, x0 + 0.5, wz0, x1 - 0.5, wz0, 0.1);
      line(k, m.lineYellow, x0 + 0.5, wz1, x1 - 0.5, wz1, 0.1);
      for (let x = x0 + 6; x < x1 - 3; x += 12) {
        k.box(1.0, 0.004, 1.0, m.stencilWhite, [x, 0.0045, (wz0 + wz1) / 2], { rot: [0, Math.PI / 2, 0], shadow: false, keepUV: true });
      }
      const lz0 = wz1 + 0.3;
      const lz1 = z1 - 0.3;
      line(k, m.lineYellow, x0 + 0.5, lz0, x1 - 0.5, lz0, 0.12);
      line(k, m.lineYellow, x0 + 0.5, lz1, x1 - 0.5, lz1, 0.12);
      for (let x = x0 + 1; x < x1 - 1; x += 3) line(k, m.lineWhite, x, (lz0 + lz1) / 2, x + 1.5, (lz0 + lz1) / 2, 0.1);
      continue;
    }
    if (zn.zoneType === 'UTILITY') {
      rectLines(k, m.lineYellow, [x0 + 0.4, z0 + 0.4, x1 - 0.4, z1 - 0.4]);
      continue;
    }
    rectLines(k, m.lineYellow, [x0 + 0.5, z0 + 0.5, x1 - 0.5, z1 - 0.5], 0.1);
  }
  // machine keep-out lines around every asset (hazard tape style)
  for (const a of assets) {
    if (a.equipmentType === 'MATERIAL_HANDLING') continue;
    const r = assetFootprintRect(a, a.equipmentType === 'CONVEYOR' ? 0.5 : 0.7);
    rectLines(k, m.hazardLine, r, 0.1);
  }
  // keep-clear hatching inside exterior doors
  for (const seg of layout.walls.exterior) {
    const b = layout.buildings.find((bd) => pointInRect((seg.from[0] + seg.to[0]) / 2, (seg.from[1] + seg.to[1]) / 2, bd.footprint, 0.1));
    const f = wallFrame(seg, b ? rectCenter(b.footprint) : null);
    for (const o of seg.openings) {
      const w = o.to - o.from;
      const depth = o.kind === 'LOADING_DOCK' ? 4.5 : 2.5;
      const [x, z] = f.at((o.from + o.to) / 2, -(depth / 2 + 0.25));
      k.box(w, 0.004, depth, m.hatchYellow, [x, 0.0035, z], { rot: [0, f.yaw, 0], shadow: false });
    }
  }
}

function signage(k: Kit, m: MaterialLibrary, layout: FactoryLayout): void {
  for (const zn of layout.zones) {
    if (zn.zoneType === 'CIRCULATION') continue;
    const b = layout.buildings.find((bd) => bd.id === zn.buildingId);
    if (!b) continue;
    const [x0, z0, x1, z1] = zn.bounds;
    const big = b.eaveHeight > 8;
    const y = big ? 6.8 : 4.2;
    const aisleSide = z1 <= 2.5 ? z1 - 1.6 : z0 + 1.6; // signs face the aisle
    const z = b.eaveHeight > 8 ? aisleSide : (z0 + z1) / 2;
    const x = (x0 + x1) / 2;
    const w = big ? 4.4 : 3.2;
    const mat = new THREE.MeshStandardMaterial({
      map: zoneSignTexture(zn.name, zn.id.replace(/_/g, ' ')),
      emissive: 0xffffff,
      emissiveIntensity: 0.25,
      roughness: 0.6,
    });
    mat.emissiveMap = mat.map;
    mat.userData = { shared: true };
    k.box(w + 0.08, w / 4 + 0.08, 0.06, m.machineDark, [x, y, z]);
    k.plane(w, w / 4, mat, [x, y, z + 0.032]);
    k.plane(w, w / 4, mat, [x, y, z - 0.032], { rot: [0, Math.PI, 0] });
    const top = big ? b.eaveHeight - 1.0 : b.eaveHeight - 0.3;
    for (const dx of [-w / 2 + 0.3, w / 2 - 0.3]) k.cyl(0.008, top - y - w / 8, m.galvanised, [x + dx, (top + y + w / 8) / 2, z], { seg: 5, shadow: false });
  }
}

// ─────────────────────────── site ───────────────────────────

/** Fence run from (ax,az) to (bx,bz) with gate gaps (distance ranges along the run). */
function fenceRun(k: Kit, m: MaterialLibrary, ax: number, az: number, bx: number, bz: number, y0: number, gaps: [number, number][] = []): void {
  const len = Math.hypot(bx - ax, bz - az);
  const ux = (bx - ax) / len;
  const uz = (bz - az) / len;
  const yaw = Math.atan2(-uz, ux);
  const H = 2.4;
  const inGap = (d: number) => gaps.some(([g0, g1]) => d > g0 + 1e-3 && d < g1 - 1e-3);
  const cuts = [0, ...gaps.flatMap(([g0, g1]) => [g0, g1]), len].sort((p, q) => p - q);
  for (let i = 0; i + 1 < cuts.length; i += 2) {
    const d0 = cuts[i];
    const d1 = cuts[i + 1];
    if (d1 - d0 < 0.1) continue;
    const mid = (d0 + d1) / 2;
    const cx = ax + ux * mid;
    const cz = az + uz * mid;
    k.box(d1 - d0, H - 0.2, 0.01, m.fenceMesh, [cx, y0 + 0.1 + (H - 0.2) / 2, cz], { rot: [0, yaw, 0], shadow: false });
    k.box(d1 - d0, 0.04, 0.04, m.galvanised, [cx, y0 + H, cz], { rot: [0, yaw, 0], shadow: false });
    k.box(d1 - d0, 0.03, 0.03, m.galvanised, [cx, y0 + 0.12, cz], { rot: [0, yaw, 0], shadow: false });
  }
  const n = Math.ceil(len / 3);
  for (let i = 0; i <= n; i++) {
    const d = (len * i) / n;
    if (inGap(d)) continue;
    k.box(0.07, H + 0.1, 0.07, m.galvanised, [ax + ux * d, y0 + (H + 0.1) / 2, az + uz * d], { shadow: false });
  }
  for (const [g0, g1] of gaps) for (const d of [g0, g1]) k.box(0.14, H + 0.3, 0.14, m.machineDark, [ax + ux * d, y0 + (H + 0.3) / 2, az + uz * d], { shadow: false });
}

/** Concrete kerb strip along a straight edge (top at `top`). */
function kerbRun(k: Kit, m: MaterialLibrary, x0: number, z0: number, x1: number, z1: number, top: number): void {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const yaw = Math.atan2(-(z1 - z0), x1 - x0);
  k.box(len, 0.2, 0.18, m.kerb, [(x0 + x1) / 2, top - 0.1, (z0 + z1) / 2], { rot: [0, yaw, 0], shadow: false });
}

/** Site extents shared with the surroundings: apron rect and perimeter fence rect [x0,z0,x1,z1]. */
export function siteBounds(layout: FactoryLayout): { apron: [number, number, number, number]; fence: [number, number, number, number]; gateZ: number } {
  const all = layout.buildings.map((b) => b.footprint);
  const x0 = Math.min(...all.map((r) => r[0]));
  const z0 = Math.min(...all.map((r) => r[1]));
  const x1 = Math.max(...all.map((r) => r[2]));
  const z1 = Math.max(...all.map((r) => r[3]));
  const apron: [number, number, number, number] = [x0 - 36, z0 - 14, x1 + 14, z1 + 30];
  const fence: [number, number, number, number] = [apron[0] - 4, apron[1] - 4, apron[2] + 4, apron[3] + 4];
  return { apron, fence, gateZ: (fence[1] + fence[3]) / 2 };
}

function site(k: Kit, m: MaterialLibrary, layout: FactoryLayout): void {
  const all = layout.buildings.map((b) => b.footprint);
  const x0 = Math.min(...all.map((r) => r[0]));
  const z0 = Math.min(...all.map((r) => r[1]));
  const x1 = Math.max(...all.map((r) => r[2]));
  const z1 = Math.max(...all.map((r) => r[3]));
  const g = k.sub('ground');
  const GT = -0.12; // grass surface
  const AT = -0.07; // asphalt surface
  const CT = -0.045; // concrete surface
  // ground (grass + terrain) is provided by world/Surroundings.tsx; it is flat at GT inside the fence.
  // asphalt apron / roads: wider on the entrance (west) and dock (south) sides
  const ax0 = x0 - 36;
  const az0 = z0 - 14;
  const ax1 = x1 + 14;
  const az1 = z1 + 30;
  g.boxMM([ax0, -0.2, az0], [ax1, AT, az1], m.asphalt, { shadow: false });
  kerbRun(g, m, ax0, az0, ax1, az0, 0.02);
  kerbRun(g, m, ax1, az0, ax1, az1, 0.02);
  kerbRun(g, m, ax1, az1, ax0, az1, 0.02);
  kerbRun(g, m, ax0, az1, ax0, az0, 0.02);
  // concrete paving strip around each building
  for (const b of layout.buildings) {
    const [a0, b0, c0, d0] = b.footprint;
    g.boxMM([a0 - 3, -0.12, b0 - 3], [c0 + 3, CT, d0 + 3], m.paving, { shadow: false });
  }
  const buildingAt = (seg: WallSegment) => layout.buildings.find((b) => pointInRect((seg.from[0] + seg.to[0]) / 2, (seg.from[1] + seg.to[1]) / 2, b.footprint, 0.1));
  // loading-dock hardstanding in front of LOADING_DOCK openings + bay markings
  for (const seg of layout.walls.exterior) {
    const docks = seg.openings.filter((o) => o.kind === 'LOADING_DOCK');
    if (!docks.length) continue;
    const bd = buildingAt(seg);
    const f = wallFrame(seg, bd ? rectCenter(bd.footprint) : null);
    const d0 = Math.min(...docks.map((o) => o.from)) - 3;
    const d1 = Math.max(...docks.map((o) => o.to)) + 3;
    const [sx, sz] = f.at((d0 + d1) / 2, 11);
    g.box(d1 - d0, 0.12, 16, m.concrete, [sx, CT - 0.06 + 0.002, sz], { rot: [0, f.yaw, 0], shadow: false });
    for (const o of docks) {
      for (const d of [o.from - 1.2, o.to + 1.2]) {
        const [px, pz] = f.at(d, 11);
        g.box(14, 0.004, 0.12, m.lineWhite, [px, CT + 0.004, pz], { rot: [0, f.yaw + Math.PI / 2, 0], shadow: false });
      }
    }
  }
  // car park west of the main entrance: two back-to-back rows of marked bays + parked cars
  const cpx = ax0 + 4;
  const cpz = z0 + 6;
  const bayW = 2.6;
  const bays = 12;
  const rowX = [cpx, cpx + 11];
  for (const [ri, rx] of rowX.entries()) {
    for (let i = 0; i <= bays; i++) g.box(5, 0.004, 0.1, m.lineWhite, [rx + 2.5, AT + 0.003, cpz + i * bayW], { shadow: false });
    g.box(0.1, 0.004, bays * bayW, m.lineWhite, [ri === 0 ? rx : rx + 5, AT + 0.003, cpz + (bays * bayW) / 2], { shadow: false });
  }
  const rnd = mulberry32(7);
  const carCols = [0x9aa3ab, 0x2f3b4a, 0xb8bbbd, 0x6c2a2a, 0xdadcdc, 0x3a3f44, 0x4b5d73];
  for (const rx of rowX) {
    for (let i = 0; i < bays; i++) {
      if (rnd() < 0.4) continue;
      const cz = cpz + (i + 0.5) * bayW;
      const cx = rx + 2.5 + (rnd() - 0.5) * 0.3;
      const mat = carMaterial(carCols[Math.floor(rnd() * carCols.length)]);
      g.box(4.4, 0.62, 1.8, mat, [cx, AT + 0.56, cz], { rot: [0, Math.PI / 2, 0], r: 0.1, shadow: true });
      g.box(1.7, 0.5, 2.0, m.glass, [cx, AT + 1.12, cz], { shadow: false, rot: [0, Math.PI / 2, 0] });
      g.box(1.7, 0.02, 1.8, mat, [cx, AT + 1.38, cz], { shadow: false, rot: [0, Math.PI / 2, 0] });
      g.box(4.45, 0.12, 1.78, m.plasticBlack, [cx, AT + 0.27, cz], { shadow: false, rot: [0, Math.PI / 2, 0] });
    }
  }
  // lane markings on the south service road
  const roadZ = z1 + 22;
  for (let x = ax0 + 6; x < ax1 - 6; x += 6) line(g, m.lineWhite, x, roadZ, x + 3, roadZ, 0.14);
  line(g, m.lineWhite, ax0 + 4, roadZ - 5.5, ax1 - 4, roadZ - 5.5, 0.14);
  line(g, m.lineWhite, ax0 + 4, roadZ + 5.5, ax1 - 4, roadZ + 5.5, 0.14);
  // footpath + zebra crossing from the car park to the main entrance
  for (const seg of layout.walls.exterior) {
    for (const o of seg.openings) {
      if (o.kind !== 'MAIN_ENTRANCE') continue;
      const bd = buildingAt(seg);
      const f = wallFrame(seg, bd ? rectCenter(bd.footprint) : null);
      const mid = (o.from + o.to) / 2;
      const [px, pz] = f.at(mid, 12);
      g.box(18, 0.1, o.to - o.from + 2, m.paving, [px, CT - 0.05 + 0.002, pz], { rot: [0, f.yaw + Math.PI / 2, 0], shadow: false });
      for (let i = 0; i < 6; i++) {
        const [zx, zz] = f.at(mid + (i - 2.5) * 0.9, 16);
        g.box(3, 0.004, 0.5, m.lineWhite, [zx, AT + 0.004, zz], { rot: [0, f.yaw + Math.PI / 2, 0], shadow: false });
      }
    }
  }
  // perimeter security fence (galvanised mesh); vehicle gate on the west side
  const fx0 = ax0 - 4;
  const fx1 = ax1 + 4;
  const fz0 = az0 - 4;
  const fz1 = az1 + 4;
  fenceRun(g, m, fx0, fz0, fx1, fz0, GT);
  fenceRun(g, m, fx1, fz0, fx1, fz1, GT);
  fenceRun(g, m, fx1, fz1, fx0, fz1, GT);
  fenceRun(g, m, fx0, fz1, fx0, fz0, GT, [[(fz1 - fz0) * 0.5 - 4, (fz1 - fz0) * 0.5 + 4]]);
}

const carMats = new Map<number, THREE.MeshStandardMaterial>();
function carMaterial(c: number): THREE.MeshStandardMaterial {
  let mat = carMats.get(c);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.32, metalness: 0.55 });
    mat.userData = { shared: true };
    carMats.set(c, mat);
  }
  return mat;
}

// ─────────────────────────── entry ───────────────────────────

export function buildArchitecture(layout: FactoryLayout, assets: Asset[], m: MaterialLibrary): BuildingBuild {
  const root = new THREE.Group();
  root.name = 'architecture';
  const cutaways: CutawayGroup[] = [];
  const fixtures: BuildingBuild['fixtures'] = [];

  const base = Kit.create(m, 'static');
  floors(base, m, layout);
  site(base, m, layout);
  markings(base, m, layout, assets);
  signage(base, m, layout);

  for (const b of layout.buildings) {
    const roof = Kit.create(m, `roof:${b.id}`);
    structure(base, roof, m, b, layout, assets, fixtures);
    mergeStatic(roof.group);
    cutaways.push({ group: roof.group, normal: null, center: rectCenter(b.footprint), eave: b.eaveHeight, buildingId: b.id });
    root.add(roof.group);
  }
  const buildingOf = (seg: WallSegment): Building | undefined =>
    layout.buildings.find((bd) => pointInRect((seg.from[0] + seg.to[0]) / 2, (seg.from[1] + seg.to[1]) / 2, bd.footprint, 0.1));
  for (const seg of layout.walls.exterior) {
    const b = buildingOf(seg);
    if (!b) continue;
    const upper = Kit.create(m, `wallUpper:${seg.id}`);
    exteriorWall(base, upper, m, seg, b);
    mergeStatic(upper.group);
    const f = wallFrame(seg, rectCenter(b.footprint));
    const [mx, mz] = f.at(f.len / 2, 0);
    cutaways.push({ group: upper.group, normal: [-f.uz * f.out, f.ux * f.out], center: [mx, mz], eave: b.eaveHeight, buildingId: b.id });
    root.add(upper.group);
  }
  for (const seg of layout.walls.interior) {
    const b = buildingOf(seg);
    const upper = Kit.create(m, `partitionUpper:${seg.id}`);
    interiorWall(base, upper, m, seg);
    if (upper.group.children.length) {
      mergeStatic(upper.group);
      const f = wallFrame(seg, null);
      const [mx, mz] = f.at(f.len / 2, 0);
      cutaways.push({ group: upper.group, normal: null, center: [mx, mz], eave: b?.eaveHeight ?? 11, buildingId: b?.id });
      root.add(upper.group);
    }
  }
  mergeStatic(base.group);
  root.add(base.group);
  return { root, cutaways, fixtures };
}

export function zoneLabelAnchor(zone: Zone): V3 {
  const [x, z] = rectCenter(zone.bounds);
  return [x, 0, z];
}

export const EXIT_SIGN_TEXTURE = exitSignTexture;
