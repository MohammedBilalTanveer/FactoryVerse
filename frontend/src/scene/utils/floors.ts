/**
 * Multi-floor helpers (pure, unit-tested): floor elevation / exploded offsets, visibility rules,
 * route splitting per floor, camera presets and id-based reconciliation hashes.
 * Without `layout.floors` every helper degrades to the single-floor behaviour.
 */
import type { Asset, FactoryLayout, Floor, Geometry, NavEdgeType, NavRoute, Rect, Space, Vec3, WallSegment } from '@/types/contracts';
import type { FloorView, FloorViewMode, RenderQuality } from '@/types/spatial';

export const EXPLODE_GAP_M = 7;
/** vertical camera move between floors (spec: < 1.5 s) */
export const VERTICAL_MOVE_S = 1.2;

export const isMultiFloor = (l: Pick<FactoryLayout, 'floors'>): boolean => !!l.floors && l.floors.length > 0;
export const isLegacyFloor = (f: Floor): boolean => f.elevationM === 0;

export function activeFloors(l: Pick<FactoryLayout, 'floors'>): Floor[] {
  return (l.floors ?? []).filter((f) => f.isActive).sort((a, b) => a.elevationM - b.elevationM || a.displayOrder - b.displayOrder);
}
export function floorMap(l: Pick<FactoryLayout, 'floors'>): Map<string, Floor> {
  return new Map((l.floors ?? []).map((f) => [f.id, f]));
}

export function geometryBounds(g: Geometry): Rect {
  if (g.kind === 'RECT') return [Math.min(g.x0, g.x1), Math.min(g.z0, g.z1), Math.max(g.x0, g.x1), Math.max(g.z0, g.z1)];
  const xs = g.points.map((p) => p[0]);
  const zs = g.points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
}

/** Extra vertical offset of a floor in EXPLODED mode (ground = 0). */
export function explodeOffset(f: Pick<Floor, 'floorNumber'>, mode: FloorViewMode | undefined): number {
  return mode === 'EXPLODED' ? f.floorNumber * EXPLODE_GAP_M : 0;
}
export function floorBaseY(f: Floor, mode?: FloorViewMode): number {
  return f.elevationM + explodeOffset(f, mode);
}

/** Layout with only the walls the legacy (ground, elevation 0) builder should draw. */
export function legacyLayout(layout: FactoryLayout): FactoryLayout {
  if (!isMultiFloor(layout)) return layout;
  const fm = floorMap(layout);
  const keep = (w: WallSegment) => {
    if (!w.floorId) return true;
    const f = fm.get(w.floorId);
    return !f || isLegacyFloor(f);
  };
  return { ...layout, walls: { exterior: layout.walls.exterior.filter(keep), interior: layout.walls.interior.filter(keep) } };
}

export function floorWalls(layout: FactoryLayout, floorId: string): WallSegment[] {
  return [...layout.walls.exterior, ...layout.walls.interior].filter((w) => w.floorId === floorId);
}

/** Space finishes are drawn for upper floors and for ground spaces that differ from their zone rect. */
export function spaceNeedsFinish(space: Space, layout: FactoryLayout): boolean {
  const f = floorMap(layout).get(space.floorId);
  if (!f) return false;
  if (!isLegacyFloor(f)) return true;
  const z = layout.zones.find((zz) => zz.id === space.zoneId);
  if (!z) return true;
  const b = geometryBounds(space.geometry);
  return space.geometry.kind !== 'RECT' || b.some((v, i) => Math.abs(v - z.bounds[i]) > 0.01);
}

/**
 * Floors that are drawn. A floor selected in a building shows that floor and the ones below it
 * (EXPLODED shows all); other buildings are unaffected. `hidden` always wins; `reveal` (floor of the
 * selected asset) overrides only the view-mode hiding.
 */
export function visibleFloorIds(layout: FactoryLayout, view?: FloorView, hidden: string[] = [], reveal?: string | null): Set<string> {
  const hid = new Set(hidden);
  const floors = activeFloors(layout);
  const sel = view && view.floorId !== 'ALL' ? floors.find((f) => f.id === view.floorId) : undefined;
  const out = new Set<string>();
  for (const f of floors) {
    if (hid.has(f.id)) continue;
    let show = true;
    if (sel && view!.mode !== 'EXPLODED' && f.buildingId === sel.buildingId) show = f.elevationM <= sel.elevationM;
    if (show) out.add(f.id);
  }
  if (reveal && !hid.has(reveal) && floors.some((f) => f.id === reveal)) out.add(reveal);
  return out;
}

/** Non-selected floors (while one is selected) and the `low` quality tier render at low detail. */
export function floorDetail(f: Floor, view: FloorView | undefined, quality: RenderQuality): 'high' | 'low' {
  if (quality === 'low') return 'low';
  if (view && view.floorId !== 'ALL' && view.floorId !== f.id) return 'low';
  return 'high';
}

/** Floor containing plan point (x,z) at height y (highest floor whose elevation <= y + 0.6). */
export function floorAtPoint(layout: FactoryLayout, x: number, y: number, z: number): Floor | undefined {
  let best: Floor | undefined;
  for (const f of activeFloors(layout)) {
    const b = geometryBounds(f.footprint);
    if (x < b[0] || x > b[2] || z < b[1] || z > b[3]) continue;
    if (f.elevationM <= y + 0.6 && (!best || f.elevationM > best.elevationM)) best = f;
  }
  return best;
}

export function assetFloorId(asset: Pick<Asset, 'floorId' | 'position'>, layout: FactoryLayout): string | undefined {
  if (!isMultiFloor(layout)) return undefined;
  return asset.floorId ?? floorAtPoint(layout, asset.position.x, asset.position.y, asset.position.z)?.id;
}

// ───────────── route splitting ─────────────
export interface RouteLeg {
  index: number;
  kind: NavEdgeType;
  vertical: boolean;
  /** floor of a horizontal leg (null = unknown / legacy) */
  floorId: string | null;
  fromFloorId?: string;
  toFloorId?: string;
  label?: string;
  points: Vec3[];
}

const isVertical = (k: NavEdgeType | undefined) => k === 'STAIRS' || k === 'ELEVATOR';

/** Split a route into per-floor legs and vertical (stairs / lift) legs. Single leg without v2 data. */
export function splitRoute(route: NavRoute, layout: FactoryLayout): RouteLeg[] {
  if (route.segments?.length) {
    return route.segments.map((s, i) => ({
      index: i,
      kind: s.kind,
      vertical: isVertical(s.kind) || (!!s.fromFloorId && !!s.toFloorId && s.fromFloorId !== s.toFloorId),
      floorId: s.floorId ?? s.fromFloorId ?? null,
      fromFloorId: s.fromFloorId,
      toFloorId: s.toFloorId,
      label: s.label ?? s.instruction,
      points: s.points,
    }));
  }
  if (!isMultiFloor(layout) || route.points.length < 2) {
    return [{ index: 0, kind: 'WALK', vertical: false, floorId: null, points: route.points }];
  }
  const fm = floorMap(layout);
  const nodes = new Map(layout.navNodes.map((n) => [n.id, n]));
  const byNode = route.nodeIds.length === route.points.length;
  const floorOf = (i: number): Floor | undefined => {
    const p = route.points[i];
    const nf = byNode ? nodes.get(route.nodeIds[i])?.floorId : undefined;
    return (nf ? fm.get(nf) : undefined) ?? floorAtPoint(layout, p.x, p.y, p.z);
  };
  const legs: RouteLeg[] = [];
  let cur: Floor | undefined = floorOf(0);
  let pts: Vec3[] = [route.points[0]];
  for (let i = 1; i < route.points.length; i++) {
    const f = floorOf(i) ?? cur;
    if (cur && f && Math.abs(f.elevationM - cur.elevationM) > 0.5) {
      legs.push({ index: legs.length, kind: 'WALK', vertical: false, floorId: cur.id, points: pts });
      const edge = byNode
        ? layout.navEdges.find((e) => (e.from === route.nodeIds[i - 1] && e.to === route.nodeIds[i]) || (e.to === route.nodeIds[i - 1] && e.from === route.nodeIds[i]))
        : undefined;
      const kind: NavEdgeType = isVertical(edge?.type) ? edge!.type! : 'STAIRS';
      legs.push({ index: legs.length, kind, vertical: true, floorId: null, fromFloorId: cur.id, toFloorId: f.id, points: [route.points[i - 1], route.points[i]] });
      cur = f;
      pts = [route.points[i]];
    } else {
      pts.push(route.points[i]);
      cur = cur ?? f;
    }
  }
  legs.push({ index: legs.length, kind: 'WALK', vertical: false, floorId: cur?.id ?? null, points: pts });
  return legs;
}

export function legPointsAt(leg: RouteLeg, yOffset: number): Vec3[] {
  return leg.points.map((p) => ({ x: p.x, y: p.y + yOffset, z: p.z }));
}

// ───────────── camera presets ─────────────
export interface CamPose {
  position: [number, number, number];
  target: [number, number, number];
}
function rectPose(b: Rect, y: number, pad: number): CamPose {
  const cx = (b[0] + b[2]) / 2;
  const cz = (b[1] + b[3]) / 2;
  const dist = Math.max(b[2] - b[0], b[3] - b[1]) * 0.9 + pad;
  return { position: [cx - dist * 0.12, y + dist * 0.75, cz + dist * 0.8], target: [cx, y + 0.5, cz] };
}
/** Camera preset for a single floor (null for 'ALL' / unknown floor → use layout overview). */
export function floorCameraPreset(layout: FactoryLayout, floorId: string, mode?: FloorViewMode): CamPose | null {
  const f = floorMap(layout).get(floorId);
  return f ? rectPose(geometryBounds(f.footprint), floorBaseY(f, mode), 14) : null;
}
/** Eye height used when walking a floor. */
export const FLOOR_EYE_M = 3.4;

/**
 * Walk-through pose on a floor: eye height above THAT floor's slab (never the ground), looking at the floor's
 * centre. Used when Explore starts, or the selected floor changes while exploring.
 */
export function exploreFloorPose(layout: FactoryLayout, floorId: string, mode?: FloorViewMode): CamPose | null {
  const f = floorMap(layout).get(floorId);
  if (!f) return null;
  const b = geometryBounds(f.footprint);
  const cx = (b[0] + b[2]) / 2;
  const cz = (b[1] + b[3]) / 2;
  const base = floorBaseY(f, mode);
  const depth = Math.max(8, (b[3] - b[1]) * 0.42);
  return { position: [cx - 4, base + FLOOR_EYE_M, cz + depth], target: [cx, base + 1.4, cz] };
}

/**
 * Vertical band a free camera must stay inside while one floor is selected: above its slab and below the next
 * floor's slab (or the roof line for the top floor). Null for 'ALL' / unknown floor / exploded stacks.
 */
export function floorBand(layout: FactoryLayout, floorId: string, mode?: FloorViewMode): { minY: number; maxY: number } | null {
  const f = floorMap(layout).get(floorId);
  if (!f || mode === 'EXPLODED') return null;
  const above = activeFloors(layout)
    .filter((x) => x.buildingId === f.buildingId && x.elevationM > f.elevationM)
    .map((x) => x.elevationM)[0];
  const eave = layout.buildings.find((x) => x.id === f.buildingId)?.eaveHeight ?? f.elevationM + 9;
  return { minY: f.elevationM + 0.5, maxY: (above ?? Math.max(eave, f.elevationM + 4)) - 0.4 };
}
export function spaceCameraPreset(layout: FactoryLayout, spaceId: string, mode?: FloorViewMode): CamPose | null {
  const s = layout.spaces?.find((x) => x.id === spaceId);
  const f = s && floorMap(layout).get(s.floorId);
  return s && f ? rectPose(geometryBounds(s.geometry), floorBaseY(f, mode), 6) : null;
}

// ───────────── reconciliation by stable ids ─────────────
export function floorContentHash(layout: FactoryLayout, floorId: string, detail: 'high' | 'low'): string {
  const fm = floorMap(layout);
  const f = fm.get(floorId);
  const structural = (layout.structuralElements ?? [])
    .filter((e) => e.isActive && e.baseFloorId === floorId)
    .map((e) => [e, e.servesFloorIds.map((id) => fm.get(id)?.elevationM)]);
  const spaces = (layout.spaces ?? []).filter((s) => s.floorId === floorId && s.isActive);
  // shafts rising from below cut this floor's slab, so they are part of its content
  const incoming = (layout.structuralElements ?? [])
    .filter((e) => e.isActive && e.baseFloorId !== floorId && e.servesFloorIds.includes(floorId))
    .map((e) => [e, e.servesFloorIds.map((id) => fm.get(id)?.elevationM), fm.get(e.baseFloorId)?.elevationM, layout.navNodes.filter((n) => e.endpoints.some((p) => p.navNodeId === n.id)).map((n) => n.position)]);
  return JSON.stringify([detail, f, floorWalls(layout, floorId), spaces, structural, incoming]);
}
export interface IdDiff {
  added: string[];
  removed: string[];
  changed: string[];
  unchanged: string[];
}
export function diffById(prev: Map<string, string>, next: Map<string, string>): IdDiff {
  const d: IdDiff = { added: [], removed: [], changed: [], unchanged: [] };
  for (const [id, h] of next) {
    if (!prev.has(id)) d.added.push(id);
    else if (prev.get(id) !== h) d.changed.push(id);
    else d.unchanged.push(id);
  }
  for (const id of prev.keys()) if (!next.has(id)) d.removed.push(id);
  return d;
}

/**
 * The legacy builder draws one merged shell (ground walls, roof, ground props) for elevation-0 floors.
 * It is shown unless every legacy floor of the layout is hidden; layouts without floors, or without an
 * elevation-0 floor, keep the shell (backward compatible).
 */
export function legacyShellVisible(layout: Pick<FactoryLayout, 'floors'>, visible: Set<string>): boolean {
  if (!isMultiFloor(layout)) return true;
  const ground = activeFloors(layout).filter(isLegacyFloor);
  return ground.length === 0 || ground.some((f) => visible.has(f.id));
}

/** Buildings whose ground (elevation 0) floors are all hidden: their roof and upper shell go with them. */
export function buildingsWithHiddenGround(layout: Pick<FactoryLayout, 'floors'>, visible: Set<string>): Set<string> {
  const out = new Set<string>();
  if (!isMultiFloor(layout)) return out;
  const byBuilding = new Map<string, Floor[]>();
  for (const f of activeFloors(layout).filter(isLegacyFloor)) byBuilding.set(f.buildingId, [...(byBuilding.get(f.buildingId) ?? []), f]);
  for (const [b, fs] of byBuilding) if (!fs.some((f) => visible.has(f.id))) out.add(b);
  return out;
}
