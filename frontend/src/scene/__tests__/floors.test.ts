import { describe, expect, it } from 'vitest';
import type { NavRoute } from '@/types/contracts';
import { multiFloorAssets, multiFloorLayout, FIRST_FLOOR_ID } from '@/test/fixtures.multifloor';
import { seedAssets, seedLayout, bfsRoute } from '../dev/adapter';
import { getMaterials } from '../materials/library';
import { buildFloorLevel } from '../architecture/levels';
import {
  EXPLODE_GAP_M, assetFloorId, diffById, explodeOffset, floorBand, floorBaseY, floorCameraPreset, exploreFloorPose, floorContentHash, floorDetail,
  isMultiFloor, legacyLayout, spaceCameraPreset, spaceNeedsFinish, splitRoute, visibleFloorIds,
} from '../utils/floors';

const assets = multiFloorAssets();
const layout = multiFloorLayout(assets);
const GF = 'MAIN_FACTORY_GF';
const routeTo = (id: string): NavRoute => bfsRoute(layout, assets.find((a) => a.assetId === id)!, { x: -44, z: 10 })!;

describe('floor elevation transforms', () => {
  it('places the first floor at 5 m and explodes by floor number', () => {
    const f1 = layout.floors!.find((f) => f.id === FIRST_FLOOR_ID)!;
    const gf = layout.floors!.find((f) => f.id === GF)!;
    expect(floorBaseY(f1)).toBe(5);
    expect(floorBaseY(f1, 'NORMAL')).toBe(5);
    expect(floorBaseY(f1, 'EXPLODED')).toBe(5 + EXPLODE_GAP_M);
    expect(explodeOffset(gf, 'EXPLODED')).toBe(0);
  });
  it('derives an asset floor from its id or its height', () => {
    expect(assetFloorId(assets.find((a) => a.assetId === 'CNC-C03')!, layout)).toBe(FIRST_FLOOR_ID);
    expect(assetFloorId({ position: { x: -30, y: 5, z: -20 } }, layout)).toBe(FIRST_FLOOR_ID);
    expect(assetFloorId({ position: { x: -30, y: 0, z: -20 } }, layout)).toBe(GF);
  });
  it('legacy layout keeps only ground-level walls; v1 layouts are untouched', () => {
    const l = legacyLayout(layout);
    expect([...l.walls.interior, ...l.walls.exterior].some((w) => w.floorId === FIRST_FLOOR_ID)).toBe(false);
    expect(l.walls.interior.length).toBeGreaterThan(0);
    const v1 = seedLayout(seedAssets());
    expect(isMultiFloor(v1)).toBe(false);
    expect(legacyLayout(v1)).toBe(v1);
  });
  it('draws space finishes for upper floors but not for compat ground spaces', () => {
    const sp = layout.spaces!;
    expect(sp.filter((s) => s.floorId === FIRST_FLOOR_ID).every((s) => spaceNeedsFinish(s, layout))).toBe(true);
    expect(sp.filter((s) => s.floorId === GF && s.zoneId).every((s) => !spaceNeedsFinish(s, layout))).toBe(true);
  });
});

describe('floor visibility', () => {
  const all = (layout.floors ?? []).map((f) => f.id);
  it('ALL shows every floor; hidden floors always win', () => {
    expect([...visibleFloorIds(layout, { buildingId: null, floorId: 'ALL', mode: 'NORMAL' })].sort()).toEqual([...all].sort());
    const v = visibleFloorIds(layout, { buildingId: null, floorId: 'ALL', mode: 'NORMAL' }, [FIRST_FLOOR_ID]);
    expect(v.has(FIRST_FLOOR_ID)).toBe(false);
    expect(v.has(GF)).toBe(true);
  });
  it('selecting the ground floor hides floors above it in that building only', () => {
    const v = visibleFloorIds(layout, { buildingId: 'MAIN_FACTORY', floorId: GF, mode: 'NORMAL' });
    expect(v.has(FIRST_FLOOR_ID)).toBe(false);
    expect(v.has(GF)).toBe(true);
    expect(v.has('UTILITIES_BLOCK_GF')).toBe(true);
  });
  it('selecting the first floor shows it and the floors below; EXPLODED shows all', () => {
    const v = visibleFloorIds(layout, { buildingId: 'MAIN_FACTORY', floorId: FIRST_FLOOR_ID, mode: 'CUTAWAY' });
    expect(v.has(FIRST_FLOOR_ID) && v.has(GF)).toBe(true);
    const ex = visibleFloorIds(layout, { buildingId: 'MAIN_FACTORY', floorId: GF, mode: 'EXPLODED' });
    expect(ex.has(FIRST_FLOOR_ID)).toBe(true);
  });
  it('the selected asset floor is revealed unless explicitly hidden', () => {
    const view = { buildingId: 'MAIN_FACTORY', floorId: GF, mode: 'NORMAL' as const };
    expect(visibleFloorIds(layout, view, [], FIRST_FLOOR_ID).has(FIRST_FLOOR_ID)).toBe(true);
    expect(visibleFloorIds(layout, view, [FIRST_FLOOR_ID], FIRST_FLOOR_ID).has(FIRST_FLOOR_ID)).toBe(false);
  });
  it('non-selected floors render at low detail', () => {
    const f1 = layout.floors!.find((f) => f.id === FIRST_FLOOR_ID)!;
    expect(floorDetail(f1, { buildingId: null, floorId: GF, mode: 'NORMAL' }, 'high')).toBe('low');
    expect(floorDetail(f1, { buildingId: null, floorId: 'ALL', mode: 'NORMAL' }, 'high')).toBe('high');
    expect(floorDetail(f1, undefined, 'low')).toBe('low');
  });
});

describe('route segment splitting', () => {
  it('splits a ground → first-floor route into walk / stairs / walk legs', () => {
    const legs = splitRoute(routeTo('CNC-C03'), layout);
    expect(legs.map((l) => (l.vertical ? l.kind : 'WALK'))).toEqual(['WALK', 'STAIRS', 'WALK']);
    expect(legs[0].floorId).toBe(GF);
    expect(legs[1]).toMatchObject({ fromFloorId: GF, toFloorId: FIRST_FLOOR_ID });
    expect(legs[2].floorId).toBe(FIRST_FLOOR_ID);
    expect(legs[2].points.every((p) => p.y === 5)).toBe(true);
  });
  it('uses backend segments when present', () => {
    const r = routeTo('CNC-C03');
    const seg = (kind: 'WALK' | 'ELEVATOR', points: NavRoute['points'], extra = {}) => ({ index: 0, kind, nodeIds: [], points, distanceM: 1, instruction: kind === 'ELEVATOR' ? 'Take Lift 1' : 'Walk', ...extra });
    const legs = splitRoute({ ...r, segments: [seg('WALK', r.points.slice(0, 2), { floorId: GF }), seg('ELEVATOR', r.points.slice(1, 3), { fromFloorId: GF, toFloorId: FIRST_FLOOR_ID })] }, layout);
    expect(legs.map((l) => l.vertical)).toEqual([false, true]);
    expect(legs[1].label).toBe('Take Lift 1');
  });
  it('a ground-only route is one leg; without v2 data it is a single unsplit leg', () => {
    expect(splitRoute(routeTo('CNC-A01'), layout)).toHaveLength(1);
    const v1 = seedLayout(seedAssets());
    const r = bfsRoute(v1, seedAssets().find((a) => a.assetId === 'CNC-A01')!, null)!;
    const legs = splitRoute(r, v1);
    expect(legs).toHaveLength(1);
    expect(legs[0].floorId).toBeNull();
    expect(legs[0].points).toBe(r.points);
  });
});

describe('camera presets', () => {
  it('frames a floor above its elevation and a room within the floor', () => {
    const p = floorCameraPreset(layout, FIRST_FLOOR_ID)!;
    expect(p.target[1]).toBeGreaterThan(5);
    expect(p.position[1]).toBeGreaterThan(p.target[1]);
    expect(floorCameraPreset(layout, FIRST_FLOOR_ID, 'EXPLODED')!.target[1]).toBeCloseTo(p.target[1] + EXPLODE_GAP_M);
    const room = spaceCameraPreset(layout, 'SP_1F_TESTING_ROOM')!;
    expect(room.target[0]).toBeCloseTo(-34);
    expect(floorCameraPreset(layout, 'nope')).toBeNull();
  });
});

describe('walk-through pose and floor band', () => {
  it('walks the selected floor at eye height above ITS slab, not the ground', () => {
    const p = exploreFloorPose(layout, FIRST_FLOOR_ID)!;
    expect(p.position[1]).toBeGreaterThan(5 + 2);
    expect(p.position[1]).toBeLessThan(5 + 5);
    expect(exploreFloorPose(layout, GF)!.position[1]).toBeLessThan(5);
    expect(exploreFloorPose(layout, FIRST_FLOOR_ID, 'EXPLODED')!.position[1]).toBeCloseTo(p.position[1] + EXPLODE_GAP_M);
    expect(exploreFloorPose(layout, 'nope')).toBeNull();
  });
  it('keeps a ground-floor camera under the first floor slab', () => {
    const band = floorBand(layout, GF)!;
    const f1 = layout.floors!.find((f) => f.id === FIRST_FLOOR_ID)!;
    expect(band.maxY).toBeLessThan(f1.elevationM);
    expect(band.minY).toBeGreaterThan(0);
    expect(floorBand(layout, FIRST_FLOOR_ID)!.minY).toBeGreaterThan(f1.elevationM);
    expect(floorBand(layout, GF, 'EXPLODED')).toBeNull();
    expect(floorBand(layout, 'nope')).toBeNull();
  });
});

describe('reconciliation by stable ids', () => {
  const hashes = (l: typeof layout) => new Map(l.floors!.map((f) => [f.id, floorContentHash(l, f.id, 'high')]));
  it('a new revision with identical content keeps every floor hash', () => {
    const next = { ...layout, revision: { ...layout.revision!, id: 'rev-3', number: 3 } };
    const d = diffById(hashes(layout), hashes(next));
    expect(d.changed).toEqual([]);
    expect(d.unchanged.length).toBe(layout.floors!.length);
  });
  it('editing a first-floor wall changes only that floor', () => {
    const next = { ...layout, walls: { ...layout.walls, interior: layout.walls.interior.map((w) => (w.floorId === FIRST_FLOOR_ID ? { ...w, height: 5 } : w)) } };
    expect(diffById(hashes(layout), hashes(next)).changed).toEqual([FIRST_FLOOR_ID]);
  });
  it('reports added and removed floors', () => {
    const d = diffById(new Map([['a', '1'], ['b', '1']]), new Map([['b', '1'], ['c', '1']]));
    expect(d).toEqual({ added: ['c'], removed: ['a'], changed: [], unchanged: ['b'] });
  });
});

describe('floor level geometry', () => {
  it('builds the first floor (slab, finishes, walls with DOOR openings, stair, lift) in few draw calls', () => {
    const m = getMaterials();
    for (const f of layout.floors!) {
      const b = buildFloorLevel(layout, f, m, 'high');
      let meshes = 0;
      b.root.traverse((o) => ((o as { isMesh?: boolean }).isMesh ? meshes++ : 0));
      expect(meshes, f.id).toBeLessThan(40);
    }
    const f1 = buildFloorLevel(layout, layout.floors!.find((f) => f.id === FIRST_FLOOR_ID)!, m, 'high');
    expect(f1.picks.map((p) => p.spaceId).sort()).toEqual(['SP_1F_CONTROL_ROOM', 'SP_1F_CORRIDOR', 'SP_1F_TESTING_ROOM']);
    const gf = buildFloorLevel(layout, layout.floors!.find((f) => f.id === GF)!, m, 'low');
    expect(gf.structures.map((s) => s.targetFloorId)).toEqual([FIRST_FLOOR_ID, FIRST_FLOOR_ID]);
    expect(gf.structures.every((s) => s.riseM === 5)).toBe(true);
  }, 30000);
});
