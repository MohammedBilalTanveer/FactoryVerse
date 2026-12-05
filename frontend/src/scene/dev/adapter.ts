/**
 * DEV ONLY: maps the seed JSON to the contract shapes (the backend does this in production)
 * and provides a client-side BFS route builder. Never import from production code.
 */
import layoutJson from '@seed/factory_layout.json';
import registryJson from '@seed/asset_registry.json';
import type { Asset, AssetStatus, FactoryLayout, NavRoute, Rect, StatusSummary } from '@/types/contracts';

const DEMO_STATUS: Record<string, AssetStatus> = { 'CNC-A01': 'WARNING', 'ROB-W01': 'WARNING', 'UTIL-C01': 'WARNING' };

type RawAsset = (typeof registryJson.assets)[number];

export function seedAssets(): Asset[] {
  const zones = new Map(layoutJson.zones.map((z) => [z.id, z.name]));
  return (registryJson.assets as RawAsset[]).map((a) => ({
    assetId: a.assetId,
    name: a.name,
    equipmentType: a.equipmentType as Asset['equipmentType'],
    zoneId: a.zoneId,
    zoneName: zones.get(a.zoneId) ?? a.zoneId,
    productionLineId: a.productionLineId,
    description: a.description,
    makeModel: a.makeModel,
    position: a.position,
    rotation: a.rotation,
    footprint: a.footprint,
    modelKey: a.modelKey,
    interactionRadius: a.interactionRadius,
    navNodeId: a.navNodeId,
    viewPosition: a.viewPosition,
    status: DEMO_STATUS[a.assetId] ?? (a.status as AssetStatus),
    openWorkOrderCount: 0,
    activeWorkOrder: null,
    aliases: a.aliases,
    sopCodes: a.sopCodes,
  }));
}

export function seedLayout(assets: Asset[]): FactoryLayout {
  const empty = (): StatusSummary => ({ OPERATIONAL: 0, WARNING: 0, FAULT: 0, UNDER_MAINTENANCE: 0, OFFLINE: 0 });
  return {
    site: layoutJson.site,
    buildings: layoutJson.buildings.map((b) => ({ ...b, footprint: b.footprint as Rect })),
    zones: layoutJson.zones.map((z) => {
      const ids = assets.filter((a) => a.zoneId === z.id);
      const s = empty();
      ids.forEach((a) => s[a.status]++);
      return { ...z, bounds: z.bounds as Rect, zoneType: z.zoneType as FactoryLayout['zones'][number]['zoneType'], assetIds: ids.map((a) => a.assetId), statusSummary: s };
    }),
    walls: {
      exterior: layoutJson.walls.exterior.map((w) => ({ ...w, from: w.from as [number, number], to: w.to as [number, number], openings: w.openings as FactoryLayout['walls']['exterior'][number]['openings'] })),
      interior: layoutJson.walls.interior.map((w) => ({
        ...w,
        from: w.from as [number, number],
        to: w.to as [number, number],
        material: w.material as FactoryLayout['walls']['interior'][number]['material'],
        openings: w.openings as FactoryLayout['walls']['interior'][number]['openings'],
      })),
    },
    navNodes: layoutJson.navNodes.map((n) => ({ ...n, position: { x: n.position[0], y: n.position[1], z: n.position[2] }, kind: n.kind as FactoryLayout['navNodes'][number]['kind'] })),
    navEdges: layoutJson.navEdges.map(([from, to]) => ({ from, to })),
    defaultStartNodeId: layoutJson.defaultStartNodeId,
    cameraPresets: {
      overview: { position: layoutJson.cameraPresets.overview.position as [number, number, number], target: layoutJson.cameraPresets.overview.target as [number, number, number] },
      humanEyeHeight: layoutJson.cameraPresets.humanEyeHeight,
    },
  };
}

/** BFS over the nav graph from the node nearest to (x,z) to the asset's approach node. */
export function bfsRoute(layout: FactoryLayout, asset: Asset, from: { x: number; z: number } | null): NavRoute | null {
  const adj = new Map<string, string[]>();
  for (const e of layout.navEdges) {
    adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
    adj.set(e.to, [...(adj.get(e.to) ?? []), e.from]);
  }
  const byId = new Map(layout.navNodes.map((n) => [n.id, n]));
  let start = layout.defaultStartNodeId;
  if (from) {
    let best = Infinity;
    for (const n of layout.navNodes) {
      if (layout.floors && n.position.y !== 0) continue; // harness: start on the ground level
      const d = Math.hypot(n.position.x - from.x, n.position.z - from.z);
      if (d < best) {
        best = d;
        start = n.id;
      }
    }
  }
  const prev = new Map<string, string | null>([[start, null]]);
  const q = [start];
  while (q.length) {
    const cur = q.shift() as string;
    if (cur === asset.navNodeId) break;
    for (const nx of adj.get(cur) ?? []) if (!prev.has(nx)) {
      prev.set(nx, cur);
      q.push(nx);
    }
  }
  if (!prev.has(asset.navNodeId)) return null;
  const ids: string[] = [];
  for (let c: string | null = asset.navNodeId; c; c = prev.get(c) ?? null) ids.unshift(c);
  const points = ids.map((id) => byId.get(id)!.position);
  let dist = 0;
  for (let i = 1; i < points.length; i++) dist += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  return {
    fromNodeId: start,
    toNodeId: asset.navNodeId,
    nodeIds: ids,
    points,
    distanceM: Math.round(dist * 10) / 10,
    target: { assetId: asset.assetId, zoneId: asset.zoneId, viewPosition: asset.viewPosition, lookAt: { x: asset.position.x, y: asset.position.y + asset.footprint.height * 0.45, z: asset.position.z } },
  };
}
