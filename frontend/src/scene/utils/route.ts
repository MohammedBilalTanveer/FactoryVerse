/**
 * Route geometry: turns NavRoute.points (polyline on the floor) into a smooth, arc-length
 * parameterised path used for the floor guide line, the direction chevrons and the guided camera.
 * Pure maths (no rendering) so it is unit-testable.
 */
import type { Vec3 } from '@/types/contracts';

export interface P3 {
  x: number;
  y: number;
  z: number;
}

export interface RoutePath {
  points: P3[];
  /** cumulative arc length at each point (same length as points) */
  cumulative: number[];
  length: number;
}

export interface PathSample {
  position: P3;
  /** unit tangent in the XZ plane (y = 0) */
  tangent: P3;
}

const EPS = 1e-6;

/** Remove consecutive duplicates (within 1 cm) — routes often repeat the start node. */
export function dedupePoints(points: Vec3[], tol = 0.01): P3[] {
  const out: P3[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z) > tol) out.push({ x: p.x, y: p.y, z: p.z });
  }
  return out;
}

/**
 * Round the polyline's corners with quadratic Bézier fillets of radius ≤ `cornerRadius`
 * (never more than 45 % of the adjacent segment) and lift every point to `height`.
 * The result never leaves the corridor described by the original segments by more than the fillet,
 * so a path along nav nodes stays clear of walls.
 */
export function buildRoutePath(points: Vec3[], height = 0, cornerRadius = 1.5, samplesPerCorner = 8): RoutePath {
  const src = dedupePoints(points).map((p) => ({ x: p.x, y: height, z: p.z }));
  const out: P3[] = [];
  if (src.length === 0) return { points: [], cumulative: [], length: 0 };
  out.push(src[0]);
  for (let i = 1; i < src.length - 1; i++) {
    const a = src[i - 1];
    const b = src[i];
    const c = src[i + 1];
    const lab = Math.hypot(b.x - a.x, b.z - a.z);
    const lbc = Math.hypot(c.x - b.x, c.z - b.z);
    const r = Math.min(cornerRadius, lab * 0.45, lbc * 0.45);
    if (r < 0.05) {
      out.push(b);
      continue;
    }
    const p0 = { x: b.x + ((a.x - b.x) / lab) * r, y: height, z: b.z + ((a.z - b.z) / lab) * r };
    const p2 = { x: b.x + ((c.x - b.x) / lbc) * r, y: height, z: b.z + ((c.z - b.z) / lbc) * r };
    for (let s = 0; s <= samplesPerCorner; s++) {
      const t = s / samplesPerCorner;
      const u = 1 - t;
      out.push({
        x: u * u * p0.x + 2 * u * t * b.x + t * t * p2.x,
        y: height,
        z: u * u * p0.z + 2 * u * t * b.z + t * t * p2.z,
      });
    }
  }
  if (src.length > 1) out.push(src[src.length - 1]);
  return withCumulative(dedupePoints(out, 1e-4));
}

export function withCumulative(points: P3[]): RoutePath {
  const cumulative: number[] = [];
  let acc = 0;
  for (let i = 0; i < points.length; i++) {
    if (i > 0) acc += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y, points[i].z - points[i - 1].z);
    cumulative.push(acc);
  }
  return { points, cumulative, length: acc };
}

/** Sample the path at arc length `s` (clamped). */
export function samplePath(path: RoutePath, s: number): PathSample {
  const n = path.points.length;
  if (n === 0) return { position: { x: 0, y: 0, z: 0 }, tangent: { x: 0, y: 0, z: -1 } };
  if (n === 1) return { position: { ...path.points[0] }, tangent: { x: 0, y: 0, z: -1 } };
  const d = Math.min(path.length, Math.max(0, s));
  // binary search for the segment
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (path.cumulative[mid] <= d) lo = mid;
    else hi = mid;
  }
  const a = path.points[lo];
  const b = path.points[hi];
  const segLen = path.cumulative[hi] - path.cumulative[lo];
  const t = segLen > EPS ? (d - path.cumulative[lo]) / segLen : 0;
  const tx = b.x - a.x;
  const tz = b.z - a.z;
  const tl = Math.hypot(tx, tz) || 1;
  return {
    position: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t },
    tangent: { x: tx / tl, y: 0, z: tz / tl },
  };
}

export interface Chevron {
  x: number;
  y: number;
  z: number;
  /** yaw (radians) so that a chevron pointing along local −Z faces the travel direction */
  yaw: number;
  s: number;
}

/** Chevrons every `spacing` metres, offset by `phase` (animated), skipping the very ends. */
export function chevronsAlongPath(path: RoutePath, spacing = 2.5, phase = 0, margin = 0.8): Chevron[] {
  const out: Chevron[] = [];
  if (path.length <= margin * 2 || spacing <= 0) return out;
  const start = margin + (((phase % spacing) + spacing) % spacing);
  for (let s = start; s < path.length - margin; s += spacing) {
    const { position, tangent } = samplePath(path, s);
    out.push({ ...position, yaw: Math.atan2(-tangent.x, -tangent.z), s });
  }
  return out;
}

/** Yaw (radians, Three.js convention: rotation about +Y, forward = −Z) for a direction vector. */
export function yawFromDirection(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

/** Total polyline length of raw route points (for display / sanity checks). */
export function polylineLength(points: Vec3[]): number {
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    acc += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y, points[i].z - points[i - 1].z);
  }
  return acc;
}
