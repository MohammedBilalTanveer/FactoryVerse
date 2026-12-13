import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { multiFloorAssets, multiFloorLayout, FIRST_FLOOR_ID } from '@/test/fixtures.multifloor';
import { plateGeometry } from '../architecture/levels';
import { floorContentHash, legacyShellVisible, visibleFloorIds } from '../utils/floors';
import { HEADROOM_M, pointInRect, shaftOpenings, stairRun } from '../utils/shafts';
import { labelOccludedBySlab, placeLabel, selectVisibleLabels } from '../utils/labels';
import { seedAssets, seedLayout } from '../dev/adapter';

const layout = multiFloorLayout(multiFloorAssets());
const f1 = layout.floors!.find((f) => f.id === FIRST_FLOOR_ID)!;
const stair = layout.structuralElements!.find((e) => e.id === 'STAIR_A')!;

function topFaceTriangles(geo: THREE.BufferGeometry) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.getAttribute('position');
  const tris: { cx: number; cz: number; area: number }[] = [];
  let maxY = -Infinity;
  for (let i = 0; i < p.count; i++) maxY = Math.max(maxY, p.getY(i));
  for (let i = 0; i < p.count; i += 3) {
    const v = [0, 1, 2].map((k) => new THREE.Vector3(p.getX(i + k), p.getY(i + k), p.getZ(i + k)));
    if (v.every((q) => Math.abs(q.y - maxY) < 1e-6)) {
      const area = new THREE.Triangle(v[0], v[1], v[2]).getArea();
      tris.push({ cx: (v[0].x + v[1].x + v[2].x) / 3, cz: (v[0].z + v[1].z + v[2].z) / 3, area });
    }
  }
  return tris;
}

describe('slab openings for shafts', () => {
  const holes = shaftOpenings(layout, f1);
  it('lift shaft opens its whole footprint in the slab above', () => {
    expect(holes.find((h) => h.elementId === 'LIFT_1')!.rect).toEqual([-12, -6, -9, -3]);
  });
  it('stair opens only the run where head room would reach the slab, ending at the top tread', () => {
    const r = holes.find((h) => h.elementId === 'STAIR_A')!.rect;
    const run = stairRun(layout, stair);
    expect(run.sign).toBe(-1); // climbs towards -z (the first-floor nav node is at z -7)
    expect(r[0]).toBe(-46);
    expect(r[2]).toBe(-42);
    expect(r[1]).toBeCloseTo(-6, 6); // top tread edge
    expect(r[3] - r[1]).toBeCloseTo(run.length * (HEADROOM_M / run.riseM), 6);
    const node = layout.navNodes.find((n) => n.id === '1F_STAIR_A')!.position;
    expect(pointInRect(node.x, node.z, r)).toBe(false); // landing stays on solid slab
    expect(Math.abs(node.z - r[1])).toBeLessThan(1.5);
  });
  it('slab top face has the openings cut out (area and no triangle inside a hole)', () => {
    const rects = holes.map((h) => h.rect);
    const tris = topFaceTriangles(plateGeometry(f1.footprint, -0.3, 0, rects));
    if (f1.footprint.kind !== 'RECT') throw new Error('fixture footprint must be a rectangle');
    const fp = (f1.footprint.x1 - f1.footprint.x0) * (f1.footprint.z1 - f1.footprint.z0);
    const holeArea = rects.reduce((a, r) => a + (r[2] - r[0]) * (r[3] - r[1]), 0);
    expect(tris.reduce((a, t) => a + t.area, 0)).toBeCloseTo(fp - holeArea, 4);
    for (const t of tris) for (const r of rects) expect(pointInRect(t.cx, t.cz, r)).toBe(false);
    expect(topFaceTriangles(plateGeometry(f1.footprint, -0.3, 0)).reduce((a, t) => a + t.area, 0)).toBeCloseTo(fp, 4);
  });
  it('no openings in the ground floor, nor without structures', () => {
    expect(shaftOpenings(layout, layout.floors!.find((f) => f.id === 'MAIN_FACTORY_GF')!)).toEqual([]);
    expect(shaftOpenings({ ...layout, structuralElements: [] }, f1)).toEqual([]);
  });
  it('the first floor content hash changes when a shaft moves', () => {
    const moved = { ...layout, structuralElements: layout.structuralElements!.map((e) => (e.id === 'LIFT_1' ? { ...e, geometry: { kind: 'RECT' as const, x0: -14, z0: -6, x1: -11, z1: -3 } } : e)) };
    expect(floorContentHash(moved, FIRST_FLOOR_ID, 'high')).not.toBe(floorContentHash(layout, FIRST_FLOOR_ID, 'high'));
  });
});

describe('legacy shell visibility', () => {
  const view = (floorId: string) => ({ buildingId: 'MAIN_FACTORY', floorId, mode: 'NORMAL' as const });
  it('is hidden when every ground floor is hidden, shown otherwise', () => {
    expect(legacyShellVisible(layout, visibleFloorIds(layout, view('ALL')))).toBe(true);
    const gfIds = layout.floors!.filter((f) => f.elevationM === 0).map((f) => f.id);
    expect(legacyShellVisible(layout, visibleFloorIds(layout, view('ALL'), gfIds))).toBe(false);
    expect(legacyShellVisible(layout, visibleFloorIds(layout, view('ALL'), ['MAIN_FACTORY_GF']))).toBe(true);
  });
  it('single-floor layouts always draw the shell', () => {
    expect(legacyShellVisible(seedLayout(seedAssets()), new Set())).toBe(true);
  });
});

describe('label culling', () => {
  const base = { ndcX: 0, ndcY: 0, ndcZ: 0.5, distance: 10, maxDistance: 40, priority: 1 };
  it('drops off-screen, far and occluded labels but never pinned on-screen ones', () => {
    const sel = selectVisibleLabels(
      [
        { ...base, id: 'ok' },
        { ...base, id: 'behind', ndcZ: 1.2 },
        { ...base, id: 'far', distance: 80 },
        { ...base, id: 'occ', occluded: true },
        { ...base, id: 'pin', distance: 500, occluded: true, pinned: true },
        { ...base, id: 'pinOff', pinned: true, ndcX: 3 },
      ],
      10,
    );
    expect([...sel].sort()).toEqual(['ok', 'pin']);
  });
  it('keeps the highest priority labels within the budget', () => {
    const items = [1, 2, 3, 4].map((p) => ({ ...base, id: `l${p}`, priority: p }));
    expect([...selectVisibleLabels(items, 2)].sort()).toEqual(['l3', 'l4']);
  });
  it('keeps the microphone clear and gives a selected machine first choice of free space', () => {
    const viewport = { width: 360, height: 400 };
    const dock = { left: 5, top: 290, right: 355, bottom: 395 };
    const selected = placeLabel(180, 290, 160, 60, viewport, [dock], true);
    expect(selected).toEqual({ left: 100, top: 225, right: 260, bottom: 285 });
    expect(placeLabel(180, 290, 80, 22, viewport, [dock], false)).toBeUndefined();
    expect(placeLabel(130, 230, 80, 22, viewport, [dock, selected!], false)).toBeUndefined();
    expect(placeLabel(180, 290, 160, 60, viewport, [], true)?.top).toBe(260);
  });
  it('skips blocked tags without spending the budget and rejects oversized cards', () => {
    const tags = [
      { ...base, id: 'blocked', priority: 10 }, { ...base, id: 'next' },
      { ...base, id: 'selected', pinned: true },
    ];
    expect([...selectVisibleLabels(tags, 1, (l) => l.id !== 'blocked')]).toEqual(['selected', 'next']);
    expect(placeLabel(30, 30, 240, 60, { width: 220, height: 140 }, [], true)).toBeUndefined();
  });
  it('a slab hides labels below it only for a camera above it', () => {
    const slabs = [{ y: 5, rect: [-48, -30, -8, 2] as [number, number, number, number] }];
    expect(labelOccludedBySlab({ x: -20, y: 30, z: 0 }, { x: -30, y: 1, z: -10 }, slabs)).toBe(true);
    expect(labelOccludedBySlab({ x: -20, y: 2, z: 0 }, { x: -30, y: 1, z: -10 }, slabs)).toBe(false);
    expect(labelOccludedBySlab({ x: -20, y: 30, z: 0 }, { x: 10, y: 1, z: -10 }, slabs)).toBe(false);
    expect(labelOccludedBySlab({ x: -20, y: 30, z: 0 }, { x: -30, y: 6, z: -10 }, slabs)).toBe(false);
  });
});

import { buildingsWithHiddenGround } from '../utils/floors';
describe('per-building shell', () => {
  it('lists only buildings whose ground floors are all hidden', () => {
    const view = { buildingId: 'MAIN_FACTORY', floorId: 'ALL', mode: 'NORMAL' as const };
    expect([...buildingsWithHiddenGround(layout, visibleFloorIds(layout, view))]).toEqual([]);
    expect([...buildingsWithHiddenGround(layout, visibleFloorIds(layout, view, ['MAIN_FACTORY_GF']))]).toEqual(['MAIN_FACTORY']);
    expect(buildingsWithHiddenGround(seedLayout(seedAssets()), new Set()).size).toBe(0);
  });
});
