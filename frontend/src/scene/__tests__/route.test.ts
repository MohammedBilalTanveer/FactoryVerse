import { describe, expect, it } from 'vitest';
import { buildRoutePath, chevronsAlongPath, dedupePoints, polylineLength, samplePath, yawFromDirection } from '../utils/route';

const L = [
  { x: 0, y: 0, z: 0 },
  { x: 10, y: 0, z: 0 },
  { x: 10, y: 0, z: -10 },
];

describe('route geometry', () => {
  it('removes consecutive duplicates', () => {
    expect(dedupePoints([L[0], { ...L[0] }, L[1]])).toHaveLength(2);
  });

  it('lifts points to the requested height and rounds corners inside the corridor', () => {
    const p = buildRoutePath(L, 3.2, 1.5);
    expect(p.points.every((q) => q.y === 3.2)).toBe(true);
    expect(p.points[0]).toMatchObject({ x: 0, z: 0 });
    expect(p.points[p.points.length - 1]).toMatchObject({ x: 10, z: -10 });
    expect(p.length).toBeLessThan(polylineLength(L));
    expect(p.length).toBeGreaterThan(polylineLength(L) - 1.5);
    expect(Math.max(...p.points.map((q) => q.x))).toBeLessThanOrEqual(10 + 1e-9);
    expect(Math.min(...p.points.map((q) => q.z))).toBeGreaterThanOrEqual(-10 - 1e-9);
  });

  it('samples by arc length with clamping and unit tangents', () => {
    const p = buildRoutePath(L, 0, 0);
    const s = samplePath(p, 5);
    expect(s.position.x).toBeCloseTo(5);
    expect(s.tangent.x).toBeCloseTo(1);
    const end = samplePath(p, 999);
    expect(end.position).toMatchObject({ x: 10, z: -10 });
    expect(Math.hypot(end.tangent.x, end.tangent.z)).toBeCloseTo(1);
    expect(samplePath(p, -5).position).toMatchObject({ x: 0, z: 0 });
  });

  it('places chevrons at regular spacing facing the travel direction', () => {
    const p = buildRoutePath([L[0], L[1]], 0.05, 0);
    const c = chevronsAlongPath(p, 2, 0, 0.5);
    expect(c.length).toBe(5);
    expect(c[1].s - c[0].s).toBeCloseTo(2);
    expect(c[0].yaw).toBeCloseTo(yawFromDirection(1, 0));
    expect(c.every((q) => q.y === 0.05)).toBe(true);
  });

  it('handles degenerate routes', () => {
    expect(buildRoutePath([], 1).length).toBe(0);
    const one = buildRoutePath([L[0]], 1);
    expect(one.points).toHaveLength(1);
    expect(chevronsAlongPath(one)).toHaveLength(0);
  });
});
