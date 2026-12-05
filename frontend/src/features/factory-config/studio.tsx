/** Editor controller: reducer state + view state (building/floor/tool) + guarded edits, shared via context. */
import { createContext, useCallback, useContext, useMemo, useReducer, useState, type ReactNode } from 'react';
import type { AssetPlacement, Building, EquipmentTypeInfo, Floor, NavNode, Space, SpaceType, StructuralElement, WallSegment, Zone } from '@/types/contracts';
import { toast } from '@/store/toastStore';
import {
  areaOf,
  assetsOutside,
  floorsOf,
  newId,
  rectOf,
  round2,
  snap,
  spaceAt,
  suggestTag,
  toGeom,
  type DraftDoc,
  type Rect,
  type Ref,
} from './model';
import { blockingWalls, edgeId, navEdges, navNodes } from './nav';
import { editorReducer, initialEditorState, type EditorAction, type EditorState } from './reducer';

export type Tool = 'select' | 'room' | 'wall' | 'door' | 'machine' | 'stairs' | 'lift' | 'node' | 'edge';

export const slugId = (name: string) => name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

export interface BlockedChange {
  spaceId: string;
  rect: Rect;
  assets: AssetPlacement[];
  /** 'move' offers an explicit "move machines too"; 'resize' only blocks. */
  kind: 'move' | 'resize';
}

export interface StudioCtx {
  state: EditorState;
  doc: DraftDoc;
  dispatch: (a: EditorAction) => void;
  readOnly: boolean;
  buildingId: string | null;
  floorId: string | null;
  setBuildingId: (id: string) => void;
  setFloorId: (id: string) => void;
  tool: Tool;
  setTool: (t: Tool) => void;
  equipment: EquipmentTypeInfo[];
  machineType: string | null;
  setMachineType: (code: string | null) => void;
  blocked: BlockedChange | null;
  clearBlocked: () => void;
  highlight: Ref | null;
  setHighlight: (r: Ref | null) => void;
  /** Apply a space rectangle; opens the blocking dialog instead when machines would end up outside. */
  setSpaceRect: (id: string, rect: Rect, kind?: 'move' | 'resize', gesture?: string) => boolean;
  addSpace: (rect: Rect, type?: SpaceType) => void;
  addWall: (from: [number, number], to: [number, number]) => void;
  addOpening: (wallId: string, offset: number) => void;
  addVertical: (kind: 'STAIRS' | 'ELEVATOR', rect: Rect) => void;
  placeMachine: (x: number, z: number) => void;
  addFloor: (name: string, elevationM: number, heightM: number) => void;
  archiveSelection: () => void;
  rotateSelection: (deg: number) => void;
  showNav: boolean;
  setShowNav: (v: boolean) => void;
  /** First node chosen by the Edge tool, waiting for the second. */
  edgeFrom: string | null;
  setEdgeFrom: (id: string | null) => void;
  addNavNode: (x: number, z: number) => void;
  connectNodes: (fromId: string, toId: string) => boolean;
  /** Returns an error message, or null when the building (with a ground floor and a main zone) was added. */
  addBuilding: (v: { name: string; rect: Rect; floorHeightM: number }) => string | null;
  addZone: (v: { name: string; zoneType: Zone['zoneType']; rect: Rect }) => string | null;
}

const Ctx = createContext<StudioCtx | null>(null);
export function useStudio(): StudioCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useStudio outside StudioProvider');
  return c;
}

export function useEditorState() {
  return useReducer(editorReducer, initialEditorState);
}

export function StudioProvider({
  state,
  dispatch,
  doc,
  readOnly,
  equipment,
  children,
}: {
  state: EditorState;
  dispatch: (a: EditorAction) => void;
  doc: DraftDoc;
  readOnly: boolean;
  equipment: EquipmentTypeInfo[];
  children: ReactNode;
}) {
  const [buildingId, setBuildingIdRaw] = useState<string | null>(doc.buildings[0]?.id ?? null);
  const [floorId, setFloorId] = useState<string | null>(() => floorsOf(doc, doc.buildings[0]?.id ?? null)[0]?.id ?? null);
  const [tool, setToolRaw] = useState<Tool>('select');
  const [machineType, setMachineType] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<BlockedChange | null>(null);
  const [highlight, setHighlight] = useState<Ref | null>(null);
  const [showNav, setShowNav] = useState(true);
  const [edgeFrom, setEdgeFrom] = useState<string | null>(null);

  const setBuildingId = useCallback(
    (id: string) => {
      setBuildingIdRaw(id);
      setFloorId(floorsOf(doc, id)[0]?.id ?? null);
    },
    [doc],
  );
  const setTool = useCallback((t: Tool) => {
    setToolRaw(readOnly ? 'select' : t);
    setEdgeFrom(null);
  }, [readOnly]);

  const floor = useMemo(() => (doc.floors ?? []).find((f) => f.id === floorId) ?? null, [doc, floorId]);

  const setSpaceRect = useCallback(
    (id: string, rect: Rect, kind: 'move' | 'resize' = 'resize', gesture?: string) => {
      const out = assetsOutside(doc, id, rect);
      const old = (doc.spaces ?? []).find((s) => s.id === id);
      // A pure move keeps machines inside by construction only if they move too; never do that silently.
      const movedOnly = old && kind === 'move';
      if (out.length || (movedOnly && doc.assetPlacements.some((a) => a.spaceId === id && a.lifecycleStatus !== 'RETIRED'))) {
        const affected = out.length ? out : doc.assetPlacements.filter((a) => a.spaceId === id && a.lifecycleStatus !== 'RETIRED');
        setBlocked({ spaceId: id, rect, assets: affected, kind });
        return false;
      }
      dispatch({ type: 'setSpaceRect', id, rect, gesture });
      return true;
    },
    [doc, dispatch],
  );

  const value = useMemo<StudioCtx>(() => {
    const spaces = doc.spaces ?? [];
    return {
      state,
      doc,
      dispatch,
      readOnly,
      buildingId,
      floorId,
      setBuildingId,
      setFloorId,
      tool,
      setTool,
      equipment,
      machineType,
      setMachineType,
      blocked,
      clearBlocked: () => setBlocked(null),
      highlight,
      setHighlight,
      setSpaceRect,
      addSpace: (rect, type = 'ROOM') => {
        if (!floor) return;
        const id = newId('SP', spaces.map((s) => s.id));
        const n = spaces.filter((s) => s.floorId === floor.id).length + 1;
        const space: Space = {
          id,
          floorId: floor.id,
          zoneId: null,
          name: `Room ${n}`,
          code: id.slice(0, 32),
          spaceType: type,
          geometry: toGeom(rect),
          areaSqM: areaOf(rect),
          ceilingHeightM: floor.floorToCeilingHeightM,
          floorMaterial: null,
          allowOverlap: false,
          isActive: true,
        };
        dispatch({ type: 'addSpace', space });
      },
      addWall: (from, to) => {
        if (!floor) return;
        const all = [...doc.walls.exterior, ...doc.walls.interior];
        const wall: WallSegment = { id: newId('W', all.map((w) => w.id)), from, to, height: floor.floorToCeilingHeightM, material: 'BLOCKWORK', floorId: floor.id, thicknessM: 0.2, openings: [] };
        dispatch({ type: 'addWall', wall });
      },
      addOpening: (wallId, offset) => {
        const wall = [...doc.walls.exterior, ...doc.walls.interior].find((w) => w.id === wallId);
        if (!wall) return;
        const len = Math.hypot(wall.to[0] - wall.from[0], wall.to[1] - wall.from[1]);
        const from = round2(Math.min(Math.max(snap(offset - 0.5), 0), Math.max(len - 1, 0)));
        const to = round2(Math.min(from + 1, len));
        dispatch({ type: 'addOpening', wallId, opening: { id: `${wallId}_O${wall.openings.length + 1}`, from, to, kind: 'DOOR', label: 'Door' } });
      },
      addVertical: (kind, rect) => {
        if (!floor || !buildingId) return;
        const els = doc.structuralElements ?? [];
        const id = newId(kind === 'ELEVATOR' ? 'LIFT' : 'STAIR', els.map((e) => e.id));
        const el: StructuralElement = {
          id,
          buildingId,
          kind,
          name: kind === 'ELEVATOR' ? `Lift ${els.filter((e) => e.kind === 'ELEVATOR').length + 1}` : `Stair ${els.filter((e) => e.kind === 'STAIRS').length + 1}`,
          baseFloorId: floor.id,
          servesFloorIds: [floor.id],
          geometry: toGeom(rect),
          properties: kind === 'ELEVATOR' ? { capacityKg: 1000, travelTimeS: 12 } : { stepCount: 24 },
          endpoints: [],
          isActive: true,
        };
        dispatch({ type: 'addElement', element: el });
      },
      placeMachine: (x, z) => {
        if (!floor || !machineType) return;
        const t = equipment.find((e) => e.code === machineType);
        if (!t) return;
        const sp = spaceAt(doc, floor.id, x, z);
        if (!sp) {
          toast({ tone: 'warn', title: 'Place machines inside a room', body: 'Click inside a space on this floor.' });
          return;
        }
        const zoneId = sp.zoneId ?? doc.zones.find((zn) => zn.buildingId === floor.buildingId)?.id ?? doc.zones[0]?.id ?? '';
        const asset: AssetPlacement = {
          assetId: suggestTag(t.code, doc.assetPlacements.map((a) => a.assetId)),
          name: t.label,
          equipmentType: t.code,
          makeModel: null,
          zoneId,
          productionLineId: null,
          buildingId: floor.buildingId,
          floorId: floor.id,
          spaceId: sp.id,
          position: { x: round2(snap(x)), y: floor.elevationM, z: round2(snap(z)) },
          rotationYDeg: 0,
          footprint: { ...t.defaultFootprint },
          modelKey: t.defaultModelKey,
          interactionRadius: 3,
          navNodeId: null,
          lifecycleStatus: 'ACTIVE',
          aliases: [],
          sopCodes: [],
          description: null,
          allowOverlap: false,
        };
        dispatch({ type: 'addAsset', asset });
      },
      addFloor: (name, elevationM, heightM) => {
        if (!buildingId) return;
        const b = doc.buildings.find((x) => x.id === buildingId);
        const floors = doc.floors ?? [];
        const fl: Floor = {
          id: newId(`${buildingId}_F`, floors.map((f) => f.id)),
          buildingId,
          name,
          floorNumber: Math.max(-1, ...floors.filter((f) => f.buildingId === buildingId).map((f) => f.floorNumber)) + 1,
          elevationM,
          floorToCeilingHeightM: heightM,
          footprint: b ? toGeom({ x0: b.footprint[0], z0: b.footprint[1], x1: b.footprint[2], z1: b.footprint[3] }) : toGeom({ x0: 0, z0: 0, x1: 10, z1: 10 }),
          displayOrder: floors.length * 10,
          isActive: true,
        };
        dispatch({ type: 'addFloor', floor: fl });
        setFloorId(fl.id);
      },
      archiveSelection: () => {
        const refs = state.selection;
        // Walls created in this session are simply dropped; published walls are archived (isActive=false).
        const fresh = refs.filter((r) => r.type === 'wall' && state.created.includes(r.id));
        refs.filter((r) => r.type === 'node').forEach((r) => dispatch({ type: 'removeNode', id: r.id }));
        refs.filter((r) => r.type === 'edge').forEach((r) => dispatch({ type: 'removeEdge', id: r.id }));
        fresh.forEach((w) => dispatch({ type: 'removeWall', id: w.id }));
        const rest = refs.filter((r) => !fresh.includes(r) && r.type !== 'node' && r.type !== 'edge' && r.type !== 'zone' && r.type !== 'building');
        if (rest.length) dispatch({ type: 'archive', refs: rest });
        if (refs.some((r) => r.type === 'zone' || r.type === 'building')) toast({ tone: 'info', title: 'Zones and buildings are never deleted', body: 'Rename them or leave them unused.' });
      },
      showNav,
      setShowNav,
      edgeFrom,
      setEdgeFrom,
      addNavNode: (x, z) => {
        if (!floor) return;
        const nodes = navNodes(doc);
        const sp = spaceAt(doc, floor.id, x, z);
        // A ground-floor point outside the building footprint is site ground: no floor, kind OUTDOOR.
        const fp = rectOf(floor.footprint);
        const outside = floor.floorNumber === 0 && (x < fp.x0 || x > fp.x1 || z < fp.z0 || z > fp.z1);
        const node: NavNode = {
          id: newId(outside ? 'OUT' : 'NODE', nodes.map((n) => n.id)),
          position: { x: round2(snap(x)), y: outside ? 0 : floor.elevationM, z: round2(snap(z)) },
          floorId: outside ? null : floor.id,
          spaceId: sp?.id ?? null,
          zoneId: sp?.zoneId ?? null,
          kind: outside ? 'OUTDOOR' : 'JUNCTION',
          label: outside ? `Outdoor ${nodes.length + 1}` : `Node ${nodes.length + 1}`,
        };
        dispatch({ type: 'addNode', node });
      },
      connectNodes: (fromId, toId) => {
        const nodes = navNodes(doc);
        const a = nodes.find((n) => n.id === fromId);
        const b = nodes.find((n) => n.id === toId);
        if (!a || !b || a.id === b.id) return false;
        if (navEdges(doc).some((e) => (e.from === a.id && e.to === b.id) || (e.from === b.id && e.to === a.id))) {
          toast({ tone: 'warn', title: 'Those nodes are already connected' });
          return false;
        }
        if (a.floorId && b.floorId && a.floorId !== b.floorId) {
          toast({ tone: 'warn', title: 'Draw stairs or a lift for floor changes', body: 'Vertical links are created from the stair/lift and the floors it serves.' });
          return false;
        }
        const fid = a.floorId ?? b.floorId;
        const blockers = fid ? blockingWalls(doc, fid, [a.position.x, a.position.z], [b.position.x, b.position.z]) : [];
        if (blockers.length) toast({ tone: 'warn', title: `Route passes through ${blockers.map((w) => w.id).join(', ')}`, body: 'Move a node into a doorway; publishing is blocked until the route uses a door.' });
        dispatch({ type: 'addEdge', edge: { from: a.id, to: b.id, type: a.kind === 'DOOR' || b.kind === 'DOOR' ? 'DOOR' : 'WALK', costM: null, bidirectional: true, restricted: false, structuralElementId: null } });
        return true;
      },
      addBuilding: ({ name, rect, floorHeightM }) => {
        const id = slugId(name);
        if (!id) return 'Enter a building name.';
        if (doc.buildings.some((b) => b.id === id)) return `A building with code ${id} already exists.`;
        if (!(rect.x1 - rect.x0 >= 2) || !(rect.z1 - rect.z0 >= 2)) return 'The footprint must be at least 2 m by 2 m.';
        if (!(floorHeightM >= 2 && floorHeightM <= 20)) return 'Floor height must be between 2 and 20 m.';
        const fp = toGeom(rect);
        const building: Building = {
          id, name: name.trim(), floor: { id: `${id}_GF`, name: 'Ground Floor', level: 0 }, footprint: [rect.x0, rect.z0, rect.x1, rect.z1],
          eaveHeight: floorHeightM + 1, ridgeHeight: floorHeightM + 2.5, structuralGrid: { spacingX: 8, spacingZ: 8 },
          origin: { x: rect.x0, z: rect.z0 }, rotationDeg: 0, defaultFloorHeightM: floorHeightM, isActive: true,
        };
        const f: Floor = { id: `${id}_GF`, buildingId: id, name: 'Ground Floor', floorNumber: 0, elevationM: 0, floorToCeilingHeightM: floorHeightM, footprint: fp, displayOrder: 0, isActive: true };
        const zone = { id: `${id}_MAIN`, name: `${name.trim()} main area`, buildingId: id, zoneType: 'PRODUCTION', bounds: [rect.x0, rect.z0, rect.x1, rect.z1], floorFinish: 'EPOXY_GREY', productionLines: [], description: '', assetIds: [], statusSummary: {} } as unknown as Zone;
        dispatch({ type: 'addBuilding', building, floor: f, zone });
        setBuildingIdRaw(id);
        setFloorId(f.id);
        return null;
      },
      addZone: ({ name, zoneType, rect }) => {
        if (!buildingId) return 'Select a building first.';
        const id = slugId(name);
        if (!id) return 'Enter a zone name.';
        if (doc.zones.some((z) => z.id === id)) return `A zone with code ${id} already exists.`;
        if (!(rect.x1 > rect.x0) || !(rect.z1 > rect.z0)) return 'Zone bounds need x from < x to and z from < z to.';
        const zone = { id, name: name.trim(), buildingId, zoneType, bounds: [rect.x0, rect.z0, rect.x1, rect.z1], floorFinish: 'EPOXY_GREY', productionLines: [], description: '', assetIds: [], statusSummary: {} } as unknown as Zone;
        dispatch({ type: 'addZone', zone });
        return null;
      },
      rotateSelection: (deg) => {
        for (const r of state.selection) {
          if (r.type !== 'asset') continue;
          const a = doc.assetPlacements.find((x) => x.assetId === r.id);
          if (a) dispatch({ type: 'updateAsset', id: r.id, patch: { rotationYDeg: (((a.rotationYDeg + deg) % 360) + 360) % 360 }, gesture: `rot:${r.id}` });
        }
      },
    };
  }, [state, doc, dispatch, readOnly, buildingId, floorId, floor, setBuildingId, tool, setTool, equipment, machineType, blocked, highlight, setSpaceRect, showNav, edgeFrom]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export { rectOf, edgeId };
