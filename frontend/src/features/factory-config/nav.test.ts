import { describe, expect, it } from 'vitest';
import type { Floor, Space, StructuralElement, WallSegment } from '@/types/contracts';
import type { DraftDoc } from './model';
import { applySuggestion, blockingWalls, crossingProblem, edgeId, landingId, navEdges, navNodes, suggestNavigation, syncVertical, wallSlabOverlap } from './nav';
import { editorReducer, initialEditorState, type EditorAction } from './reducer';

const rect = (x0: number, z0: number, x1: number, z1: number) => ({ kind: 'RECT' as const, x0, z0, x1, z1 });
const floor = (id: string, n: number, elev: number): Floor => ({ id, buildingId: 'B', name: id, floorNumber: n, elevationM: elev, floorToCeilingHeightM: 4, footprint: rect(0, 0, 20, 10), displayOrder: n, isActive: true });
const space = (id: string, floorId: string, g: ReturnType<typeof rect>): Space => ({ id, floorId, zoneId: null, name: id, code: id, spaceType: 'ROOM', geometry: g, areaSqM: 0, ceilingHeightM: null, floorMaterial: null, allowOverlap: false, isActive: true });
const wall = (id: string, floorId: string, from: [number, number], to: [number, number], openings: WallSegment['openings'] = []): WallSegment => ({ id, from, to, height: 4, floorId, thicknessM: 0.2, openings });
const stair: StructuralElement = { id: 'ST', buildingId: 'B', kind: 'STAIRS', name: 'Stair', baseFloorId: 'F0', servesFloorIds: ['F0', 'F1'], geometry: rect(2, 2, 4, 4), properties: {}, endpoints: [], isActive: true };

const doc = (): DraftDoc =>
  ({
    site: { id: 'S', code: 'S', name: 'S', timezone: 'UTC', description: '' },
    buildings: [{ id: 'B', name: 'B', floor: { id: 'F0', name: 'F0', level: 0 }, footprint: [0, 0, 20, 10], eaveHeight: 5, ridgeHeight: 6, structuralGrid: { spacingX: 8, spacingZ: 8 }, isActive: true }],
    zones: [], navNodes: [], navEdges: [], defaultStartNodeId: '', cameraPresets: {} as never,
    floors: [floor('F0', 0, 0), floor('F1', 1, 4)],
    spaces: [space('R1', 'F0', rect(0, 0, 10, 10)), space('R2', 'F0', rect(10, 0, 20, 10)), space('R3', 'F1', rect(0, 0, 20, 10))],
    walls: { exterior: [], interior: [wall('W0', 'F0', [10, 0], [10, 10], [{ id: 'D1', from: 4, to: 6, kind: 'DOOR', label: 'Door' }])] },
    structuralElements: [stair],
    assetPlacements: [],
  }) as unknown as DraftDoc;

describe('wall geometry', () => {
  it('measures where a segment enters a wall slab', () => {
    expect(wallSlabOverlap([5, -3], [5, 3], [0, 0], [10, 0], 0.2)).toEqual([5, 5]);
    expect(wallSlabOverlap([0, 1], [10, 1], [0, 0], [10, 0], 0.2)).toBeNull();
    expect(wallSlabOverlap([0, 0.1], [10, 0.1], [0, 0], [10, 0], 0.2)).toBeNull();
    expect(wallSlabOverlap([-2, 0], [12, 0], [0, 0], [10, 0], 0.2)).toEqual([0, 10]);
  });
  it('allows doors of enough width and blocks the rest', () => {
    const w = wall('W', 'F0', [0, 0], [10, 0], [{ id: 'a', from: 2, to: 3, kind: 'DOOR', label: '' }, { id: 'b', from: 5, to: 5.5, kind: 'DOOR', label: '' }, { id: 'c', from: 7, to: 9, kind: 'WINDOW', label: '' }]);
    expect(crossingProblem([2.5, -2], [2.5, 2], w)).toBeNull();
    expect(crossingProblem([4, -2], [4, 2], w)).toBe('SOLID');
    expect(crossingProblem([5.25, -2], [5.25, 2], w)).toBe('NARROW');
    expect(crossingProblem([8, -2], [8, 2], w)).toBe('SOLID');
    expect(crossingProblem([0, 3], [10, 3], w)).toBeNull();
  });
  it('blockingWalls ignores archived walls', () => {
    const d = doc();
    expect(blockingWalls(d, 'F0', [5, 8], [15, 8]).map((w) => w.id)).toEqual(['W0']);
    const archived = { ...d, walls: { ...d.walls, interior: d.walls.interior.map((w) => ({ ...w, isActive: false }) as WallSegment) } };
    expect(blockingWalls(archived, 'F0', [5, 8], [15, 8])).toEqual([]);
  });
});

describe('stair/lift landings', () => {
  it('creates a landing per served floor and one vertical edge, idempotently', () => {
    const once = syncVertical(doc(), 'ST');
    expect(navNodes(once).map((n) => n.id)).toEqual([landingId('ST', 'F0'), landingId('ST', 'F1')]);
    expect(navNodes(once).map((n) => [n.floorId, n.position.y, n.kind])).toEqual([['F0', 0, 'STAIR_LANDING'], ['F1', 4, 'STAIR_LANDING']]);
    expect(navEdges(once)).toEqual([{ from: 'ST__F0', to: 'ST__F1', type: 'STAIRS', costM: null, bidirectional: true, restricted: false, structuralElementId: 'ST' }]);
    const twice = syncVertical(once, 'ST');
    expect(navNodes(twice)).toEqual(navNodes(once));
    expect(navEdges(twice)).toEqual(navEdges(once));
  });
  it('moves, shrinks and removes landings with the element', () => {
    let d = syncVertical(doc(), 'ST');
    d = { ...d, structuralElements: d.structuralElements!.map((e) => ({ ...e, geometry: rect(6, 2, 8, 4) })) };
    d = syncVertical(d, 'ST');
    expect(navNodes(d)[0].position).toMatchObject({ x: 7, z: 3 });
    d = { ...d, structuralElements: d.structuralElements!.map((e) => ({ ...e, servesFloorIds: ['F0'] })) };
    d = syncVertical(d, 'ST');
    expect(navNodes(d)).toEqual([]);
    expect(navEdges(d)).toEqual([]);
  });
  it('the reducer keeps landings in step when a stair is drawn, moved and archived', () => {
    const run = (s: ReturnType<typeof editorReducer>, a: EditorAction) => editorReducer(s, a);
    let s = run(initialEditorState, { type: 'load', doc: { ...doc(), structuralElements: [] } });
    s = run(s, { type: 'addElement', element: { ...stair, servesFloorIds: ['F0'] } });
    expect(navNodes(s.doc!)).toEqual([]);
    s = run(s, { type: 'updateElement', id: 'ST', patch: { servesFloorIds: ['F0', 'F1'] } });
    expect(navNodes(s.doc!)).toHaveLength(2);
    s = run(s, { type: 'nudge', refs: [{ type: 'element', id: 'ST' }], dx: 1, dz: 0 });
    expect(navNodes(s.doc!)[0].position.x).toBe(4);
    s = run(s, { type: 'archive', refs: [{ type: 'element', id: 'ST' }] });
    expect(navNodes(s.doc!)).toEqual([]);
    s = run(s, { type: 'undo' });
    expect(navNodes(s.doc!)).toHaveLength(2);
  });
});

describe('candidate navigation graph', () => {
  it('proposes room nodes, door links and landing links without crossing walls, and is idempotent', () => {
    const d = doc();
    const sug = suggestNavigation(d, 'B');
    const ids = sug.nodes.map((n) => n.id);
    expect(ids).toEqual(expect.arrayContaining(['ST__F0', 'ST__F1', 'ROOM_R1', 'ROOM_R2', 'ROOM_R3', 'DOOR_W0_D1']));
    const pairs = sug.edges.map(edgeId);
    expect(pairs).toEqual(expect.arrayContaining(['DOOR_W0_D1->ROOM_R1', 'DOOR_W0_D1->ROOM_R2', 'ST__F0->ST__F1']));
    const applied = applySuggestion(d, sug);
    // no proposed walk edge goes through the solid wall
    const byId = new Map(navNodes(applied).map((n) => [n.id, n]));
    const blocked = navEdges(applied).filter((e) => {
      const a = byId.get(e.from)!;
      const b = byId.get(e.to)!;
      return a.floorId && a.floorId === b.floorId && blockingWalls(applied, a.floorId, [a.position.x, a.position.z], [b.position.x, b.position.z]).length > 0;
    });
    expect(blocked).toEqual([]);
    // landing on F0 joins the network of room R1, the F1 landing joins R3
    expect(pairs).toEqual(expect.arrayContaining(['ST__F0->ROOM_R1', 'ST__F1->ROOM_R3']));
    const again = suggestNavigation(applied, 'B');
    expect(again.nodes).toEqual([]);
    expect(again.edges).toEqual([]);
  });
  it('never overwrites authored graph data', () => {
    const d = doc();
    d.navNodes = [{ id: 'ROOM_R1', position: { x: 1, y: 0, z: 1 }, zoneId: null, kind: 'JUNCTION', label: 'mine', floorId: 'F0', spaceId: 'R1' }];
    const sug = suggestNavigation(d, 'B');
    expect(sug.nodes.find((n) => n.id === 'ROOM_R1')).toBeUndefined();
    const applied = applySuggestion(d, sug);
    expect(navNodes(applied).find((n) => n.id === 'ROOM_R1')!.label).toBe('mine');
  });
  it('links a ground-floor exterior door to the outside and to the site network', () => {
    const d = doc();
    d.walls = { exterior: [wall('EXT', 'F0', [0, 0], [0, 10], [{ id: 'MAIN', from: 4, to: 6, kind: 'MAIN_ENTRANCE', label: 'Entrance' }])], interior: [] };
    d.navNodes = [{ id: 'YARD', position: { x: -20, y: 0, z: 5 }, zoneId: null, kind: 'OUTDOOR', label: 'yard', floorId: null, spaceId: null }];
    const sug = suggestNavigation(d, 'B');
    expect(sug.nodes.map((n) => n.id)).toContain('OUT_DOOR_EXT_MAIN');
    expect(sug.edges.map(edgeId)).toEqual(expect.arrayContaining(['DOOR_EXT_MAIN->ROOM_R1', 'DOOR_EXT_MAIN->OUT_DOOR_EXT_MAIN', 'OUT_DOOR_EXT_MAIN->YARD']));
  });
  it('wires a door in a corridor gap to the rooms either side of it', () => {
    const d = doc();
    // rooms stop 1 m short of the wall at x=10, the way a hand-drawn gap leaves them
    d.spaces = [space('R1', 'F0', rect(0, 0, 9, 10)), space('R2', 'F0', rect(11, 0, 20, 10)), space('R3', 'F1', rect(0, 0, 20, 10))];
    const sug = suggestNavigation(d, 'B');
    expect(sug.edges.map(edgeId)).toEqual(expect.arrayContaining(['DOOR_W0_D1->ROOM_R1', 'DOOR_W0_D1->ROOM_R2']));
  });
  it('reports a landing it cannot connect', () => {
    const d = doc();
    d.walls = { exterior: [], interior: [wall('BOX', 'F0', [0, 0], [10, 0]), wall('BOX2', 'F0', [10, 0], [10, 10]), wall('BOX3', 'F0', [0, 10], [10, 10]), wall('BOX4', 'F0', [0, 0], [0, 10])] };
    d.structuralElements = [{ ...stair, geometry: rect(2, 2, 4, 4) }];
    d.spaces = d.spaces!.filter((s) => s.id !== 'R1' && s.id !== 'R2');
    d.navNodes = [{ id: 'FAR', position: { x: 15, y: 0, z: 5 }, zoneId: null, kind: 'JUNCTION', label: 'far', floorId: 'F0', spaceId: null }];
    const sug = suggestNavigation(d, 'B');
    expect(sug.notes.some((n) => n.includes('no wall-free route'))).toBe(true);
  });
});

describe('graph editing reducer', () => {
  const load = () => editorReducer(initialEditorState, { type: 'load', doc: doc() });
  const node = (id: string, x: number, z: number) => ({ id, position: { x, y: 0, z }, zoneId: null, kind: 'JUNCTION' as const, label: id, floorId: 'F0', spaceId: null });
  it('adds, edits, moves and deletes nodes and edges with undo', () => {
    let s = load();
    s = editorReducer(s, { type: 'addNode', node: node('A', 1, 1) });
    s = editorReducer(s, { type: 'addNode', node: node('B', 3, 1) });
    s = editorReducer(s, { type: 'addEdge', edge: { from: 'A', to: 'B', type: 'WALK', costM: null, bidirectional: true, restricted: false, structuralElementId: null } });
    expect(s.selection).toEqual([{ type: 'edge', id: 'A->B' }]);
    s = editorReducer(s, { type: 'updateEdge', id: 'A->B', patch: { costM: 7, restricted: true } });
    expect(navEdges(s.doc!)[0]).toMatchObject({ costM: 7, restricted: true });
    s = editorReducer(s, { type: 'nudge', refs: [{ type: 'node', id: 'A' }], dx: 0.5, dz: -0.5 });
    expect(navNodes(s.doc!)[0].position).toMatchObject({ x: 1.5, z: 0.5 });
    s = editorReducer(s, { type: 'updateNode', id: 'B', patch: { kind: 'DOOR', label: 'Door B' } });
    expect(navNodes(s.doc!)[1]).toMatchObject({ kind: 'DOOR', label: 'Door B' });
    s = editorReducer(s, { type: 'removeNode', id: 'A' });
    expect(navNodes(s.doc!).map((n) => n.id)).toEqual(['B']);
    expect(navEdges(s.doc!)).toEqual([]);
    s = editorReducer(s, { type: 'undo' });
    expect(navEdges(s.doc!)).toHaveLength(1);
  });
  it('adds a building with ground floor and zone, and edits a zone', () => {
    let s = load();
    s = editorReducer(s, {
      type: 'addBuilding',
      building: { id: 'ANNEX', name: 'Annex', floor: { id: 'ANNEX_GF', name: 'Ground Floor', level: 0 }, footprint: [30, 0, 40, 10], eaveHeight: 5, ridgeHeight: 6, structuralGrid: { spacingX: 8, spacingZ: 8 } },
      floor: { ...floor('ANNEX_GF', 0, 0), buildingId: 'ANNEX', footprint: rect(30, 0, 40, 10) },
      zone: { id: 'ANNEX_MAIN', name: 'Annex main', buildingId: 'ANNEX', zoneType: 'PRODUCTION', bounds: [30, 0, 40, 10], floorFinish: '', productionLines: [], description: '', assetIds: [], statusSummary: {} as never },
    });
    expect(s.doc!.buildings.map((b) => b.id)).toEqual(['B', 'ANNEX']);
    expect(s.doc!.floors!.at(-1)!.id).toBe('ANNEX_GF');
    s = editorReducer(s, { type: 'updateZone', id: 'ANNEX_MAIN', patch: { name: 'Annex hall', bounds: [30, 0, 38, 10] } });
    expect(s.doc!.zones[0]).toMatchObject({ name: 'Annex hall', bounds: [30, 0, 38, 10] });
  });
  it('re-derives a moved machine\'s space and zone, and carries its approach node', () => {
    const d = doc();
    d.zones = [{ id: 'Z1', name: 'Z1', buildingId: 'B', zoneType: 'PRODUCTION', bounds: [0, 0, 10, 10], floorFinish: '', productionLines: [], description: '', assetIds: [], statusSummary: {} as never }, { id: 'Z2', name: 'Z2', buildingId: 'B', zoneType: 'PRODUCTION', bounds: [10, 0, 20, 10], floorFinish: '', productionLines: [], description: '', assetIds: [], statusSummary: {} as never }];
    d.spaces = d.spaces!.map((s) => (s.id === 'R1' ? { ...s, zoneId: 'Z1' } : s.id === 'R2' ? { ...s, zoneId: 'Z2' } : s));
    d.assetPlacements = [{ assetId: 'CNC-01', name: 'CNC', equipmentType: 'CNC_MILLING', makeModel: null, zoneId: 'Z1', productionLineId: null, buildingId: 'B', floorId: 'F0', spaceId: 'R1', position: { x: 8, y: 0, z: 5 }, rotationYDeg: 0, footprint: { width: 2, depth: 2, height: 2 }, modelKey: 'x', interactionRadius: 3, navNodeId: 'APPROACH_CNC-01', lifecycleStatus: 'ACTIVE', aliases: [], sopCodes: [], description: null, allowOverlap: false }];
    d.navNodes = [{ id: 'APPROACH_CNC-01', position: { x: 8, y: 0, z: 8 }, zoneId: 'Z1', kind: 'ASSET_APPROACH', label: 'a', floorId: 'F0', spaceId: 'R1' }];
    let s = editorReducer(initialEditorState, { type: 'load', doc: d });
    s = editorReducer(s, { type: 'nudge', refs: [{ type: 'asset', id: 'CNC-01' }], dx: 5, dz: 0 });
    expect(s.doc!.assetPlacements[0]).toMatchObject({ spaceId: 'R2', zoneId: 'Z2', position: { x: 13 } });
    expect(navNodes(s.doc!)[0]).toMatchObject({ spaceId: 'R2', position: { x: 13, z: 8 } });
    // moved outside every room: nothing is guessed
    s = editorReducer(s, { type: 'updateAsset', id: 'CNC-01', patch: { position: { x: 50, y: 0, z: 5 } } });
    expect(s.doc!.assetPlacements[0]).toMatchObject({ spaceId: 'R2', zoneId: 'Z2' });
  });
  it('overlapping rooms are never resolved by guessing', () => {
    const d = doc();
    d.spaces = [...d.spaces!, space('R4', 'F0', rect(8, 0, 12, 10))];
    d.assetPlacements = [{ assetId: 'CNC-01', name: 'CNC', equipmentType: 'X', makeModel: null, zoneId: 'Z1', productionLineId: null, buildingId: 'B', floorId: 'F0', spaceId: 'R1', position: { x: 9, y: 0, z: 5 }, rotationYDeg: 0, footprint: { width: 1, depth: 1, height: 1 }, modelKey: 'x', interactionRadius: 3, navNodeId: null, lifecycleStatus: 'ACTIVE', aliases: [], sopCodes: [], description: null, allowOverlap: false }];
    let s = editorReducer(initialEditorState, { type: 'load', doc: d });
    s = editorReducer(s, { type: 'nudge', refs: [{ type: 'asset', id: 'CNC-01' }], dx: 1, dz: 0 }); // x=10: R1 edge, R2 edge, R4
    expect(s.doc!.assetPlacements[0].spaceId).toBe('R1');
  });
  it('archives and restores a published wall (isActive) and the change is undoable', () => {
    let s = load();
    s = editorReducer(s, { type: 'archive', refs: [{ type: 'wall', id: 'W0' }] });
    expect((s.doc!.walls.interior[0] as { isActive?: boolean }).isActive).toBe(false);
    s = editorReducer(s, { type: 'restore', refs: [{ type: 'wall', id: 'W0' }] });
    expect((s.doc!.walls.interior[0] as { isActive?: boolean }).isActive).toBe(true);
  });
});
