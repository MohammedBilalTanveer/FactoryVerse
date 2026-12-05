/**
 * Pure helpers behind the shared spatial state (floor view, focus room, focus asset).
 * The store (factoryStore.ts) keeps a `SpatialIndex` built from the layout and assets so that actions can be
 * called by the UI, the 3-D scene and the voice layer without them knowing the layout.
 */
import type { Asset, FactoryLayout } from '@/types/contracts';
import type { FloorView } from '@/types/spatial';
import { activeFloors, assetFloorId, isMultiFloor } from '@/scene/utils/floors';

export interface SpatialIndex {
  multi: boolean;
  defaultBuildingId: string | null;
  floors: Record<string, { name: string; buildingId: string; elevationM: number }>;
  spaces: Record<string, { name: string; floorId: string }>;
  /** zone id → space id (voice and legacy callers address rooms by zone id) */
  spaceByZone: Record<string, string>;
  assets: Record<string, { name: string; floorId: string | null; zoneName: string }>;
}

export const EMPTY_INDEX: SpatialIndex = { multi: false, defaultBuildingId: null, floors: {}, spaces: {}, spaceByZone: {}, assets: {} };

export const DEFAULT_FLOOR_VIEW: FloorView = { buildingId: null, floorId: 'ALL', mode: 'NORMAL' };

/** Building with the most active floors (the one the floor controls drive by default). */
export function defaultBuilding(layout: FactoryLayout): string | null {
  const counts = new Map<string, number>();
  for (const f of activeFloors(layout)) counts.set(f.buildingId, (counts.get(f.buildingId) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** zone id → its room: the space backfilled from the zone (`SP_<zone>`) wins, else the first active one. */
function spaceByZone(layout: FactoryLayout): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of layout.spaces ?? []) {
    if (!s.isActive || !s.zoneId) continue;
    if (!(s.zoneId in out) || s.id === `SP_${s.zoneId}`) out[s.zoneId] = s.id;
  }
  return out;
}

export function buildSpatialIndex(layout: FactoryLayout, assets: Asset[]): SpatialIndex {
  const multi = isMultiFloor(layout);
  return {
    multi,
    defaultBuildingId: multi ? defaultBuilding(layout) : null,
    floors: Object.fromEntries(activeFloors(layout).map((f) => [f.id, { name: f.name, buildingId: f.buildingId, elevationM: f.elevationM }])),
    spaces: Object.fromEntries((layout.spaces ?? []).filter((s) => s.isActive).map((s) => [s.id, { name: s.name, floorId: s.floorId }])),
    spaceByZone: spaceByZone(layout),
    assets: Object.fromEntries(assets.map((a) => [a.assetId, { name: a.name, floorId: assetFloorId(a, layout) ?? null, zoneName: a.zoneName }])),
  };
}

/**
 * View after the camera/selection moves to `floorId`. 'ALL' stays 'ALL' (everything is already visible);
 * a single-floor view follows the target, switching building when needed.
 */
export function viewFollowingFloor(index: SpatialIndex, view: FloorView, floorId: string | null | undefined): FloorView {
  if (!index.multi || !floorId || view.floorId === 'ALL') return view;
  const f = index.floors[floorId];
  if (!f || (view.floorId === floorId && view.buildingId === f.buildingId)) return view;
  return { ...view, buildingId: f.buildingId, floorId };
}

/** Hidden floors minus the ones that must be shown for the focus target. */
export function revealFloor(hidden: string[], floorId: string | null | undefined): string[] {
  return floorId && hidden.includes(floorId) ? hidden.filter((h) => h !== floorId) : hidden;
}
