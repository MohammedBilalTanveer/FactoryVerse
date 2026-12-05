/**
 * Geometry for one floor level (layout v2): slab (upper floors), space floor finishes, walls with
 * DOOR/WINDOW openings, stairs / lift shafts. Built in floor-local coordinates (y = 0 at the floor top),
 * merged per material; the caller positions the group at the floor elevation.
 */
import * as THREE from 'three';
import type { FactoryLayout, Floor, Geometry, Rect, StructuralElement, WallOpening, WallSegment } from '@/types/contracts';
import type { MaterialLibrary } from '../materials/library';
import { Kit, type V3 } from '../models/kit';
import { mergeStatic } from '../models/merge';
import { floorMap, floorWalls, geometryBounds, isLegacyFloor, spaceNeedsFinish } from '../utils/floors';
import { endpointDir, shaftOpenings } from '../utils/shafts';

export interface FloorLevelBuild {
  root: THREE.Group;
  /** pick planes (invisible, raycast only) per space */
  picks: { spaceId: string; mesh: THREE.Mesh }[];
  /** stairs / lifts: group + rise so exploded view can stretch them */
  structures: { group: THREE.Group; riseM: number; targetFloorId: string | null }[];
}

const OPEN_H: Record<WallOpening['kind'], number> = {
  OPEN_BAY: 99, PERSONNEL_DOOR: 2.3, ROLLER_DOOR: 5, MAIN_ENTRANCE: 4, LOADING_DOCK: 3.8, DOOR: 2.3, WINDOW: 2.1,
};
const SILL = 0.9;

export function finishMaterial(m: MaterialLibrary, finish: string | null): THREE.Material {
  return finish === 'EPOXY_GREY' ? m.epoxy : finish === 'LAB_VINYL' ? m.vinyl : m.concrete;
}

/** Plan polygon (x,z) → horizontal shape geometry spanning y0..y1 (or flat plane when y1 = y0). */
export function plateGeometry(g: Geometry, y0: number, y1: number, holes: Rect[] = []): THREE.BufferGeometry {
  const pts: [number, number][] = g.kind === 'RECT' ? [[g.x0, g.z0], [g.x1, g.z0], [g.x1, g.z1], [g.x0, g.z1]] : g.points;
  const s = new THREE.Shape();
  pts.forEach(([x, z], i) => (i === 0 ? s.moveTo(x, -z) : s.lineTo(x, -z)));
  s.closePath();
  for (const [hx0, hz0, hx1, hz1] of holes) {
    const h = new THREE.Path();
    h.moveTo(hx0, -hz0);
    h.lineTo(hx1, -hz0);
    h.lineTo(hx1, -hz1);
    h.lineTo(hx0, -hz1);
    h.closePath();
    s.holes.push(h);
  }
  const geo = y1 > y0 ? new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false }) : new THREE.ShapeGeometry(s);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y0, 0);
  return geo;
}

function ranges(len: number, ops: WallOpening[]): { a: number; b: number; o?: WallOpening }[] {
  const out: { a: number; b: number; o?: WallOpening }[] = [];
  let cur = 0;
  for (const o of [...ops].sort((p, q) => p.from - q.from)) {
    const a = Math.max(cur, o.from);
    const b = Math.min(len, o.to);
    if (a > cur) out.push({ a: cur, b: a });
    if (b > a) out.push({ a, b, o });
    cur = Math.max(cur, b);
  }
  if (cur < len) out.push({ a: cur, b: len });
  return out;
}

function wall(k: Kit, m: MaterialLibrary, seg: WallSegment, low: boolean): void {
  const [x0, z0] = seg.from;
  const [x1, z1] = seg.to;
  const len = Math.hypot(x1 - x0, z1 - z0);
  if (len < 0.05) return;
  const ux = (x1 - x0) / len;
  const uz = (z1 - z0) / len;
  const yaw = Math.atan2(-uz, ux);
  const H = seg.height;
  const mat = seg.material ?? 'BLOCKWORK';
  const t = seg.thicknessM ?? (mat === 'GLAZED_PARTITION' ? 0.1 : mat === 'BLOCKWORK' ? 0.2 : 0.06);
  const shadow = !low;
  const piece = (a: number, b: number, y0: number, y1: number, mt: THREE.Material, tt = t, sh = shadow) => {
    if (b - a < 1e-3 || y1 - y0 < 1e-3) return;
    const d = (a + b) / 2;
    k.box(b - a, y1 - y0, tt, mt, [x0 + ux * d, (y0 + y1) / 2, z0 + uz * d], { rot: [0, yaw, 0], shadow: sh });
  };
  const solid = (a: number, b: number) => {
    if (mat === 'BLOCKWORK') return piece(a, b, 0, H, m.blockwork);
    if (mat === 'GLAZED_PARTITION') {
      piece(a, b, 0, 0.1, m.aluminium, 0.12);
      piece(a, b, H - 0.07, H, m.aluminium, 0.1);
      piece(a, b, 0.1, H - 0.07, m.glass, 0.02, false);
      if (!low) for (let d = a; d <= b + 1e-6; d += 1.2) piece(d - 0.03, d + 0.03, 0, H, m.aluminium, 0.1);
      return;
    }
    const screen = mat === 'WELDING_SCREEN';
    piece(a, b, 0.05, 0.3, screen ? m.machineDark : m.galvanised, 0.04);
    piece(a, b, 0.3, H - 0.06, screen ? m.weldScreen : m.meshGuard, 0.02, false);
    for (const d of [a, b]) piece(d - 0.04, d + 0.04, 0, H, screen ? m.machineDark : m.safetyYellow, 0.08);
  };
  for (const r of ranges(len, seg.openings)) {
    if (!r.o) {
      solid(r.a, r.b);
      continue;
    }
    const h = Math.min(OPEN_H[r.o.kind] ?? 2.3, H);
    if (r.o.kind === 'WINDOW') {
      piece(r.a, r.b, 0, SILL, m.blockwork);
      piece(r.a, r.b, h, H, m.blockwork);
      piece(r.a, r.b, SILL, h, m.glass, 0.03, false);
      if (!low) {
        piece(r.a, r.b, SILL - 0.04, SILL, m.aluminium, t + 0.04);
        piece(r.a, r.b, h, h + 0.04, m.aluminium, t + 0.04);
      }
    } else {
      piece(r.a, r.b, h, H, mat === 'BLOCKWORK' ? m.blockwork : m.aluminium);
      if (!low && r.o.kind !== 'OPEN_BAY') for (const d of [r.a, r.b]) piece(d - 0.04, d + 0.04, 0, h, m.aluminium, t + 0.04);
    }
  }
}

function structural(root: THREE.Group, m: MaterialLibrary, layout: FactoryLayout, floor: Floor, e: StructuralElement, low: boolean, out: FloorLevelBuild['structures']): void {
  const fm = floorMap(layout);
  const [bx0, bz0, bx1, bz1] = geometryBounds(e.geometry);
  const w = bx1 - bx0;
  const d = bz1 - bz0;
  const cx = (bx0 + bx1) / 2;
  const cz = (bz0 + bz1) / 2;
  const up = e.servesFloorIds.map((id) => fm.get(id)).filter((f): f is Floor => !!f && f.elevationM > floor.elevationM).sort((a, b) => b.elevationM - a.elevationM)[0];
  const rise = up ? up.elevationM - floor.elevationM : 3;
  const k = Kit.create(m, `structure:${e.id}`);
  if (e.kind === 'STAIRS') {
    const alongX = w > d;
    const L = alongX ? w : d;
    const W = alongX ? d : w;
    const sign = endpointDir(layout, e, cx, cz, alongX, up?.id ?? null);
    const yaw = alongX ? (sign > 0 ? 0 : Math.PI) : sign > 0 ? -Math.PI / 2 : Math.PI / 2;
    const n = Math.max(2, Math.round(Number(e.properties.stepCount) || rise / 0.18));
    const tread = L / n;
    const rh = rise / n;
    const rot: V3 = [0, yaw, 0];
    const at = (s: number, y: number, off = 0): V3 => {
      const along = -L / 2 + s;
      return alongX ? [cx + sign * along, y, cz + off] : [cx + off, y, cz + sign * along];
    };
    for (let i = 0; i < n; i++) k.box(tread, (i + 1) * rh, W, m.galvanised, at((i + 0.5) * tread, ((i + 1) * rh) / 2), { rot, shadow: !low });
    if (!low) {
      const ang = Math.atan2(rise, L);
      const len = Math.hypot(L, rise);
      for (const off of [-W / 2 + 0.03, W / 2 - 0.03]) {
        k.box(len, 0.05, 0.05, m.safetyYellow, at(L / 2, rise / 2 + 1.0, off), { rot: [0, yaw, ang] });
        for (let i = 0; i <= 4; i++) k.box(0.05, 1.0, 0.05, m.safetyYellow, at((L * i) / 4, ((rise * i) / 4) + 0.5, off), { rot });
      }
    }
  } else if (e.kind === 'ELEVATOR') {
    const post = 0.1;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) k.box(post, rise + 2.4, post, m.galvanised, [cx + (sx * (w - post)) / 2, (rise + 2.4) / 2, cz + (sz * (d - post)) / 2], { shadow: !low });
    if (!low) {
      for (const [px, pz, pw, pd] of [[cx, bz0, w, 0.03], [cx, bz1, w, 0.03], [bx0, cz, 0.03, d]] as const) k.box(pw, rise + 2.4, pd, m.glass, [px, (rise + 2.4) / 2, pz], { shadow: false });
    }
    k.box(w - 0.3, 2.3, d - 0.3, m.aluminium, [cx, 1.15, cz], { shadow: !low });
  } else {
    k.box(w, 0.14, d, m.galvanised, [cx, -0.07, cz], { shadow: !low });
  }
  mergeStatic(k.group);
  root.add(k.group);
  out.push({ group: k.group, riseM: rise, targetFloorId: up?.id ?? null });
}

export function buildFloorLevel(layout: FactoryLayout, floor: Floor, m: MaterialLibrary, detail: 'high' | 'low'): FloorLevelBuild {
  const low = detail === 'low';
  const root = new THREE.Group();
  root.name = `floor:${floor.id}`;
  const picks: FloorLevelBuild['picks'] = [];
  const structures: FloorLevelBuild['structures'] = [];
  const k = Kit.create(m, 'floorStatic');

  if (!isLegacyFloor(floor)) k.mesh(plateGeometry(floor.footprint, -0.3, 0, shaftOpenings(layout, floor).map((o) => o.rect)), m.concrete, [0, 0, 0], { shadow: !low });
  for (const s of (layout.spaces ?? []).filter((x) => x.floorId === floor.id && x.isActive && spaceNeedsFinish(x, layout))) {
    k.mesh(plateGeometry(s.geometry, 0.02, 0.02), finishMaterial(m, s.floorMaterial), [0, 0, 0], { shadow: false, keepUV: false });
    const pick = new THREE.Mesh(plateGeometry(s.geometry, 0.03, 0.03), new THREE.MeshBasicMaterial());
    pick.visible = false;
    pick.userData.spaceId = s.id;
    picks.push({ spaceId: s.id, mesh: pick });
  }
  if (!isLegacyFloor(floor)) for (const w of floorWalls(layout, floor.id)) wall(k, m, w, low);
  mergeStatic(k.group);
  root.add(k.group);
  for (const e of (layout.structuralElements ?? []).filter((x) => x.isActive && x.baseFloorId === floor.id)) structural(root, m, layout, floor, e, low, structures);
  return { root, picks, structures };
}
