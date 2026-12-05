import type {
  AssetPlacement,
  EquipmentTypeInfo,
  Floor,
  Geometry,
  LayoutDraft,
  RectGeometry,
  Space,
  StructuralElement,
  WallSegment,
} from '@/types/contracts';

export type DraftDoc = LayoutDraft['draft'];

export type ObjectType = 'space' | 'asset' | 'wall' | 'element' | 'floor' | 'building' | 'zone' | 'node' | 'edge';
export interface Ref {
  type: ObjectType;
  id: string;
}
export const refKey = (r: Ref) => `${r.type}:${r.id}`;
export const sameRef = (a: Ref, b: Ref) => a.type === b.type && a.id === b.id;

export const GRID_M = 0.5;
export const NUDGE_BIG_M = 1;
export const ROTATE_STEP_DEG = 15;
export const MIN_SIZE_M = 0.5;

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export function isRectGeom(g: Geometry): g is RectGeometry {
  return g.kind === 'RECT';
}
export function rectOf(g: Geometry): Rect {
  if (isRectGeom(g)) return { x0: g.x0, z0: g.z0, x1: g.x1, z1: g.z1 };
  const xs = g.points.map((p) => p[0]);
  const zs = g.points.map((p) => p[1]);
  return { x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs) };
}
export const toGeom = (r: Rect): RectGeometry => ({ kind: 'RECT', x0: r.x0, z0: r.z0, x1: r.x1, z1: r.z1 });
export const normRect = (r: Rect): Rect => ({
  x0: Math.min(r.x0, r.x1),
  z0: Math.min(r.z0, r.z1),
  x1: Math.max(r.x0, r.x1),
  z1: Math.max(r.z0, r.z1),
});
export const areaOf = (r: Rect) => Math.round((r.x1 - r.x0) * (r.z1 - r.z0) * 100) / 100;

export function newId(prefix: string, existing: Iterable<string>): string {
  const taken = new Set(existing);
  let n = taken.size + 1;
  let id = `${prefix}_${n}`;
  while (taken.has(id)) id = `${prefix}_${++n}`;
  return id;
}

/** Suggest an asset tag matching ^[A-Z]{2,5}-[A-Z]?\d{2,3}$ that is not taken. */
export function suggestTag(equipmentType: string, existing: Iterable<string>): string {
  const taken = new Set(existing);
  const prefix = (equipmentType.split('_')[0] || 'EQ').replace(/[^A-Z]/g, '').slice(0, 5).padEnd(2, 'X');
  for (let n = 1; n < 1000; n++) {
    const tag = `${prefix}-${String(n).padStart(2, '0')}`;
    if (!taken.has(tag)) return tag;
  }
  return `${prefix}-999`;
}

export const floorsOf = (doc: DraftDoc, buildingId: string | null): Floor[] =>
  (doc.floors ?? []).filter((f) => !buildingId || f.buildingId === buildingId).sort((a, b) => a.floorNumber - b.floorNumber);
export const spacesOn = (doc: DraftDoc, floorId: string): Space[] => (doc.spaces ?? []).filter((s) => s.floorId === floorId);
export const assetsOn = (doc: DraftDoc, floorId: string): AssetPlacement[] => doc.assetPlacements.filter((a) => a.floorId === floorId);
export const wallsOn = (doc: DraftDoc, floorId: string): WallSegment[] =>
  [...doc.walls.exterior, ...doc.walls.interior].filter((w) => w.floorId === floorId);
export const elementsOn = (doc: DraftDoc, floorId: string): StructuralElement[] =>
  (doc.structuralElements ?? []).filter((e) => e.servesFloorIds.includes(floorId) || e.baseFloorId === floorId);

/** Axis-aligned bounds of an asset's footprint after Y rotation. */
export function assetBounds(a: AssetPlacement): Rect {
  const rad = (a.rotationYDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const hw = (a.footprint.width * c + a.footprint.depth * s) / 2;
  const hd = (a.footprint.width * s + a.footprint.depth * c) / 2;
  return { x0: a.position.x - hw, z0: a.position.z - hd, x1: a.position.x + hw, z1: a.position.z + hd };
}
const EPS = 0.01;
export const rectContains = (outer: Rect, inner: Rect, eps = EPS) =>
  inner.x0 >= outer.x0 - eps && inner.z0 >= outer.z0 - eps && inner.x1 <= outer.x1 + eps && inner.z1 <= outer.z1 + eps;
export const pointInRect = (r: Rect, x: number, z: number) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;

/** Active machines in a space that would fall (partly) outside `next`. */
export function assetsOutside(doc: DraftDoc, spaceId: string, next: Rect): AssetPlacement[] {
  return doc.assetPlacements.filter((a) => a.spaceId === spaceId && a.lifecycleStatus !== 'RETIRED' && !rectContains(next, assetBounds(a)));
}

export function spaceAt(doc: DraftDoc, floorId: string, x: number, z: number): Space | undefined {
  return spacesOn(doc, floorId)
    .filter((s) => s.isActive && pointInRect(rectOf(s.geometry), x, z))
    .sort((a, b) => a.areaSqM - b.areaSqM)[0];
}

export const snap = (v: number, grid = GRID_M) => Math.round(v / grid) * grid;
export const round2 = (v: number) => Math.round(v * 100) / 100;

export interface Guide {
  axis: 'x' | 'z';
  at: number;
}
/** Snap a moving rect's edges to neighbouring edges within `tol`; returns the shift and the guides hit. */
export function alignRect(moving: Rect, others: Rect[], tol = 0.3): { dx: number; dz: number; guides: Guide[] } {
  let dx = 0;
  let dz = 0;
  let bx = tol;
  let bz = tol;
  const guides: Guide[] = [];
  for (const o of others) {
    for (const m of [moving.x0, moving.x1]) for (const t of [o.x0, o.x1]) if (Math.abs(t - m) < bx) { bx = Math.abs(t - m); dx = t - m; }
    for (const m of [moving.z0, moving.z1]) for (const t of [o.z0, o.z1]) if (Math.abs(t - m) < bz) { bz = Math.abs(t - m); dz = t - m; }
  }
  if (bx < tol) {
    const shifted = [moving.x0 + dx, moving.x1 + dx];
    for (const o of others) for (const t of [o.x0, o.x1]) if (shifted.some((m) => Math.abs(m - t) < 1e-6)) guides.push({ axis: 'x', at: t });
  }
  if (bz < tol) {
    const shifted = [moving.z0 + dz, moving.z1 + dz];
    for (const o of others) for (const t of [o.z0, o.z1]) if (shifted.some((m) => Math.abs(m - t) < 1e-6)) guides.push({ axis: 'z', at: t });
  }
  return { dx, dz, guides };
}

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export function resizeRect(r: Rect, handle: Handle, px: number, pz: number, min = MIN_SIZE_M): Rect {
  const n = { ...r };
  if (handle.includes('w')) n.x0 = Math.min(px, r.x1 - min);
  if (handle.includes('e')) n.x1 = Math.max(px, r.x0 + min);
  if (handle.includes('n')) n.z0 = Math.min(pz, r.z1 - min);
  if (handle.includes('s')) n.z1 = Math.max(pz, r.z0 + min);
  return n;
}

export const wallLength = (w: WallSegment) => Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);

export function equipmentDefaults(types: EquipmentTypeInfo[], code: string) {
  return types.find((t) => t.code === code);
}

export interface DraftDiff {
  collection: string;
  added: string[];
  removed: string[];
  changed: string[];
}
/** Compare two documents by stable ids (used by the conflict dialog). */
export function diffDocs(mine: DraftDoc, theirs: DraftDoc): DraftDiff[] {
  const cols: [string, (d: DraftDoc) => { id: string }[]][] = [
    ['Buildings', (d) => d.buildings],
    ['Floors', (d) => d.floors ?? []],
    ['Spaces', (d) => d.spaces ?? []],
    ['Walls', (d) => [...d.walls.exterior, ...d.walls.interior]],
    ['Structure', (d) => d.structuralElements ?? []],
    ['Machines', (d) => d.assetPlacements.map((a) => ({ ...a, id: a.assetId }))],
  ];
  const out: DraftDiff[] = [];
  for (const [collection, get] of cols) {
    const a = new Map(get(mine).map((o) => [o.id, JSON.stringify(o)]));
    const b = new Map(get(theirs).map((o) => [o.id, JSON.stringify(o)]));
    const added = [...a.keys()].filter((k) => !b.has(k));
    const removed = [...b.keys()].filter((k) => !a.has(k));
    const changed = [...a.keys()].filter((k) => b.has(k) && a.get(k) !== b.get(k));
    if (added.length || removed.length || changed.length) out.push({ collection, added, removed, changed });
  }
  return out;
}

/** Active spaces of a floor that contain the point (smallest first). */
export function spacesAt(doc: DraftDoc, floorId: string, x: number, z: number): Space[] {
  return spacesOn(doc, floorId)
    .filter((s) => s.isActive && pointInRect(rectOf(s.geometry), x, z))
    .sort((a, b) => a.areaSqM - b.areaSqM);
}

export type PlacementResolution =
  | { kind: 'one'; space: Space }
  | { kind: 'none' }
  | { kind: 'many'; spaces: Space[] };

/** Which space a machine centre stands in, never guessing between several (spaces that may overlap). */
export function resolvePlacement(doc: DraftDoc, a: AssetPlacement): PlacementResolution {
  const hits = spacesAt(doc, a.floorId, a.position.x, a.position.z);
  if (hits.length === 0) return { kind: 'none' };
  if (hits.length === 1) return { kind: 'one', space: hits[0] };
  const own = hits.find((s) => s.id === a.spaceId);
  return own ? { kind: 'one', space: own } : { kind: 'many', spaces: hits };
}
