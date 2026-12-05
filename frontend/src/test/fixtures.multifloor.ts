/**
 * Shared multi-floor fixture (owned by the orchestrator; FACTORY_LAYOUT_CONTRACT.md §2).
 * The current demo plant as layout v2 (ground floors + compatibility spaces) plus the acceptance-scenario
 * First Floor of MAIN_FACTORY at 5 m: Testing Room, Control Room, corridor, Stair A, Lift 1 and CNC-C03.
 * Use it in scene, studio and minimap tests until the backend serves real v2 layouts.
 */
import type { Asset, FactoryLayout, Floor, NavEdge, NavNode, Space, StructuralElement, WallSegment } from '@/types/contracts';
import layoutJson from '@seed/factory_layout.json';
import { seedAssets, seedLayout } from '@/scene/dev/adapter';

const ZONE_BUILDING: Record<string, string> = Object.fromEntries(
  (layoutJson as { zones: { id: string; buildingId: string }[] }).zones.map((z) => [z.id, z.buildingId]),
);

const rect = (x0: number, z0: number, x1: number, z1: number) => ({ kind: 'RECT' as const, x0, z0, x1, z1 });
const area = (s: { x0: number; z0: number; x1: number; z1: number }) => (s.x1 - s.x0) * (s.z1 - s.z0);

export const FIRST_FLOOR_ID = 'MAIN_FACTORY_1F';
export const FIRST_FLOOR_ELEVATION = 5;

function zoneSpaceType(t: string): Space['spaceType'] {
  return ({ PRODUCTION: 'PRODUCTION', STORAGE: 'STORAGE', CIRCULATION: 'CORRIDOR', UTILITY: 'UTILITY', LAB: 'LAB', SUPPORT: 'MAINTENANCE', LOGISTICS: 'OPEN_AREA' } as const)[
    t as 'PRODUCTION'
  ] ?? 'OPEN_AREA';
}

export function multiFloorAssets(): Asset[] {
  const base = seedAssets().map((a) => ({ ...a, floorId: groundFloorOf(a.zoneId), spaceId: `SP_${a.zoneId}`, lifecycleStatus: 'ACTIVE' as const }));
  const cnc = base.find((a) => a.assetId === 'CNC-A01')!;
  const c03: Asset = {
    ...cnc,
    assetId: 'CNC-C03',
    name: 'CNC Milling Centre C',
    zoneId: 'MACHINING_HALL',
    zoneName: 'Machining Hall',
    productionLineId: null,
    position: { x: -30, y: FIRST_FLOOR_ELEVATION, z: -20 },
    rotation: { x: 0, y: 0, z: 0 },
    navNodeId: 'APPROACH_CNC-C03',
    viewPosition: { x: -30, y: FIRST_FLOOR_ELEVATION + 1.7, z: -15.5 },
    status: 'OPERATIONAL',
    openWorkOrderCount: 0,
    activeWorkOrder: null,
    aliases: [],
    floorId: FIRST_FLOOR_ID,
    spaceId: 'SP_1F_TESTING_ROOM',
    lifecycleStatus: 'ACTIVE',
  };
  return [...base, c03];
}

function groundFloorOf(zoneId: string): string {
  return `${ZONE_BUILDING[zoneId] ?? 'MAIN_FACTORY'}_GF`;
}

export function multiFloorLayout(assets: Asset[] = multiFloorAssets()): FactoryLayout {
  const v1 = seedLayout(assets.filter((a) => a.floorId !== FIRST_FLOOR_ID));
  const floors: Floor[] = v1.buildings.map((b, i) => ({
    id: b.floor.id,
    buildingId: b.id,
    name: 'Ground Floor',
    floorNumber: 0,
    elevationM: 0,
    floorToCeilingHeightM: b.id === 'MAIN_FACTORY' ? FIRST_FLOOR_ELEVATION : b.eaveHeight,
    footprint: rect(...b.footprint),
    displayOrder: i * 10,
    isActive: true,
  }));
  floors.push({
    id: FIRST_FLOOR_ID,
    buildingId: 'MAIN_FACTORY',
    name: 'First Floor',
    floorNumber: 1,
    elevationM: FIRST_FLOOR_ELEVATION,
    floorToCeilingHeightM: 4.5,
    footprint: rect(-48, -30, -8, 2),
    displayOrder: 1,
    isActive: true,
  });
  const gfOf = (buildingId: string) => `${buildingId}_GF`;
  const spaces: Space[] = v1.zones.map((z) => {
    const g = rect(...z.bounds);
    return {
      id: `SP_${z.id}`, floorId: gfOf(z.buildingId), zoneId: z.id, name: z.name, code: z.id.slice(0, 32),
      spaceType: zoneSpaceType(z.zoneType), geometry: g, areaSqM: area(g), ceilingHeightM: null,
      floorMaterial: z.floorFinish, allowOverlap: false, isActive: true,
    };
  });
  const firstFloorSpaces: [string, string, Space['spaceType'], ReturnType<typeof rect>, string | null][] = [
    ['SP_1F_TESTING_ROOM', 'Testing Room', 'LAB', rect(-48, -30, -20, -10), 'MACHINING_HALL'],
    ['SP_1F_CONTROL_ROOM', 'Control Room', 'OFFICE', rect(-20, -30, -8, -10), null],
    ['SP_1F_CORRIDOR', 'First Floor Corridor', 'CORRIDOR', rect(-48, -10, -8, -6), null],
  ];
  for (const [id, name, spaceType, g, zoneId] of firstFloorSpaces) {
    spaces.push({ id, floorId: FIRST_FLOOR_ID, zoneId, name, code: id.replace('SP_', ''), spaceType, geometry: g, areaSqM: area(g), ceilingHeightM: 4.5, floorMaterial: 'EPOXY_GREY', allowOverlap: false, isActive: true });
  }
  const tag = (w: WallSegment, floorId: string): WallSegment => ({ ...w, floorId });
  const firstFloorWalls: WallSegment[] = [
    { id: '1F_W_TEST_CORR', from: [-48, -10], to: [-20, -10], height: 4.5, material: 'BLOCKWORK', floorId: FIRST_FLOOR_ID, openings: [{ id: 'D_TEST', from: 12, to: 14, kind: 'DOOR', label: 'Testing Room door' }] },
    { id: '1F_W_CTRL_CORR', from: [-20, -10], to: [-8, -10], height: 4.5, material: 'GLAZED_PARTITION', floorId: FIRST_FLOOR_ID, openings: [{ id: 'D_CTRL', from: 5, to: 7, kind: 'DOOR', label: 'Control Room door' }] },
    { id: '1F_W_TEST_CTRL', from: [-20, -30], to: [-20, -10], height: 4.5, material: 'BLOCKWORK', floorId: FIRST_FLOOR_ID, openings: [] },
  ];
  const structuralElements: StructuralElement[] = [
    { id: 'STAIR_A', buildingId: 'MAIN_FACTORY', kind: 'STAIRS', name: 'Stair A', baseFloorId: 'MAIN_FACTORY_GF', servesFloorIds: ['MAIN_FACTORY_GF', FIRST_FLOOR_ID], geometry: rect(-46, -6, -42, 2), properties: { stepCount: 28 }, endpoints: [{ floorId: 'MAIN_FACTORY_GF', navNodeId: 'GF_STAIR_A' }, { floorId: FIRST_FLOOR_ID, navNodeId: '1F_STAIR_A' }], isActive: true },
    { id: 'LIFT_1', buildingId: 'MAIN_FACTORY', kind: 'ELEVATOR', name: 'Lift 1', baseFloorId: 'MAIN_FACTORY_GF', servesFloorIds: ['MAIN_FACTORY_GF', FIRST_FLOOR_ID], geometry: rect(-12, -6, -9, -3), properties: { capacityKg: 2000, travelTimeS: 12 }, endpoints: [{ floorId: 'MAIN_FACTORY_GF', navNodeId: 'GF_LIFT_1' }, { floorId: FIRST_FLOOR_ID, navNodeId: '1F_LIFT_1' }], isActive: true },
  ];
  const y = FIRST_FLOOR_ELEVATION;
  const newNodes: NavNode[] = [
    { id: 'GF_STAIR_A', position: { x: -44, y: 0, z: 3 }, zoneId: 'CENTRAL_AISLE', kind: 'STAIR_LANDING', label: 'Stair A (ground)', floorId: 'MAIN_FACTORY_GF', spaceId: 'SP_CENTRAL_AISLE' },
    { id: 'GF_LIFT_1', position: { x: -10.5, y: 0, z: -2 }, zoneId: 'CENTRAL_AISLE', kind: 'LIFT_LOBBY', label: 'Lift 1 (ground)', floorId: 'MAIN_FACTORY_GF', spaceId: 'SP_CENTRAL_AISLE' },
    { id: '1F_STAIR_A', position: { x: -44, y, z: -7 }, zoneId: null, kind: 'STAIR_LANDING', label: 'Stair A (first)', floorId: FIRST_FLOOR_ID, spaceId: 'SP_1F_CORRIDOR' },
    { id: '1F_LIFT_1', position: { x: -10.5, y, z: -7 }, zoneId: null, kind: 'LIFT_LOBBY', label: 'Lift 1 (first)', floorId: FIRST_FLOOR_ID, spaceId: 'SP_1F_CORRIDOR' },
    { id: '1F_CORR_MID', position: { x: -30, y, z: -8 }, zoneId: null, kind: 'AISLE', label: 'First floor corridor', floorId: FIRST_FLOOR_ID, spaceId: 'SP_1F_CORRIDOR' },
    { id: '1F_D_TEST', position: { x: -35, y, z: -10 }, zoneId: 'MACHINING_HALL', kind: 'DOOR', label: 'Testing Room door', floorId: FIRST_FLOOR_ID, spaceId: 'SP_1F_TESTING_ROOM' },
    { id: 'APPROACH_CNC-C03', position: { x: -30, y, z: -15.5 }, zoneId: 'MACHINING_HALL', kind: 'ASSET_APPROACH', label: 'CNC-C03', floorId: FIRST_FLOOR_ID, spaceId: 'SP_1F_TESTING_ROOM' },
  ];
  const nearestGround = (x: number, z: number) =>
    v1.navNodes.filter((n) => n.zoneId === 'CENTRAL_AISLE').sort((a, b) => Math.hypot(a.position.x - x, a.position.z - z) - Math.hypot(b.position.x - x, b.position.z - z))[0];
  const newEdges: NavEdge[] = [
    { from: nearestGround(-44, 3).id, to: 'GF_STAIR_A', type: 'WALK' },
    { from: nearestGround(-10.5, -2).id, to: 'GF_LIFT_1', type: 'WALK' },
    { from: 'GF_STAIR_A', to: '1F_STAIR_A', type: 'STAIRS', structuralElementId: 'STAIR_A' },
    { from: 'GF_LIFT_1', to: '1F_LIFT_1', type: 'ELEVATOR', structuralElementId: 'LIFT_1' },
    { from: '1F_STAIR_A', to: '1F_CORR_MID', type: 'WALK' },
    { from: '1F_LIFT_1', to: '1F_CORR_MID', type: 'WALK' },
    { from: '1F_CORR_MID', to: '1F_D_TEST', type: 'DOOR' },
    { from: '1F_D_TEST', to: 'APPROACH_CNC-C03', type: 'WALK' },
  ];
  return {
    ...v1,
    schemaVersion: 2,
    revision: { id: 'rev-fixture-2', number: 2, status: 'PUBLISHED', publishedAt: '2026-12-05T00:00:00Z', basedOnRevisionId: 'rev-fixture-1' },
    buildings: v1.buildings.map((b) => ({ ...b, origin: { x: b.footprint[0], z: b.footprint[1] }, rotationDeg: 0, defaultFloorHeightM: b.eaveHeight, isActive: true })),
    floors,
    spaces,
    walls: {
      exterior: v1.walls.exterior.map((w) => tag(w, w.from[0] >= 50 ? 'UTILITIES_BLOCK_GF' : 'MAIN_FACTORY_GF')),
      interior: [...v1.walls.interior.map((w) => tag(w, w.from[0] >= 50 ? 'UTILITIES_BLOCK_GF' : 'MAIN_FACTORY_GF')), ...firstFloorWalls],
    },
    structuralElements,
    navNodes: [...v1.navNodes.map((n) => ({ ...n, floorId: n.zoneId ? groundFloorOf(n.zoneId) : null })), ...newNodes],
    navEdges: [...v1.navEdges.map((e) => ({ ...e, type: 'WALK' as const })), ...newEdges],
  };
}
