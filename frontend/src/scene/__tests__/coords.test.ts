import { describe, expect, it } from 'vitest';
import layoutJson from '@seed/factory_layout.json';
import {
  assetFootprintRect,
  assetLocalToWorld,
  clampToRect,
  degToRad,
  easeInOutCubic,
  pointAlongSegment,
  rotationToEuler,
  siteBounds,
  zoneIdAtPoint,
} from '../utils/coords';
import type { Rect } from '@/types/contracts';

const zones = (layoutJson.zones as { id: string; bounds: number[] }[]).map((z) => ({ id: z.id, bounds: z.bounds as Rect }));

describe('coords', () => {
  it('converts degrees to radians in one place', () => {
    expect(degToRad(180)).toBeCloseTo(Math.PI);
    expect(rotationToEuler({ x: 0, y: 90, z: -45 })).toEqual([0, Math.PI / 2, -Math.PI / 4]);
  });

  it('rotates local offsets by the asset yaw (180° flips the operator side)', () => {
    const asset = { position: { x: 35, y: 0, z: 20 }, rotation: { x: 0, y: 180, z: 0 } };
    const p = assetLocalToWorld(asset, [1, 0, 2]);
    expect(p[0]).toBeCloseTo(34);
    expect(p[2]).toBeCloseTo(18);
    const q = assetLocalToWorld({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 90, z: 0 } }, [1, 0, 0]);
    expect(q[0]).toBeCloseTo(0);
    expect(q[2]).toBeCloseTo(-1);
  });

  it('computes rotated footprint bounds', () => {
    const r = assetFootprintRect({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 90, z: 0 }, footprint: { width: 4, depth: 2, height: 1 } });
    expect(r[0]).toBeCloseTo(-1);
    expect(r[2]).toBeCloseTo(1);
    expect(r[1]).toBeCloseTo(-2);
    expect(r[3]).toBeCloseTo(2);
  });

  it('clamps, interpolates along walls and eases', () => {
    expect(clampToRect(100, -100, [-48, -30, 48, 30])).toEqual([48, -30]);
    expect(pointAlongSegment([-48, -30], [-48, 30], 35)).toEqual([-48, 5]);
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
  });

  it('derives site bounds from building footprints', () => {
    const buildings = layoutJson.buildings.map((x) => ({ footprint: x.footprint as Rect }));
    expect(siteBounds({ buildings } as never, 0)).toEqual([-48, -30, 66, 30]);
  });
});

describe('zoneIdAtPoint', () => {
  it('finds the zone of every asset position in the seed layout', () => {
    expect(zoneIdAtPoint(zones, -38, -18)).toBe('MACHINING_HALL');
    expect(zoneIdAtPoint(zones, 2, -20)).toBe('ASSEMBLY_HALL');
    expect(zoneIdAtPoint(zones, 39, -17)).toBe('WELDING_FABRICATION');
    expect(zoneIdAtPoint(zones, 59, -22)).toBe('UTILITIES_BUILDING');
    expect(zoneIdAtPoint(zones, 35, 20)).toBe('PACKAGING_DISPATCH');
    expect(zoneIdAtPoint(zones, -37, 20)).toBe('QUALITY_INSPECTION');
    expect(zoneIdAtPoint(zones, 8, 19)).toBe('SPARE_PARTS_WAREHOUSE');
    expect(zoneIdAtPoint(zones, 0, 5)).toBe('CENTRAL_AISLE');
  });

  it('returns null outside every zone (yard, entrance)', () => {
    expect(zoneIdAtPoint(zones, -54, 5)).toBeNull();
    expect(zoneIdAtPoint(zones, 59, 5)).toBeNull();
  });

  it('resolves shared boundaries deterministically to the smaller zone', () => {
    // Machining Hall 40×32 = 1280 m², Assembly Hall 38×32 = 1216 m² → Assembly wins on x = −8
    expect(zoneIdAtPoint(zones, -8, -10)).toBe('ASSEMBLY_HALL');
    // z = 2 boundary between Machining Hall and the Central Aisle → the aisle (smaller)
    expect(zoneIdAtPoint(zones, -30, 2)).toBe('CENTRAL_AISLE');
  });
});
