/**
 * Coordinate helpers for the plant frame (docs/ASSET_REGISTRY.md §1).
 * Metres, right-handed, +X east, +Y up, +Z south. Rects are [xMin, zMin, xMax, zMax].
 * This is the ONE place where asset rotations (degrees) are converted to radians.
 */
import type { Asset, FactoryLayout, Rect, Vec3, Zone } from '@/types/contracts';

export type Tuple3 = [number, number, number];

export const DEG2RAD = Math.PI / 180;

export function degToRad(deg: number): number {
  return deg * DEG2RAD;
}

/** Asset rotation (Euler XYZ, degrees) → Euler XYZ in radians. */
export function rotationToEuler(rotation: Vec3): Tuple3 {
  return [degToRad(rotation.x), degToRad(rotation.y), degToRad(rotation.z)];
}

export function vec3ToTuple(v: Vec3): Tuple3 {
  return [v.x, v.y, v.z];
}

export function tupleToVec3(t: readonly number[]): Vec3 {
  return { x: t[0] ?? 0, y: t[1] ?? 0, z: t[2] ?? 0 };
}

export function rectCenter(r: Rect): [number, number] {
  return [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
}

export function rectSize(r: Rect): [number, number] {
  return [r[2] - r[0], r[3] - r[1]];
}

export function rectArea(r: Rect): number {
  const [w, d] = rectSize(r);
  return w * d;
}

export function pointInRect(x: number, z: number, r: Rect, eps = 0): boolean {
  return x >= r[0] - eps && x <= r[2] + eps && z >= r[1] - eps && z <= r[3] + eps;
}

export function expandRect(r: Rect, m: number): Rect {
  return [r[0] - m, r[1] - m, r[2] + m, r[3] + m];
}

export function unionRects(rects: Rect[]): Rect {
  if (rects.length === 0) return [0, 0, 0, 0];
  return rects.reduce<Rect>(
    (acc, r) => [Math.min(acc[0], r[0]), Math.min(acc[1], r[1]), Math.max(acc[2], r[2]), Math.max(acc[3], r[3])],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
}

export function clampToRect(x: number, z: number, r: Rect): [number, number] {
  return [Math.min(r[2], Math.max(r[0], x)), Math.min(r[3], Math.max(r[1], z))];
}

/**
 * Zone containing the plan point (x, z). Shared boundaries resolve to the smallest zone
 * (then the first listed), so the result is deterministic. Returns null outside all zones.
 */
export function zoneIdAtPoint(zones: Pick<Zone, 'id' | 'bounds'>[], x: number, z: number): string | null {
  let best: { id: string; area: number } | null = null;
  for (const zone of zones) {
    if (!pointInRect(x, z, zone.bounds)) continue;
    const area = rectArea(zone.bounds);
    if (!best || area < best.area) best = { id: zone.id, area };
  }
  return best ? best.id : null;
}

/** Union of all building footprints — the area the camera target may roam (plus a margin). */
export function siteBounds(layout: Pick<FactoryLayout, 'buildings'>, margin = 14): Rect {
  return expandRect(unionRects(layout.buildings.map((b) => b.footprint)), margin);
}

/** Building whose footprint contains the point, or null. */
export function buildingAtPoint<T extends { footprint: Rect }>(buildings: T[], x: number, z: number): T | null {
  return buildings.find((b) => pointInRect(x, z, b.footprint)) ?? null;
}

/** Rotate a local (machine-frame) offset by the asset's yaw and translate to plant coordinates. */
export function assetLocalToWorld(asset: Pick<Asset, 'position' | 'rotation'>, local: Tuple3): Tuple3 {
  const yaw = degToRad(asset.rotation.y);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // Three.js rotation about +Y: x' = x cos + z sin, z' = -x sin + z cos
  return [asset.position.x + local[0] * c + local[2] * s, asset.position.y + local[1], asset.position.z - local[0] * s + local[2] * c];
}

/** Plan-view axis-aligned bounds of a rotated asset footprint. */
export function assetFootprintRect(asset: Pick<Asset, 'position' | 'rotation' | 'footprint'>, margin = 0): Rect {
  const hw = asset.footprint.width / 2 + margin;
  const hd = asset.footprint.depth / 2 + margin;
  const corners: Tuple3[] = [
    [-hw, 0, -hd],
    [hw, 0, -hd],
    [hw, 0, hd],
    [-hw, 0, hd],
  ];
  const pts = corners.map((c) => assetLocalToWorld(asset, c));
  return [
    Math.min(...pts.map((p) => p[0])),
    Math.min(...pts.map((p) => p[2])),
    Math.max(...pts.map((p) => p[0])),
    Math.max(...pts.map((p) => p[2])),
  ];
}

export function distance2D(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az);
}

/** Point along a wall segment at distance `d` from its start. */
export function pointAlongSegment(from: [number, number], to: [number, number], d: number): [number, number] {
  const len = distance2D(from[0], from[1], to[0], to[1]);
  if (len === 0) return [from[0], from[1]];
  const t = d / len;
  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
}

/** Smooth easing used by every camera transition. */
export function easeInOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - x, 3);
}
