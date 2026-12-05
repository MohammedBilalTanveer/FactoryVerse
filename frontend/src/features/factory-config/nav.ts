/**
 * Route-graph authoring helpers (pure): wall/opening crossing test (mirrors backend `integrity.crossing_problem`),
 * deterministic stair/lift landing synchronisation and the reviewable "candidate navigation graph" generator.
 * The backend validator stays authoritative; these helpers only keep authored drafts physically plausible.
 */
import type { NavEdge, NavNode, StructuralElement, WallSegment } from '@/types/contracts';
import { rectOf, round2, spaceAt, type DraftDoc, type Rect } from './model';

export const ROUTE_WIDTH_M = 0.8;
export const DOOR_KINDS = new Set(['DOOR', 'OPEN_BAY', 'MAIN_ENTRANCE', 'ROLLER_DOOR', 'PERSONNEL_DOOR', 'LOADING_DOCK']);
export type Pt = [number, number];
export type NodeKind = NavNode['kind'];

export const NODE_KINDS: NodeKind[] = ['ZONE_ENTRY', 'DOOR', 'JUNCTION', 'AISLE', 'ASSET_APPROACH', 'STAIR_LANDING', 'LIFT_LOBBY', 'ENTRANCE', 'OUTDOOR'];
export const EDGE_TYPES: NonNullable<NavEdge['type']>[] = ['WALK', 'DOOR', 'STAIRS', 'ELEVATOR', 'ACCESS_TRANSITION'];

export const edgeId = (e: Pick<NavEdge, 'from' | 'to'>) => `${e.from}->${e.to}`;
export const landingId = (elementId: string, floorId: string) => `${elementId}__${floorId}`;
export const navNodes = (d: DraftDoc): NavNode[] => d.navNodes ?? [];
export const navEdges = (d: DraftDoc): NavEdge[] => d.navEdges ?? [];
const allWalls = (d: DraftDoc): WallSegment[] => [...d.walls.exterior, ...d.walls.interior];
const activeWalls = (d: DraftDoc, floorId: string) => allWalls(d).filter((w) => w.floorId === floorId && (w as { isActive?: boolean }).isActive !== false);
const wallThickness = (w: WallSegment) => w.thicknessM ?? ((w as { kind?: string }).kind === 'EXTERIOR' ? 0.3 : 0.15);

/** u-range (metres from w0) of segment a-b inside the wall slab, or null (exact Liang-Barsky clip). */
export function wallSlabOverlap(a: Pt, b: Pt, w0: Pt, w1: Pt, thickness: number): [number, number] | null {
  const L = Math.hypot(w1[0] - w0[0], w1[1] - w0[1]);
  if (L <= 0) return null;
  const ux = (w1[0] - w0[0]) / L;
  const uz = (w1[1] - w0[1]) / L;
  const local = (p: Pt): Pt => [(p[0] - w0[0]) * ux + (p[1] - w0[1]) * uz, -(p[0] - w0[0]) * uz + (p[1] - w0[1]) * ux];
  const [au, av] = local(a);
  const [bu, bv] = local(b);
  const h = Math.max(thickness / 2 - 1e-6, 0);
  let t0 = 0;
  let t1 = 1;
  const clips: [number, number][] = [[-(bu - au), au], [bu - au, L - au], [-(bv - av), av + h], [bv - av, h - av]];
  for (const [p, q] of clips) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      t0 = Math.max(t0, r);
    } else {
      if (r < t0) return null;
      t1 = Math.min(t1, r);
    }
  }
  if (t0 > t1) return null;
  const u0 = au + t0 * (bu - au);
  const u1 = au + t1 * (bu - au);
  return [Math.min(u0, u1), Math.max(u0, u1)];
}

/** 'SOLID' = crosses the wall, 'NARROW' = only through an opening narrower than the route width, null = clear. */
export function crossingProblem(a: Pt, b: Pt, w: WallSegment): 'SOLID' | 'NARROW' | null {
  const ov = wallSlabOverlap(a, b, w.from, w.to, wallThickness(w));
  if (!ov) return null;
  for (const o of w.openings) {
    if (!DOOR_KINDS.has(o.kind) || typeof o.from !== 'number') continue;
    if (o.from - 0.01 <= ov[0] && ov[1] <= o.to + 0.01) return o.to - o.from < ROUTE_WIDTH_M - 1e-6 ? 'NARROW' : null;
  }
  return 'SOLID';
}

/** Walls of `floorId` that block the straight route a→b. */
export function blockingWalls(doc: DraftDoc, floorId: string, a: Pt, b: Pt): WallSegment[] {
  return activeWalls(doc, floorId).filter((w) => crossingProblem(a, b, w) !== null);
}

const at = (n: NavNode): Pt => [n.position.x, n.position.z];
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const hasPair = (edges: NavEdge[], a: string, b: string) => edges.some((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a));
const mkEdge = (from: string, to: string, type: NonNullable<NavEdge['type']> = 'WALK', structuralElementId: string | null = null): NavEdge => ({
  from, to, type, costM: null, bidirectional: true, restricted: false, structuralElementId,
});

/**
 * Keep the landing/lobby nodes and the STAIRS/ELEVATOR edges of one stair/lift in step with its served floors
 * and footprint. Ids are deterministic (`<elementId>__<floorId>`) so repeated runs never duplicate anything.
 */
export function syncVertical(doc: DraftDoc, elementId: string): DraftDoc {
  const el = (doc.structuralElements ?? []).find((e) => e.id === elementId);
  if (!el || (el.kind !== 'STAIRS' && el.kind !== 'ELEVATOR')) return doc;
  const prefix = `${el.id}__`;
  const floors = (doc.floors ?? [])
    .filter((f) => el.servesFloorIds.includes(f.id) && f.isActive)
    .sort((a, b) => a.floorNumber - b.floorNumber);
  const want = el.isActive && floors.length >= 2 ? floors : [];
  const wantIds = new Set(want.map((f) => landingId(el.id, f.id)));
  const r = rectOf(el.geometry);
  const cx = round2((r.x0 + r.x1) / 2);
  const cz = round2((r.z0 + r.z1) / 2);
  const kind: NodeKind = el.kind === 'ELEVATOR' ? 'LIFT_LOBBY' : 'STAIR_LANDING';

  const dropped = new Set(navNodes(doc).filter((n) => n.id.startsWith(prefix) && !wantIds.has(n.id)).map((n) => n.id));
  let nodes = navNodes(doc).filter((n) => !dropped.has(n.id));
  nodes = nodes.map((n) => (wantIds.has(n.id) ? { ...n, position: { ...n.position, x: cx, z: cz } } : n));
  for (const f of want) {
    const id = landingId(el.id, f.id);
    if (nodes.some((n) => n.id === id)) continue;
    const sp = spaceAt(doc, f.id, cx, cz);
    nodes.push({ id, position: { x: cx, y: f.elevationM, z: cz }, floorId: f.id, spaceId: sp?.id ?? null, zoneId: sp?.zoneId ?? null, kind, label: `${el.name} (${f.name})` });
  }
  const wantPairs = new Set<string>();
  for (let i = 0; i + 1 < want.length; i++) wantPairs.add(`${landingId(el.id, want[i].id)}->${landingId(el.id, want[i + 1].id)}`);
  let edges = navEdges(doc).filter((e) => !dropped.has(e.from) && !dropped.has(e.to));
  edges = edges.filter((e) => !(e.structuralElementId === el.id && !wantPairs.has(`${e.from}->${e.to}`)));
  for (const key of wantPairs) {
    const [from, to] = key.split('->');
    if (!hasPair(edges, from, to)) edges.push(mkEdge(from, to, el.kind === 'ELEVATOR' ? 'ELEVATOR' : 'STAIRS', el.id));
  }
  return { ...doc, navNodes: nodes, navEdges: edges };
}

export function syncAllVertical(doc: DraftDoc): DraftDoc {
  return (doc.structuralElements ?? []).reduce((d, e) => syncVertical(d, e.id), doc);
}

export interface NavSuggestion {
  nodes: NavNode[];
  edges: NavEdge[];
  notes: string[];
}

const NON_ROUTE = new Set(['ASSET_APPROACH']);
const isLanding = (n: NavNode) => n.kind === 'STAIR_LANDING' || n.kind === 'LIFT_LOBBY';

/**
 * Candidate route graph for one building: stair/lift landings, a route node per room, a door node per door
 * opening wired to the rooms on both sides, an outdoor link for ground-floor doors that open to the outside and
 * a wall-free link from every landing to the floor's network. Never changes or removes existing data.
 */
export function suggestNavigation(doc: DraftDoc, buildingId: string | null): NavSuggestion {
  let work = syncAllVertical(doc);
  const notes: string[] = [];
  const floors = (doc.floors ?? []).filter((f) => f.isActive && (!buildingId || f.buildingId === buildingId));
  const nodesOf = () => navNodes(work);
  const addNode = (n: NavNode) => { work = { ...work, navNodes: [...navNodes(work), n] }; };
  const addEdge = (e: NavEdge) => { if (!hasPair(navEdges(work), e.from, e.to)) work = { ...work, navEdges: [...navEdges(work), e] }; };
  const nearestClear = (floorId: string, from: Pt, exclude: Set<string>, pred: (n: NavNode) => boolean) =>
    nodesOf()
      .filter((n) => n.floorId === floorId && !exclude.has(n.id) && !NON_ROUTE.has(n.kind) && pred(n))
      .map((n) => ({ n, d: dist(from, at(n)) }))
      .sort((a, b) => a.d - b.d || a.n.id.localeCompare(b.n.id))
      .find(({ n }) => blockingWalls(work, floorId, from, at(n)).length === 0)?.n;

  for (const f of floors) {
    // 1. a route node in every room that has none
    for (const s of (doc.spaces ?? []).filter((x) => x.floorId === f.id && x.isActive)) {
      const r = rectOf(s.geometry);
      const has = nodesOf().some((n) => n.floorId === f.id && !NON_ROUTE.has(n.kind) && !isLanding(n) && (n.spaceId === s.id || (n.position.x >= r.x0 && n.position.x <= r.x1 && n.position.z >= r.z0 && n.position.z <= r.z1)));
      if (has) continue;
      addNode({ id: `ROOM_${s.id}`, position: { x: round2((r.x0 + r.x1) / 2), y: f.elevationM, z: round2((r.z0 + r.z1) / 2) }, floorId: f.id, spaceId: s.id, zoneId: s.zoneId, kind: 'ZONE_ENTRY', label: `${s.name} access` });
    }
    // 2. door nodes wired to both sides
    for (const w of activeWalls(work, f.id)) {
      const len = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1;
      const ux = (w.to[0] - w.from[0]) / len;
      const uz = (w.to[1] - w.from[1]) / len;
      const nx = -uz;
      const nz = ux;
      const reach = wallThickness(w) / 2 + 0.7;
      w.openings.forEach((o, i) => {
        if (!DOOR_KINDS.has(o.kind) || o.to - o.from < ROUTE_WIDTH_M) return;
        const mid = (o.from + o.to) / 2;
        const pos: Pt = [round2(w.from[0] + ux * mid), round2(w.from[1] + uz * mid)];
        const id = `DOOR_${w.id}_${o.id ?? i + 1}`;
        if (!nodesOf().some((n) => n.id === id)) addNode({ id, position: { x: pos[0], y: f.elevationM, z: pos[1] }, floorId: f.id, spaceId: null, zoneId: null, kind: 'DOOR', label: o.label || 'Door' });
        for (const side of [1, -1]) {
          // Look for the room on this side at growing distances so a door in a gap or corridor still links up.
          let sp: ReturnType<typeof spaceAt>;
          for (const d of [reach, 1.5, 2.5]) {
            sp = spaceAt(work, f.id, pos[0] + nx * d * side, pos[1] + nz * d * side);
            if (sp) break;
          }
          if (sp) {
            const r = rectOf(sp.geometry);
            const target = nearestClear(f.id, pos, new Set([id]), (n) => !isLanding(n) && (n.spaceId === sp.id || (n.position.x >= r.x0 && n.position.x <= r.x1 && n.position.z >= r.z0 && n.position.z <= r.z1)));
            if (target) addEdge(mkEdge(id, target.id, 'DOOR'));
            else notes.push(`Door ${id} could not be linked into ${sp.name}: no wall-free route node there.`);
          } else if (f.floorNumber === 0) {
            const out: Pt = [round2(pos[0] + nx * 2.5 * side), round2(pos[1] + nz * 2.5 * side)];
            const outId = `OUT_${id}`;
            const inFloor = rectOf(f.footprint);
            if (out[0] >= inFloor.x0 && out[0] <= inFloor.x1 && out[1] >= inFloor.z0 && out[1] <= inFloor.z1) continue; // interior side without a room
            if (!nodesOf().some((n) => n.id === outId)) addNode({ id: outId, position: { x: out[0], y: 0, z: out[1] }, floorId: null, spaceId: null, zoneId: null, kind: 'OUTDOOR', label: `Outside ${o.label || 'door'}` });
            addEdge(mkEdge(id, outId, 'DOOR'));
            const ground = (doc.floors ?? []).filter((g) => g.isActive && g.floorNumber === 0);
            const link = nodesOf()
              .filter((n) => n.floorId == null && n.id !== outId && !n.id.startsWith('OUT_'))
              .map((n) => ({ n, d: dist(out, at(n)) }))
              .sort((x, y) => x.d - y.d)
              .find(({ n }) => ground.every((g) => blockingWalls(work, g.id, out, at(n)).length === 0))?.n;
            if (link) addEdge(mkEdge(outId, link.id, 'WALK'));
            else notes.push(`${outId} is not linked to the site network: add an outdoor node or path.`);
          }
        }
      });
    }
    // 3. every landing joins its floor's network
    for (const n of nodesOf().filter((x) => x.floorId === f.id && (x.kind === 'STAIR_LANDING' || x.kind === 'LIFT_LOBBY'))) {
      const walkable = navEdges(work).some((e) => (e.from === n.id || e.to === n.id) && (e.type ?? 'WALK') !== 'STAIRS' && (e.type ?? 'WALK') !== 'ELEVATOR');
      if (walkable) continue;
      const target = nearestClear(f.id, at(n), new Set([n.id]), (m) => m.kind !== 'STAIR_LANDING' && m.kind !== 'LIFT_LOBBY');
      if (target) addEdge(mkEdge(n.id, target.id, 'WALK'));
      else notes.push(`${n.label} has no wall-free route to any node on ${f.name}: draw a door or add a node near it.`);
    }
  }
  const oldNodes = new Set(navNodes(doc).map((n) => n.id));
  return {
    nodes: navNodes(work).filter((n) => !oldNodes.has(n.id)),
    edges: navEdges(work).filter((e) => !hasPair(navEdges(doc), e.from, e.to)),
    notes: [...new Set(notes)],
  };
}

/** Merge a reviewed suggestion (and the landing sync it was based on) into the draft. */
export function applySuggestion(doc: DraftDoc, s: NavSuggestion): DraftDoc {
  const base = syncAllVertical(doc);
  const ids = new Set(navNodes(base).map((n) => n.id));
  const nodes = [...navNodes(base), ...s.nodes.filter((n) => !ids.has(n.id))];
  const edges = [...navEdges(base)];
  for (const e of s.edges) if (!hasPair(edges, e.from, e.to)) edges.push(e);
  return { ...base, navNodes: nodes, navEdges: edges };
}

export type { Rect, StructuralElement };
