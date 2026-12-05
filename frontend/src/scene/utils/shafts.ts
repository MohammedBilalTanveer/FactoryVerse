/**
 * Stair / lift shafts and the openings they cut in the slabs of the floors above (pure, unit-tested).
 *
 * A lift shaft cuts its whole footprint through every served floor above its base. A stair run climbs from
 * its base floor to the floor above; the slab of that floor is opened only over the part of the run where a
 * person would otherwise hit the slab (head height `HEADROOM_M`), so the top tread meets the slab edge and
 * the upper landing stays on solid slab.
 */
import type { FactoryLayout, Floor, Rect, StructuralElement } from '@/types/contracts';
import { floorMap, geometryBounds } from './floors';

/** minimum clear head height over a stair (m) */
export const HEADROOM_M = 2.1;

export interface ShaftOpening {
  elementId: string;
  kind: StructuralElement['kind'];
  /** plan rectangle [x0, z0, x1, z1] in plant coordinates */
  rect: Rect;
}

export interface StairRun {
  alongX: boolean;
  /** direction of the climb along the long axis (+1 = towards +x / +z) */
  sign: 1 | -1;
  length: number;
  width: number;
  cx: number;
  cz: number;
  riseM: number;
  /** floor the run arrives on */
  upFloorId: string | null;
}

/** Highest served floor above the element's base floor (what the geometry builder climbs to). */
export function elementTopFloor(layout: FactoryLayout, e: StructuralElement): Floor | undefined {
  const fm = floorMap(layout);
  const base = fm.get(e.baseFloorId);
  const baseElev = base?.elevationM ?? 0;
  return e.servesFloorIds
    .map((id) => fm.get(id))
    .filter((f): f is Floor => !!f && f.elevationM > baseElev)
    .sort((a, b) => b.elevationM - a.elevationM)[0];
}

/** Direction of the climb: towards the nav node that serves the upper floor (default +1). */
export function endpointDir(layout: FactoryLayout, e: StructuralElement, cx: number, cz: number, alongX: boolean, targetFloorId: string | null): 1 | -1 {
  const ep = e.endpoints.find((p) => p.floorId === targetFloorId);
  const n = ep && layout.navNodes.find((x) => x.id === ep.navNodeId);
  if (!n) return 1;
  return (alongX ? n.position.x - cx : n.position.z - cz) >= 0 ? 1 : -1;
}

export function stairRun(layout: FactoryLayout, e: StructuralElement): StairRun {
  const [x0, z0, x1, z1] = geometryBounds(e.geometry);
  const w = x1 - x0;
  const d = z1 - z0;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const base = floorMap(layout).get(e.baseFloorId);
  const up = elementTopFloor(layout, e);
  const alongX = w > d;
  return {
    alongX,
    sign: endpointDir(layout, e, cx, cz, alongX, up?.id ?? null),
    length: alongX ? w : d,
    width: alongX ? d : w,
    cx,
    cz,
    riseM: up ? up.elevationM - (base?.elevationM ?? 0) : 3,
    upFloorId: up?.id ?? null,
  };
}

const clip = (r: Rect, b: Rect): Rect | null => {
  const out: Rect = [Math.max(r[0], b[0]), Math.max(r[1], b[1]), Math.min(r[2], b[2]), Math.min(r[3], b[3])];
  return out[2] - out[0] > 1e-3 && out[3] - out[1] > 1e-3 ? out : null;
};

/** Part of a stair footprint whose head room would reach the slab (the run beyond `s0`). */
export function stairSlabRect(layout: FactoryLayout, e: StructuralElement): Rect {
  const full = geometryBounds(e.geometry);
  const run = stairRun(layout, e);
  if (run.riseM <= HEADROOM_M) return full;
  const s0 = run.length * (1 - HEADROOM_M / run.riseM);
  // distance along the run: s = 0 at the base end, s = length at the top tread (see levels.ts `at`)
  const a = -run.length / 2 + s0;
  const b = run.length / 2;
  const p0 = run.sign * a;
  const p1 = run.sign * b;
  const lo = Math.min(p0, p1);
  const hi = Math.max(p0, p1);
  return run.alongX ? [run.cx + lo, full[1], run.cx + hi, full[3]] : [full[0], run.cz + lo, full[2], run.cz + hi];
}

/** Openings the slab of `floor` needs for shafts rising through it (clipped to the floor footprint). */
export function shaftOpenings(layout: FactoryLayout, floor: Floor): ShaftOpening[] {
  const fm = floorMap(layout);
  const bounds = geometryBounds(floor.footprint);
  const out: ShaftOpening[] = [];
  for (const e of layout.structuralElements ?? []) {
    if (!e.isActive || !e.servesFloorIds.includes(floor.id)) continue;
    const base = fm.get(e.baseFloorId);
    if (!base || base.elevationM >= floor.elevationM) continue;
    let rect: Rect | null = null;
    if (e.kind === 'ELEVATOR') rect = geometryBounds(e.geometry);
    else if (e.kind === 'STAIRS') rect = elementTopFloor(layout, e)?.id === floor.id ? stairSlabRect(layout, e) : geometryBounds(e.geometry);
    if (!rect) continue;
    const clipped = clip(rect, bounds);
    if (clipped) out.push({ elementId: e.id, kind: e.kind, rect: clipped });
  }
  return out;
}

export const pointInRect = (x: number, z: number, r: Rect, eps = 0): boolean => x > r[0] + eps && x < r[2] - eps && z > r[1] + eps && z < r[3] - eps;
