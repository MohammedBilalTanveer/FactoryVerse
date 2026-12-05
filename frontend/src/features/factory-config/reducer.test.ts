import { describe, expect, it } from 'vitest';
import { multiFloorAssets, multiFloorLayout, FIRST_FLOOR_ID } from '@/test/fixtures.multifloor';
import type { AssetPlacement } from '@/types/contracts';
import { alignRect, assetBounds, assetsOutside, diffDocs, rectOf, resizeRect, snap, suggestTag, type DraftDoc } from './model';
import { HISTORY_LIMIT, canRedo, canUndo, editorReducer, initialEditorState, isDirty, type EditorAction, type EditorState } from './reducer';

export function placementsOf(): AssetPlacement[] {
  return multiFloorAssets().map((a) => ({
    assetId: a.assetId, name: a.name, equipmentType: a.equipmentType, makeModel: a.makeModel, zoneId: a.zoneId, productionLineId: a.productionLineId,
    buildingId: 'MAIN_FACTORY', floorId: a.floorId!, spaceId: a.spaceId!, position: a.position, rotationYDeg: a.rotation.y, footprint: a.footprint, modelKey: a.modelKey,
    interactionRadius: a.interactionRadius, navNodeId: a.navNodeId, lifecycleStatus: 'ACTIVE', aliases: [], sopCodes: [], description: null, allowOverlap: false,
  }));
}
export const makeDoc = (): DraftDoc => ({ ...multiFloorLayout(), assetPlacements: placementsOf() });

const run = (s: EditorState, ...actions: EditorAction[]) => actions.reduce(editorReducer, s);
const loaded = () => run(initialEditorState, { type: 'load', doc: makeDoc() });
const c03 = { type: 'asset' as const, id: 'CNC-C03' };

describe('editor reducer', () => {
  it('loads a document as clean', () => {
    const s = loaded();
    expect(isDirty(s)).toBe(false);
    expect(canUndo(s)).toBe(false);
  });

  it('adds, undoes and redoes a space', () => {
    let s = loaded();
    const n = s.doc!.spaces!.length;
    s = run(s, { type: 'addSpace', space: { ...s.doc!.spaces![0], id: 'SP_NEW', name: 'New', geometry: { kind: 'RECT', x0: 0, z0: 0, x1: 4, z1: 4 } } });
    expect(s.doc!.spaces!.length).toBe(n + 1);
    expect(isDirty(s)).toBe(true);
    expect(s.selection).toEqual([{ type: 'space', id: 'SP_NEW' }]);
    s = run(s, { type: 'undo' });
    expect(s.doc!.spaces!.length).toBe(n);
    expect(isDirty(s)).toBe(false);
    expect(canRedo(s)).toBe(true);
    s = run(s, { type: 'redo' });
    expect(s.doc!.spaces!.length).toBe(n + 1);
  });

  it('keeps at least 100 undo steps', () => {
    let s = loaded();
    for (let i = 0; i < 150; i++) s = run(s, { type: 'updateAsset', id: 'CNC-C03', patch: { name: `n${i}` } });
    expect(s.past.length).toBe(150);
    expect(HISTORY_LIMIT).toBeGreaterThanOrEqual(100);
    for (let i = 0; i < 120; i++) s = run(s, { type: 'undo' });
    expect(s.doc!.assetPlacements.find((a) => a.assetId === 'CNC-C03')!.name).toBe('n29');
  });

  it('caps history at the limit', () => {
    let s = loaded();
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) s = run(s, { type: 'updateAsset', id: 'CNC-C03', patch: { name: `n${i}` } });
    expect(s.past.length).toBe(HISTORY_LIMIT);
  });

  it('coalesces a drag gesture into one undo step', () => {
    let s = loaded();
    for (let i = 1; i <= 5; i++) s = run(s, { type: 'updateAsset', id: 'CNC-C03', patch: { position: { x: -30 + i, y: 5, z: -20 } }, gesture: 'drag' });
    expect(s.past.length).toBe(1);
    s = run(s, { type: 'undo' });
    expect(s.doc!.assetPlacements.find((a) => a.assetId === 'CNC-C03')!.position.x).toBe(-30);
  });

  it('endGesture starts a new step', () => {
    let s = loaded();
    s = run(s, { type: 'nudge', refs: [c03], dx: 0.5, dz: 0 }, { type: 'nudge', refs: [c03], dx: 0.5, dz: 0 }, { type: 'endGesture' }, { type: 'nudge', refs: [c03], dx: 0.5, dz: 0 });
    expect(s.past.length).toBe(2);
    expect(s.doc!.assetPlacements.find((a) => a.assetId === 'CNC-C03')!.position.x).toBe(-28.5);
  });

  it('a new edit clears the redo stack', () => {
    let s = loaded();
    s = run(s, { type: 'updateAsset', id: 'CNC-C03', patch: { name: 'a' } }, { type: 'undo' }, { type: 'updateAsset', id: 'CNC-C03', patch: { name: 'b' } });
    expect(canRedo(s)).toBe(false);
  });

  it('markSaved clears dirty without touching history', () => {
    let s = run(loaded(), { type: 'updateAsset', id: 'CNC-C03', patch: { name: 'x' } });
    s = run(s, { type: 'markSaved' });
    expect(isDirty(s)).toBe(false);
    expect(canUndo(s)).toBe(true);
  });

  it('multi-select toggles additively', () => {
    let s = loaded();
    s = run(s, { type: 'select', refs: [c03] }, { type: 'select', refs: [{ type: 'space', id: 'SP_1F_CORRIDOR' }], additive: true });
    expect(s.selection).toHaveLength(2);
    s = run(s, { type: 'select', refs: [c03], additive: true });
    expect(s.selection).toEqual([{ type: 'space', id: 'SP_1F_CORRIDOR' }]);
  });

  it('duplicates a machine with a free tag and no nav node', () => {
    let s = run(loaded(), { type: 'duplicate', refs: [c03] });
    const copy = s.doc!.assetPlacements.at(-1)!;
    expect(copy.assetId).not.toBe('CNC-C03');
    expect(copy.assetId).toMatch(/^[A-Z]{2,5}-[A-Z]?\d{2,3}$/);
    expect(copy.navNodeId).toBeNull();
    expect(s.selection).toEqual([{ type: 'asset', id: copy.assetId }]);
    s = run(s, { type: 'undo' });
    expect(s.doc!.assetPlacements.at(-1)!.assetId).toBe('CNC-C03');
  });

  it('archives instead of deleting and restores', () => {
    let s = run(loaded(), { type: 'archive', refs: [c03, { type: 'space', id: 'SP_1F_CONTROL_ROOM' }] });
    expect(s.doc!.assetPlacements.find((a) => a.assetId === 'CNC-C03')!.lifecycleStatus).toBe('RETIRED');
    expect(s.doc!.spaces!.find((x) => x.id === 'SP_1F_CONTROL_ROOM')!.isActive).toBe(false);
    s = run(s, { type: 'restore', refs: [c03] });
    expect(s.doc!.assetPlacements.find((a) => a.assetId === 'CNC-C03')!.lifecycleStatus).toBe('ACTIVE');
  });

  it('moves a space together with its machines only on explicit action', () => {
    const s0 = loaded();
    const sp = s0.doc!.spaces!.find((x) => x.id === 'SP_1F_TESTING_ROOM')!;
    const r = rectOf(sp.geometry);
    const s = run(s0, { type: 'moveSpaceWithAssets', id: sp.id, rect: { ...r, x0: r.x0 + 1, x1: r.x1 + 1 } });
    expect(s.doc!.assetPlacements.find((a) => a.assetId === 'CNC-C03')!.position.x).toBe(-29);
  });

  it('adds openings to walls and removes them', () => {
    let s = run(loaded(), { type: 'addOpening', wallId: '1F_W_TEST_CTRL', opening: { id: 'o1', from: 1, to: 2, kind: 'DOOR', label: 'd' } });
    const w = () => [...s.doc!.walls.interior].find((x) => x.id === '1F_W_TEST_CTRL')!;
    expect(w().openings).toHaveLength(1);
    s = run(s, { type: 'removeOpening', wallId: '1F_W_TEST_CTRL', index: 0 });
    expect(w().openings).toHaveLength(0);
  });

  it('sets the floors a stair serves', () => {
    const s = run(loaded(), { type: 'updateElement', id: 'STAIR_A', patch: { servesFloorIds: ['MAIN_FACTORY_GF'] } });
    expect(s.doc!.structuralElements!.find((e) => e.id === 'STAIR_A')!.servesFloorIds).toEqual(['MAIN_FACTORY_GF']);
  });
});

describe('geometry helpers', () => {
  it('snaps to 0.5 m', () => {
    expect(snap(1.26)).toBe(1.5);
    expect(snap(1.24)).toBe(1);
  });
  it('lists machines that fall outside a shrunk space and ignores retired ones', () => {
    const doc = makeDoc();
    const sp = doc.spaces!.find((x) => x.id === 'SP_1F_TESTING_ROOM')!;
    const r = rectOf(sp.geometry);
    expect(assetsOutside(doc, sp.id, r)).toHaveLength(0);
    expect(assetsOutside(doc, sp.id, { ...r, x1: -35 }).map((a) => a.assetId)).toEqual(['CNC-C03']);
    doc.assetPlacements.find((a) => a.assetId === 'CNC-C03')!.lifecycleStatus = 'RETIRED';
    expect(assetsOutside(doc, sp.id, { ...r, x1: -35 })).toHaveLength(0);
  });
  it('rotated footprints widen the bounds', () => {
    const a = { ...placementsOf()[0], footprint: { width: 4, depth: 2, height: 2 }, position: { x: 0, y: 0, z: 0 }, rotationYDeg: 90 };
    const b = assetBounds(a);
    expect(b.x1 - b.x0).toBeCloseTo(2);
    expect(b.z1 - b.z0).toBeCloseTo(4);
  });
  it('aligns to neighbouring edges within tolerance and reports guides', () => {
    const r = alignRect({ x0: 10.2, z0: 0, x1: 14, z1: 3 }, [{ x0: 0, z0: 20, x1: 10, z1: 30 }]);
    expect(r.dx).toBeCloseTo(-0.2);
    expect(r.guides).toContainEqual({ axis: 'x', at: 10 });
    expect(alignRect({ x0: 12, z0: 0, x1: 14, z1: 3 }, [{ x0: 0, z0: 20, x1: 10, z1: 30 }]).guides).toHaveLength(0);
  });
  it('resize keeps a minimum size', () => {
    const r = resizeRect({ x0: 0, z0: 0, x1: 4, z1: 4 }, 'se', -3, -3);
    expect(r).toEqual({ x0: 0, z0: 0, x1: 0.5, z1: 0.5 });
  });
  it('suggests a valid unused tag', () => {
    expect(suggestTag('CNC_MILLING', ['CNC-01'])).toBe('CNC-02');
    expect(suggestTag('CNC_MILLING', [])).toMatch(/^[A-Z]{2,5}-[A-Z]?\d{2,3}$/);
  });
  it('diffs documents by id', () => {
    const a = makeDoc();
    const b = { ...makeDoc(), assetPlacements: makeDoc().assetPlacements.filter((x) => x.assetId !== 'CNC-C03') };
    const d = diffDocs(a, b);
    expect(d).toEqual([{ collection: 'Machines', added: ['CNC-C03'], removed: [], changed: [] }]);
    expect(FIRST_FLOOR_ID).toBeTruthy();
  });
});
