/** Pure editor state: draft document, selection and an undo/redo command stack (>= 100 steps). */
import type { AssetPlacement, Building, Floor, NavEdge, NavNode, Space, StructuralElement, WallOpening, WallSegment, Zone } from '@/types/contracts';
import { areaOf, newId, rectOf, resolvePlacement, round2, sameRef, toGeom, type DraftDoc, type Rect, type Ref } from './model';
import { applySuggestion, edgeId, navEdges, navNodes, syncVertical, type NavSuggestion } from './nav';

export const HISTORY_LIMIT = 200;

export interface EditorState {
  doc: DraftDoc | null;
  /** The document as last loaded from / saved to the server (dirty = doc !== saved). */
  saved: DraftDoc | null;
  selection: Ref[];
  past: DraftDoc[];
  future: DraftDoc[];
  /** Consecutive actions with the same key collapse into one undo step (drags, nudges). */
  gesture: string | null;
  /** Ids created in this session (tags stay editable until published). */
  created: string[];
}

export const initialEditorState: EditorState = { doc: null, saved: null, selection: [], past: [], future: [], gesture: null, created: [] };

export type EditorAction =
  | { type: 'load'; doc: DraftDoc }
  | { type: 'markSaved'; doc?: DraftDoc }
  | { type: 'select'; refs: Ref[]; additive?: boolean }
  | { type: 'endGesture' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'addSpace'; space: Space }
  | { type: 'updateSpace'; id: string; patch: Partial<Omit<Space, 'id'>>; gesture?: string }
  | { type: 'setSpaceRect'; id: string; rect: Rect; gesture?: string }
  | { type: 'addAsset'; asset: AssetPlacement }
  | { type: 'updateAsset'; id: string; patch: Partial<AssetPlacement>; gesture?: string }
  | { type: 'addWall'; wall: WallSegment }
  | { type: 'updateWall'; id: string; patch: Partial<WallSegment>; gesture?: string }
  | { type: 'removeWall'; id: string }
  | { type: 'addOpening'; wallId: string; opening: WallOpening }
  | { type: 'updateOpening'; wallId: string; index: number; patch: Partial<WallOpening> }
  | { type: 'removeOpening'; wallId: string; index: number }
  | { type: 'addElement'; element: StructuralElement }
  | { type: 'updateElement'; id: string; patch: Partial<StructuralElement>; gesture?: string }
  | { type: 'addFloor'; floor: Floor }
  | { type: 'updateFloor'; id: string; patch: Partial<Floor> }
  | { type: 'updateBuilding'; id: string; patch: Record<string, unknown> }
  | { type: 'addBuilding'; building: Building; floor: Floor; zone?: Zone }
  | { type: 'addZone'; zone: Zone }
  | { type: 'updateZone'; id: string; patch: Partial<Zone>; gesture?: string }
  | { type: 'addNode'; node: NavNode }
  | { type: 'updateNode'; id: string; patch: Partial<NavNode>; gesture?: string }
  | { type: 'removeNode'; id: string }
  | { type: 'addEdge'; edge: NavEdge }
  | { type: 'updateEdge'; id: string; patch: Partial<NavEdge> }
  | { type: 'removeEdge'; id: string }
  | { type: 'applyNavigation'; suggestion: NavSuggestion }
  | { type: 'nudge'; refs: Ref[]; dx: number; dz: number }
  | { type: 'moveSpaceWithAssets'; id: string; rect: Rect }
  | { type: 'archive'; refs: Ref[] }
  | { type: 'restore'; refs: Ref[] }
  | { type: 'duplicate'; refs: Ref[]; offset?: number };

const allWalls = (d: DraftDoc) => [...d.walls.exterior, ...d.walls.interior];

function mapWalls(doc: DraftDoc, fn: (w: WallSegment) => WallSegment): DraftDoc {
  return { ...doc, walls: { exterior: doc.walls.exterior.map(fn), interior: doc.walls.interior.map(fn) } };
}

function shiftGeom(g: Space['geometry'], dx: number, dz: number): Space['geometry'] {
  if (g.kind === 'RECT') return { ...g, x0: round2(g.x0 + dx), x1: round2(g.x1 + dx), z0: round2(g.z0 + dz), z1: round2(g.z1 + dz) };
  return { ...g, points: g.points.map(([x, z]) => [round2(x + dx), round2(z + dz)] as [number, number]) };
}

function applyEdit(doc: DraftDoc, a: EditorAction): DraftDoc {
  switch (a.type) {
    case 'addSpace':
      return { ...doc, spaces: [...(doc.spaces ?? []), a.space] };
    case 'updateSpace':
      return { ...doc, spaces: (doc.spaces ?? []).map((s) => (s.id === a.id ? { ...s, ...a.patch } : s)) };
    case 'setSpaceRect':
      return { ...doc, spaces: (doc.spaces ?? []).map((s) => (s.id === a.id ? { ...s, geometry: toGeom(a.rect), areaSqM: areaOf(a.rect) } : s)) };
    case 'addAsset':
      return { ...doc, assetPlacements: [...doc.assetPlacements, a.asset] };
    case 'updateAsset': {
      const old = doc.assetPlacements.find((x) => x.assetId === a.id);
      const next = { ...doc, assetPlacements: doc.assetPlacements.map((x) => (x.assetId === a.id ? { ...x, ...a.patch } : x)) };
      if (old && a.patch.position && !a.patch.spaceId) return reassignAsset(next, a.id, a.patch.position.x - old.position.x, a.patch.position.z - old.position.z);
      return next;
    }
    case 'addWall':
      return { ...doc, walls: { ...doc.walls, interior: [...doc.walls.interior, a.wall] } };
    case 'updateWall':
      return mapWalls(doc, (w) => (w.id === a.id ? { ...w, ...a.patch } : w));
    case 'removeWall':
      return { ...doc, walls: { exterior: doc.walls.exterior.filter((w) => w.id !== a.id), interior: doc.walls.interior.filter((w) => w.id !== a.id) } };
    case 'addOpening':
      return mapWalls(doc, (w) => (w.id === a.wallId ? { ...w, openings: [...w.openings, a.opening] } : w));
    case 'updateOpening':
      return mapWalls(doc, (w) => (w.id === a.wallId ? { ...w, openings: w.openings.map((o, i) => (i === a.index ? { ...o, ...a.patch } : o)) } : w));
    case 'removeOpening':
      return mapWalls(doc, (w) => (w.id === a.wallId ? { ...w, openings: w.openings.filter((_, i) => i !== a.index) } : w));
    case 'addElement':
      return syncVertical({ ...doc, structuralElements: [...(doc.structuralElements ?? []), a.element] }, a.element.id);
    case 'updateElement':
      return syncVertical({ ...doc, structuralElements: (doc.structuralElements ?? []).map((e) => (e.id === a.id ? { ...e, ...a.patch } : e)) }, a.id);
    case 'addFloor':
      return { ...doc, floors: [...(doc.floors ?? []), a.floor] };
    case 'updateFloor':
      return { ...doc, floors: (doc.floors ?? []).map((f) => (f.id === a.id ? { ...f, ...a.patch } : f)) };
    case 'updateBuilding':
      return { ...doc, buildings: doc.buildings.map((b) => (b.id === a.id ? { ...b, ...a.patch } : b)) };
    case 'addBuilding':
      return { ...doc, buildings: [...doc.buildings, a.building], floors: [...(doc.floors ?? []), a.floor], zones: a.zone ? [...doc.zones, a.zone] : doc.zones };
    case 'addZone':
      return { ...doc, zones: [...doc.zones, a.zone] };
    case 'updateZone':
      return { ...doc, zones: doc.zones.map((z) => (z.id === a.id ? { ...z, ...a.patch } : z)) };
    case 'addNode':
      return { ...doc, navNodes: [...navNodes(doc), a.node] };
    case 'updateNode':
      return { ...doc, navNodes: navNodes(doc).map((n) => (n.id === a.id ? { ...n, ...a.patch } : n)) };
    case 'removeNode':
      return { ...doc, navNodes: navNodes(doc).filter((n) => n.id !== a.id), navEdges: navEdges(doc).filter((e) => e.from !== a.id && e.to !== a.id) };
    case 'addEdge':
      return { ...doc, navEdges: [...navEdges(doc), a.edge] };
    case 'updateEdge':
      return { ...doc, navEdges: navEdges(doc).map((e) => (edgeId(e) === a.id ? { ...e, ...a.patch } : e)) };
    case 'removeEdge':
      return { ...doc, navEdges: navEdges(doc).filter((e) => edgeId(e) !== a.id) };
    case 'applyNavigation':
      return applySuggestion(doc, a.suggestion);
    case 'nudge':
      return nudge(doc, a.refs, a.dx, a.dz);
    case 'moveSpaceWithAssets': {
      const sp = (doc.spaces ?? []).find((s) => s.id === a.id);
      if (!sp) return doc;
      const old = rectOf(sp.geometry);
      const dx = a.rect.x0 - old.x0;
      const dz = a.rect.z0 - old.z0;
      return {
        ...doc,
        spaces: (doc.spaces ?? []).map((s) => (s.id === a.id ? { ...s, geometry: toGeom(a.rect), areaSqM: areaOf(a.rect) } : s)),
        assetPlacements: doc.assetPlacements.map((x) =>
          x.spaceId === a.id ? { ...x, position: { ...x.position, x: round2(x.position.x + dx), z: round2(x.position.z + dz) } } : x,
        ),
      };
    }
    case 'archive':
      return setActive(doc, a.refs, false);
    case 'restore':
      return setActive(doc, a.refs, true);
    default:
      return doc;
  }
}

/**
 * After a machine moved by (dx, dz): re-derive its space (and that space's zone) from the rectangle geometry when
 * exactly one active space contains it; never guess between several or none (the validator reports those).
 * A generated approach node travels with the machine.
 */
export function reassignAsset(doc: DraftDoc, assetId: string, dx: number, dz: number): DraftDoc {
  const a = doc.assetPlacements.find((x) => x.assetId === assetId);
  if (!a) return doc;
  const res = resolvePlacement(doc, a);
  let next: AssetPlacement = a;
  if (res.kind === 'one') {
    next = { ...a, spaceId: res.space.id, floorId: res.space.floorId, ...(res.space.zoneId ? { zoneId: res.space.zoneId } : {}) };
  }
  const approachId = `APPROACH_${assetId}`;
  const moveNode = (dx || dz) && navNodes(doc).some((n) => n.id === approachId && a.navNodeId === approachId);
  return {
    ...doc,
    assetPlacements: doc.assetPlacements.map((x) => (x.assetId === assetId ? next : x)),
    navNodes: moveNode
      ? navNodes(doc).map((n) => (n.id === approachId ? { ...n, position: { ...n.position, x: round2(n.position.x + dx), z: round2(n.position.z + dz) }, spaceId: next.spaceId, floorId: next.floorId } : n))
      : doc.navNodes,
  };
}

function nudge(doc: DraftDoc, refs: Ref[], dx: number, dz: number): DraftDoc {
  let d = doc;
  for (const r of refs) {
    if (r.type === 'space') d = { ...d, spaces: (d.spaces ?? []).map((s) => (s.id === r.id ? { ...s, geometry: shiftGeom(s.geometry, dx, dz) } : s)) };
    else if (r.type === 'asset') {
      d = { ...d, assetPlacements: d.assetPlacements.map((x) => (x.assetId === r.id ? { ...x, position: { ...x.position, x: round2(x.position.x + dx), z: round2(x.position.z + dz) } } : x)) };
      d = reassignAsset(d, r.id, dx, dz);
    } else if (r.type === 'node') d = { ...d, navNodes: navNodes(d).map((n) => (n.id === r.id ? { ...n, position: { ...n.position, x: round2(n.position.x + dx), z: round2(n.position.z + dz) } } : n)) };
    else if (r.type === 'element') d = syncVertical({ ...d, structuralElements: (d.structuralElements ?? []).map((e) => (e.id === r.id ? { ...e, geometry: shiftGeom(e.geometry, dx, dz) } : e)) }, r.id);
    else if (r.type === 'wall')
      d = mapWalls(d, (w) => (w.id === r.id ? { ...w, from: [round2(w.from[0] + dx), round2(w.from[1] + dz)], to: [round2(w.to[0] + dx), round2(w.to[1] + dz)] } : w));
  }
  return d;
}

function setActive(doc: DraftDoc, refs: Ref[], active: boolean): DraftDoc {
  let d = doc;
  for (const r of refs) {
    if (r.type === 'space') d = { ...d, spaces: (d.spaces ?? []).map((s) => (s.id === r.id ? { ...s, isActive: active } : s)) };
    else if (r.type === 'asset') d = { ...d, assetPlacements: d.assetPlacements.map((x) => (x.assetId === r.id ? { ...x, lifecycleStatus: active ? 'ACTIVE' : 'RETIRED' } : x)) };
    else if (r.type === 'element') d = syncVertical({ ...d, structuralElements: (d.structuralElements ?? []).map((e) => (e.id === r.id ? { ...e, isActive: active } : e)) }, r.id);
    else if (r.type === 'wall') d = mapWalls(d, (w) => (w.id === r.id ? ({ ...w, isActive: active } as WallSegment) : w));
    else if (r.type === 'floor') d = { ...d, floors: (d.floors ?? []).map((f) => (f.id === r.id ? { ...f, isActive: active } : f)) };
  }
  return d;
}

function duplicate(doc: DraftDoc, refs: Ref[], offset: number): { doc: DraftDoc; created: Ref[] } {
  let d = doc;
  const created: Ref[] = [];
  for (const r of refs) {
    if (r.type === 'space') {
      const s = (d.spaces ?? []).find((x) => x.id === r.id);
      if (!s) continue;
      const id = newId('SP', (d.spaces ?? []).map((x) => x.id));
      d = { ...d, spaces: [...(d.spaces ?? []), { ...s, id, name: `${s.name} copy`, code: id.slice(0, 32), geometry: shiftGeom(s.geometry, offset, offset), isActive: true }] };
      created.push({ type: 'space', id });
    } else if (r.type === 'asset') {
      const x = d.assetPlacements.find((y) => y.assetId === r.id);
      if (!x) continue;
      const prefix = x.assetId.replace(/-?[A-Z]?\d+$/, '') || 'EQ';
      let n = 1;
      let id = `${prefix}-${String(n).padStart(2, '0')}`;
      const ids = new Set(d.assetPlacements.map((y) => y.assetId));
      while (ids.has(id)) id = `${prefix}-${String(++n).padStart(2, '0')}`;
      d = { ...d, assetPlacements: [...d.assetPlacements, { ...x, assetId: id, navNodeId: null, aliases: [], position: { ...x.position, x: round2(x.position.x + offset), z: round2(x.position.z + offset) }, lifecycleStatus: 'ACTIVE' }] };
      created.push({ type: 'asset', id });
    } else if (r.type === 'wall') {
      const w = allWalls(d).find((y) => y.id === r.id);
      if (!w) continue;
      const id = newId('W', allWalls(d).map((y) => y.id));
      d = { ...d, walls: { ...d.walls, interior: [...d.walls.interior, { ...w, id, from: [w.from[0] + offset, w.from[1] + offset], to: [w.to[0] + offset, w.to[1] + offset], openings: w.openings.map((o, i) => ({ ...o, id: `${id}_O${i + 1}` })) }] } };
      created.push({ type: 'wall', id });
    } else if (r.type === 'element') {
      const e = (d.structuralElements ?? []).find((y) => y.id === r.id);
      if (!e) continue;
      const id = newId(e.kind === 'ELEVATOR' ? 'LIFT' : 'ST', (d.structuralElements ?? []).map((y) => y.id));
      d = { ...d, structuralElements: [...(d.structuralElements ?? []), { ...e, id, name: `${e.name} copy`, geometry: shiftGeom(e.geometry, offset, offset), endpoints: [] }] };
      created.push({ type: 'element', id });
    }
  }
  return { doc: d, created };
}

function push(state: EditorState, next: DraftDoc, gesture: string | null, extra: Partial<EditorState> = {}): EditorState {
  if (!state.doc || next === state.doc) return { ...state, ...extra };
  const coalesce = gesture !== null && state.gesture === gesture && state.past.length > 0;
  const past = coalesce ? state.past : [...state.past, state.doc].slice(-HISTORY_LIMIT);
  return { ...state, ...extra, doc: next, past, future: [], gesture };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'load':
      return { ...initialEditorState, doc: action.doc, saved: action.doc };
    case 'markSaved':
      return { ...state, saved: action.doc ?? state.doc };
    case 'select': {
      if (!action.additive) return { ...state, selection: action.refs, gesture: null };
      let sel = state.selection;
      for (const r of action.refs) sel = sel.some((s) => sameRef(s, r)) ? sel.filter((s) => !sameRef(s, r)) : [...sel, r];
      return { ...state, selection: sel, gesture: null };
    }
    case 'endGesture':
      return { ...state, gesture: null };
    case 'undo': {
      if (!state.doc || !state.past.length) return state;
      return { ...state, doc: state.past[state.past.length - 1], past: state.past.slice(0, -1), future: [state.doc, ...state.future], gesture: null };
    }
    case 'redo': {
      if (!state.doc || !state.future.length) return state;
      const [next, ...rest] = state.future;
      return { ...state, doc: next, past: [...state.past, state.doc], future: rest, gesture: null };
    }
    case 'duplicate': {
      if (!state.doc) return state;
      const { doc, created } = duplicate(state.doc, action.refs, action.offset ?? 1);
      return push(state, doc, null, { selection: created, created: [...state.created, ...created.map((c) => c.id)] });
    }
    case 'addSpace':
      return state.doc ? push(state, applyEdit(state.doc, action), null, { selection: [{ type: 'space', id: action.space.id }], created: [...state.created, action.space.id] }) : state;
    case 'addAsset':
      return state.doc ? push(state, applyEdit(state.doc, action), null, { selection: [{ type: 'asset', id: action.asset.assetId }], created: [...state.created, action.asset.assetId] }) : state;
    case 'addWall':
      return state.doc ? push(state, applyEdit(state.doc, action), null, { selection: [{ type: 'wall', id: action.wall.id }], created: [...state.created, action.wall.id] }) : state;
    case 'addElement':
      return state.doc ? push(state, applyEdit(state.doc, action), null, { selection: [{ type: 'element', id: action.element.id }], created: [...state.created, action.element.id] }) : state;
    case 'addFloor':
      return state.doc ? push(state, applyEdit(state.doc, action), null, { selection: [{ type: 'floor', id: action.floor.id }], created: [...state.created, action.floor.id] }) : state;
    case 'addBuilding':
      return state.doc ? push(state, applyEdit(state.doc, action), null, { selection: [{ type: 'building', id: action.building.id }], created: [...state.created, action.building.id, action.floor.id] }) : state;
    case 'addZone':
      return state.doc ? push(state, applyEdit(state.doc, action), null, { selection: [{ type: 'zone', id: action.zone.id }], created: [...state.created, action.zone.id] }) : state;
    case 'addNode':
      return state.doc ? push(state, applyEdit(state.doc, action), null, { selection: [{ type: 'node', id: action.node.id }], created: [...state.created, action.node.id] }) : state;
    case 'addEdge':
      return state.doc ? push(state, applyEdit(state.doc, action), null, { selection: [{ type: 'edge', id: `${action.edge.from}->${action.edge.to}` }] }) : state;
    case 'removeNode':
    case 'removeEdge':
      return state.doc ? push(state, applyEdit(state.doc, action), null, { selection: [] }) : state;
    case 'updateNode':
    case 'updateZone':
    case 'updateSpace':
    case 'setSpaceRect':
    case 'updateAsset':
    case 'updateWall':
    case 'updateElement':
      return state.doc ? push(state, applyEdit(state.doc, action), action.gesture ?? null) : state;
    case 'nudge':
      return state.doc ? push(state, applyEdit(state.doc, action), `nudge:${action.refs.map((r) => r.id).join(',')}`) : state;
    default:
      return state.doc ? push(state, applyEdit(state.doc, action), null) : state;
  }
}

export const isDirty = (s: EditorState) => !!s.doc && s.doc !== s.saved;
export const canUndo = (s: EditorState) => s.past.length > 0;
export const canRedo = (s: EditorState) => s.future.length > 0;
