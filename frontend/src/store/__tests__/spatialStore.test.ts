import { beforeEach, describe, expect, it } from 'vitest';
import { multiFloorAssets, multiFloorLayout, FIRST_FLOOR_ID } from '@/test/fixtures.multifloor';
import { seedAssets, seedLayout } from '@/scene/dev/adapter';
import { useFactoryStore } from '../factoryStore';
import { buildSpatialIndex } from '../spatial';

const assets = multiFloorAssets();
const layout = multiFloorLayout(assets);
const GF = 'MAIN_FACTORY_GF';
const store = () => useFactoryStore.getState();

beforeEach(() => {
  store().reset();
  store().setSpatialIndex(buildSpatialIndex(layout, assets));
});

describe('shared spatial state', () => {
  it('indexes floors, rooms and machines', () => {
    const ix = store().spatialIndex;
    expect(ix.multi).toBe(true);
    expect(ix.defaultBuildingId).toBe('MAIN_FACTORY');
    expect(ix.assets['CNC-C03'].floorId).toBe(FIRST_FLOOR_ID);
    expect(ix.spaces['SP_1F_TESTING_ROOM'].floorId).toBe(FIRST_FLOOR_ID);
  });
  it('focusSpace accepts a zone id (voice reports rooms by zone) and resolves its space', () => {
    // MACHINING_HALL also contains the first-floor Testing Room; the zone's own room wins
    store().focusSpace('MACHINING_HALL');
    expect(store().focusSpaceRequest?.spaceId).toBe('SP_MACHINING_HALL');
    store().focusSpace('SP_1F_TESTING_ROOM');
    expect(store().focusSpaceRequest?.spaceId).toBe('SP_1F_TESTING_ROOM');
  });
  it('setFloorView replaces the view', () => {
    store().setFloorView({ buildingId: 'MAIN_FACTORY', floorId: GF, mode: 'CUTAWAY' });
    expect(store().floorView).toEqual({ buildingId: 'MAIN_FACTORY', floorId: GF, mode: 'CUTAWAY' });
  });
  it('focusAsset selects the machine and moves a single-floor view to its floor', () => {
    store().setFloorView({ buildingId: 'MAIN_FACTORY', floorId: GF, mode: 'NORMAL' });
    store().focusAsset('CNC-C03');
    expect(store().selectedAssetId).toBe('CNC-C03');
    expect(store().floorView.floorId).toBe(FIRST_FLOOR_ID);
    expect(store().announcement).toContain('CNC-C03');
  });
  it('focusAsset keeps the ALL view and reveals a hidden floor', () => {
    store().toggleFloorHidden(FIRST_FLOOR_ID);
    store().focusAsset('CNC-C03');
    expect(store().floorView.floorId).toBe('ALL');
    expect(store().hiddenFloorIds).not.toContain(FIRST_FLOOR_ID);
  });
  it('a selection made elsewhere (list, minimap, voice) also brings the floor into view', () => {
    store().setFloorView({ buildingId: 'MAIN_FACTORY', floorId: GF, mode: 'NORMAL' });
    store().selectAsset('CNC-C03');
    expect(store().floorView.floorId).toBe(FIRST_FLOOR_ID);
  });
  it('focusSpace switches floor, bumps the nonce each time and announces the room', () => {
    store().setFloorView({ buildingId: 'MAIN_FACTORY', floorId: GF, mode: 'NORMAL' });
    store().focusSpace('SP_1F_TESTING_ROOM');
    expect(store().floorView.floorId).toBe(FIRST_FLOOR_ID);
    expect(store().focusSpaceRequest).toEqual({ spaceId: 'SP_1F_TESTING_ROOM', nonce: 1 });
    store().focusSpace('SP_1F_TESTING_ROOM');
    expect(store().focusSpaceRequest?.nonce).toBe(2);
    expect(store().announcement).toContain('Testing Room');
  });
  it('ignores unknown rooms and unknown machines gracefully', () => {
    store().focusSpace('NOPE');
    expect(store().focusSpaceRequest).toBeNull();
    store().focusAsset('NOPE');
    expect(store().floorView.floorId).toBe('ALL');
  });
  it('single-floor layouts are unaffected', () => {
    const v1a = seedAssets();
    store().setSpatialIndex(buildSpatialIndex(seedLayout(v1a), v1a));
    store().focusAsset(v1a[0].assetId);
    expect(store().floorView.floorId).toBe('ALL');
    expect(store().selectedAssetId).toBe(v1a[0].assetId);
  });
});
