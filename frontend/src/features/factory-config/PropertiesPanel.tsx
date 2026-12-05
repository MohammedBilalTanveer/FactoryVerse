import type { AssetPlacement, NavEdge, NavNode, Space, SpaceType, StructuralElement, WallSegment, Zone } from '@/types/contracts';
import { Button, Field, Input, SectionTitle, Select } from '@/components/ui/primitives';
import { ROTATE_STEP_DEG, assetBounds, rectOf, resolvePlacement, round2, wallLength, type Rect } from './model';
import { EDGE_TYPES, NODE_KINDS, edgeId } from './nav';
import { useStudio } from './studio';

const SPACE_TYPES: SpaceType[] = ['ROOM', 'CORRIDOR', 'OPEN_AREA', 'PRODUCTION', 'STORAGE', 'MAINTENANCE', 'UTILITY', 'LAB', 'OFFICE'];

function Num({ label, value, onChange, disabled, step = 0.5, min }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean; step?: number; min?: number }) {
  return (
    <Field label={label} htmlFor={`num-${label}`}>
      <Input
        id={`num-${label}`}
        type="number"
        step={step}
        min={min}
        value={Number.isFinite(value) ? value : ''}
        disabled={disabled}
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
      />
    </Field>
  );
}
function Txt({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <Field label={label} htmlFor={`txt-${label}`}>
      <Input id={`txt-${label}`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

function SpaceProps({ s }: { s: Space }) {
  const { dispatch, readOnly, doc, setSpaceRect } = useStudio();
  const r = rectOf(s.geometry);
  const ro = readOnly || !s.isActive;
  const setRect = (patch: Partial<Rect>) => {
    const n = { ...r, ...patch };
    if (n.x1 - n.x0 > 0 && n.z1 - n.z0 > 0) setSpaceRect(s.id, n, 'resize');
  };
  const zones = doc.zones;
  return (
    <>
      <Txt label="Name" value={s.name} disabled={ro} onChange={(v) => dispatch({ type: 'updateSpace', id: s.id, patch: { name: v }, gesture: `name:${s.id}` })} />
      <Txt label="Code" value={s.code} disabled={ro} onChange={(v) => dispatch({ type: 'updateSpace', id: s.id, patch: { code: v.slice(0, 32) }, gesture: `code:${s.id}` })} />
      <Field label="Type" htmlFor="space-type">
        <Select id="space-type" value={s.spaceType} disabled={ro} onChange={(e) => dispatch({ type: 'updateSpace', id: s.id, patch: { spaceType: e.target.value as SpaceType } })}>
          {SPACE_TYPES.map((t) => <option key={t}>{t}</option>)}
        </Select>
      </Field>
      <Field label="Zone" htmlFor="space-zone">
        <Select id="space-zone" value={s.zoneId ?? ''} disabled={ro} onChange={(e) => dispatch({ type: 'updateSpace', id: s.id, patch: { zoneId: e.target.value || null } })}>
          <option value="">— none —</option>
          {zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Num label="X from (m)" value={r.x0} disabled={ro} onChange={(v) => setRect({ x0: v })} />
        <Num label="X to (m)" value={r.x1} disabled={ro} onChange={(v) => setRect({ x1: v })} />
        <Num label="Z from (m)" value={r.z0} disabled={ro} onChange={(v) => setRect({ z0: v })} />
        <Num label="Z to (m)" value={r.z1} disabled={ro} onChange={(v) => setRect({ z1: v })} />
      </div>
      <p className="text-[12px] text-graphite-400">{round2(r.x1 - r.x0)} × {round2(r.z1 - r.z0)} m · {s.areaSqM} m²</p>
      <label className="flex items-center gap-2 text-[13px] text-graphite-300">
        <input type="checkbox" checked={s.allowOverlap} disabled={ro} onChange={(e) => dispatch({ type: 'updateSpace', id: s.id, patch: { allowOverlap: e.target.checked } })} /> Allow overlap
      </label>
    </>
  );
}

function AssetProps({ a }: { a: AssetPlacement }) {
  const { dispatch, readOnly, doc, equipment, state } = useStudio();
  const ro = readOnly || a.lifecycleStatus === 'RETIRED';
  const isNew = state.created.includes(a.assetId);
  const patch = (p: Partial<AssetPlacement>, g?: string) => dispatch({ type: 'updateAsset', id: a.assetId, patch: p, gesture: g });
  const floorSpaces = (doc.spaces ?? []).filter((s) => s.floorId === a.floorId && s.isActive);
  const b = assetBounds(a);
  return (
    <>
      <Field label="Tag" htmlFor="asset-tag" hint={isNew ? undefined : 'Tag of a published machine cannot change.'}>
        <Input id="asset-tag" value={a.assetId} readOnly disabled className="font-mono" />
      </Field>
      <Txt label="Name" value={a.name} disabled={ro} onChange={(v) => patch({ name: v }, `name:${a.assetId}`)} />
      <Field label="Machine type" htmlFor="asset-type">
        <Select id="asset-type" value={a.equipmentType} disabled={ro} onChange={(e) => {
          const t = equipment.find((x) => x.code === e.target.value);
          patch({ equipmentType: e.target.value, ...(t ? { modelKey: t.defaultModelKey, footprint: { ...t.defaultFootprint } } : {}) });
        }}>
          {!equipment.some((t) => t.code === a.equipmentType) && <option>{a.equipmentType}</option>}
          {equipment.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
        </Select>
      </Field>
      <Txt label="Model key" value={a.modelKey} disabled={ro} onChange={(v) => patch({ modelKey: v }, `mk:${a.assetId}`)} />
      <Field label="Space" htmlFor="asset-space">
        <Select id="asset-space" value={a.spaceId} disabled={ro} onChange={(e) => {
          const sp = floorSpaces.find((s) => s.id === e.target.value);
          patch({ spaceId: e.target.value, ...(sp?.zoneId ? { zoneId: sp.zoneId } : {}) });
        }}>
          {floorSpaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Num label="X (m)" value={a.position.x} disabled={ro} onChange={(v) => patch({ position: { ...a.position, x: v } }, `pos:${a.assetId}`)} />
        <Num label="Z (m)" value={a.position.z} disabled={ro} onChange={(v) => patch({ position: { ...a.position, z: v } }, `pos:${a.assetId}`)} />
        <Num label="Width (m)" value={a.footprint.width} min={0.1} disabled={ro} onChange={(v) => patch({ footprint: { ...a.footprint, width: v } }, `fp:${a.assetId}`)} />
        <Num label="Depth (m)" value={a.footprint.depth} min={0.1} disabled={ro} onChange={(v) => patch({ footprint: { ...a.footprint, depth: v } }, `fp:${a.assetId}`)} />
        <Num label="Height (m)" value={a.footprint.height} min={0.1} disabled={ro} onChange={(v) => patch({ footprint: { ...a.footprint, height: v } }, `fp:${a.assetId}`)} />
        <Num label="Rotation (°)" value={a.rotationYDeg} step={ROTATE_STEP_DEG} disabled={ro} onChange={(v) => patch({ rotationYDeg: ((v % 360) + 360) % 360 }, `rot:${a.assetId}`)} />
      </div>
      {!ro && (
        <div className="flex gap-2">
          <Button size="sm" onClick={() => patch({ rotationYDeg: (a.rotationYDeg + 360 - ROTATE_STEP_DEG) % 360 })}>⟲ −{ROTATE_STEP_DEG}°</Button>
          <Button size="sm" onClick={() => patch({ rotationYDeg: (a.rotationYDeg + ROTATE_STEP_DEG) % 360 })}>⟳ +{ROTATE_STEP_DEG}°</Button>
        </div>
      )}
      <p className="text-[12px] text-graphite-400">Footprint bounds {round2(b.x1 - b.x0)} × {round2(b.z1 - b.z0)} m · {a.lifecycleStatus}</p>
      <label className="flex items-center gap-2 text-[13px] text-graphite-300">
        <input type="checkbox" checked={!!a.allowOverlap} disabled={ro} onChange={(e) => patch({ allowOverlap: e.target.checked })} /> Allow overlap with other machines
      </label>
      {!ro && (() => {
        const res = resolvePlacement(doc, a);
        if (res.kind === 'none') return <p role="alert" className="text-[12px] text-status-warn" data-testid="placement-warning">This machine's centre is not inside any room on this floor. Move it into a room.</p>;
        if (res.kind === 'many') return <p role="alert" className="text-[12px] text-status-warn" data-testid="placement-warning">Several rooms contain this machine ({res.spaces.map((x) => x.name).join(', ')}). Choose its Space above.</p>;
        if (res.space.id !== a.spaceId) return <p role="alert" className="text-[12px] text-status-warn" data-testid="placement-warning">Stands in {res.space.name} but is assigned to another space; choose {res.space.name}.</p>;
        return null;
      })()}
    </>
  );
}

function WallProps({ w }: { w: WallSegment }) {
  const { dispatch, readOnly } = useStudio();
  const len = wallLength(w);
  const patch = (p: Partial<WallSegment>, g?: string) => dispatch({ type: 'updateWall', id: w.id, patch: p, gesture: g });
  return (
    <>
      <p className="text-[13px] text-graphite-300">Length {round2(len)} m · {w.openings.length} opening(s)</p>
      {(w as { isActive?: boolean }).isActive === false && <p className="text-[12px] text-status-warn" data-testid="wall-archived">Archived: ignored by the plan, the 3-D world and route checks.</p>}
      {!readOnly && (
        <Button size="sm" onClick={() => dispatch({ type: (w as { isActive?: boolean }).isActive === false ? 'restore' : 'archive', refs: [{ type: 'wall', id: w.id }] })}>
          {(w as { isActive?: boolean }).isActive === false ? 'Restore wall' : 'Archive wall'}
        </Button>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Num label="From X" value={w.from[0]} disabled={readOnly} onChange={(v) => patch({ from: [v, w.from[1]] }, `wf:${w.id}`)} />
        <Num label="From Z" value={w.from[1]} disabled={readOnly} onChange={(v) => patch({ from: [w.from[0], v] }, `wf:${w.id}`)} />
        <Num label="To X" value={w.to[0]} disabled={readOnly} onChange={(v) => patch({ to: [v, w.to[1]] }, `wt:${w.id}`)} />
        <Num label="To Z" value={w.to[1]} disabled={readOnly} onChange={(v) => patch({ to: [w.to[0], v] }, `wt:${w.id}`)} />
        <Num label="Height (m)" value={w.height} min={0.5} disabled={readOnly} onChange={(v) => patch({ height: v }, `wh:${w.id}`)} />
        <Num label="Thickness (m)" value={w.thicknessM ?? 0.2} step={0.05} min={0.05} disabled={readOnly} onChange={(v) => patch({ thicknessM: v }, `wth:${w.id}`)} />
      </div>
      <SectionTitle>Openings</SectionTitle>
      {w.openings.length === 0 && <p className="text-[12px] text-graphite-400">None. Use the Door tool (D) and click the wall.</p>}
      {w.openings.map((o, i) => (
        <div key={o.id ?? i} className="space-y-1 rounded border border-graphite-700 p-2" data-testid={`opening-${i}`}>
          <div className="grid grid-cols-3 gap-1">
            <Num label={`Opening ${i + 1} from`} value={o.from} disabled={readOnly} onChange={(v) => dispatch({ type: 'updateOpening', wallId: w.id, index: i, patch: { from: v } })} />
            <Num label={`Opening ${i + 1} to`} value={o.to} disabled={readOnly} onChange={(v) => dispatch({ type: 'updateOpening', wallId: w.id, index: i, patch: { to: v } })} />
            <Field label="Kind" htmlFor={`ok-${i}`}>
              <Select id={`ok-${i}`} value={o.kind} disabled={readOnly} onChange={(e) => dispatch({ type: 'updateOpening', wallId: w.id, index: i, patch: { kind: e.target.value as typeof o.kind } })}>
                {['DOOR', 'WINDOW', 'OPEN_BAY', 'LOADING_DOCK'].map((k) => <option key={k}>{k}</option>)}
              </Select>
            </Field>
          </div>
          {!readOnly && <Button size="sm" variant="ghost" onClick={() => dispatch({ type: 'removeOpening', wallId: w.id, index: i })}>Remove opening</Button>}
        </div>
      ))}
    </>
  );
}

function ElementProps({ e }: { e: StructuralElement }) {
  const { dispatch, readOnly, doc } = useStudio();
  const floors = (doc.floors ?? []).filter((f) => f.buildingId === e.buildingId && f.isActive).sort((a, b) => a.floorNumber - b.floorNumber);
  const r = rectOf(e.geometry);
  const patch = (p: Partial<StructuralElement>, g?: string) => dispatch({ type: 'updateElement', id: e.id, patch: p, gesture: g });
  const toggle = (id: string) => {
    const has = e.servesFloorIds.includes(id);
    const next = has ? e.servesFloorIds.filter((x) => x !== id) : [...e.servesFloorIds, id];
    patch({ servesFloorIds: floors.map((f) => f.id).filter((x) => next.includes(x)) });
  };
  return (
    <>
      <Txt label="Name" value={e.name} disabled={readOnly} onChange={(v) => patch({ name: v }, `name:${e.id}`)} />
      <p className="text-[12px] text-graphite-400">{e.kind} · {round2(r.x1 - r.x0)} × {round2(r.z1 - r.z0)} m</p>
      <SectionTitle>Floors served</SectionTitle>
      <div role="group" aria-label="Floors served" className="space-y-1">
        {floors.map((f) => (
          <label key={f.id} className="flex items-center gap-2 text-[13px] text-graphite-200">
            <input type="checkbox" checked={e.servesFloorIds.includes(f.id)} disabled={readOnly} onChange={() => toggle(f.id)} />
            {f.name} <span className="text-graphite-400">({f.elevationM} m)</span>
          </label>
        ))}
      </div>
      {e.servesFloorIds.length < 2 && <p className="text-[12px] text-status-warn">Select at least two adjacent floors to connect.</p>}
      {e.kind === 'ELEVATOR' ? (
        <div className="grid grid-cols-2 gap-2">
          <Num label="Capacity (kg)" value={(e.properties.capacityKg as number) ?? 1000} step={50} disabled={readOnly} onChange={(v) => patch({ properties: { ...e.properties, capacityKg: v } }, `cap:${e.id}`)} />
          <Num label="Travel time (s)" value={(e.properties.travelTimeS as number) ?? 12} step={1} disabled={readOnly} onChange={(v) => patch({ properties: { ...e.properties, travelTimeS: v } }, `tt:${e.id}`)} />
        </div>
      ) : e.kind === 'STAIRS' ? (
        <Num label="Step count" value={(e.properties.stepCount as number) ?? 24} step={1} disabled={readOnly} onChange={(v) => patch({ properties: { ...e.properties, stepCount: v } }, `sc:${e.id}`)} />
      ) : null}
    </>
  );
}

const NODE_LABELS: Record<string, string> = { ZONE_ENTRY: 'Room access', DOOR: 'Door / threshold', JUNCTION: 'Corridor junction', AISLE: 'Aisle', ASSET_APPROACH: 'Machine approach', STAIR_LANDING: 'Stair landing', LIFT_LOBBY: 'Lift lobby', ENTRANCE: 'Entrance', OUTDOOR: 'Outdoor' };

function NodeProps({ n }: { n: NavNode }) {
  const { dispatch, readOnly, doc, archiveSelection } = useStudio();
  const patch = (p: Partial<NavNode>, g?: string) => dispatch({ type: 'updateNode', id: n.id, patch: p, gesture: g });
  const spaces = (doc.spaces ?? []).filter((x) => x.floorId === n.floorId && x.isActive);
  const derived = n.id.includes('__') || n.id.startsWith('APPROACH_');
  return (
    <>
      <Field label="Node id" htmlFor="node-id"><Input id="node-id" value={n.id} readOnly disabled className="font-mono" /></Field>
      <Txt label="Label" value={n.label} disabled={readOnly} onChange={(v) => patch({ label: v }, `nl:${n.id}`)} />
      <Field label="Kind" htmlFor="node-kind">
        <Select id="node-kind" value={n.kind} disabled={readOnly} onChange={(e) => patch({ kind: e.target.value as NavNode['kind'] })}>
          {NODE_KINDS.map((k) => <option key={k} value={k}>{NODE_LABELS[k] ?? k}</option>)}
        </Select>
      </Field>
      <Field label="Space" htmlFor="node-space">
        <Select id="node-space" value={n.spaceId ?? ''} disabled={readOnly} onChange={(e) => patch({ spaceId: e.target.value || null })}>
          <option value="">— none —</option>
          {spaces.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Num label="Node X (m)" value={n.position.x} disabled={readOnly} onChange={(v) => patch({ position: { ...n.position, x: v } }, `np:${n.id}`)} />
        <Num label="Node Z (m)" value={n.position.z} disabled={readOnly} onChange={(v) => patch({ position: { ...n.position, z: v } }, `np:${n.id}`)} />
      </div>
      <p className="text-[12px] text-graphite-400">Floor {n.floorId ?? 'site ground'} · y {n.position.y} m{derived ? ' · generated from a stair/lift or machine; it follows its owner.' : ''}</p>
      {!readOnly && <Button size="sm" variant="danger" onClick={archiveSelection}>Delete node and its edges</Button>}
    </>
  );
}

function EdgeProps({ e }: { e: NavEdge }) {
  const { dispatch, readOnly, archiveSelection } = useStudio();
  const patch = (p: Partial<NavEdge>) => dispatch({ type: 'updateEdge', id: edgeId(e), patch: p });
  return (
    <>
      <p className="font-mono text-[12px] text-graphite-300" data-testid="edge-ends">{e.from} → {e.to}</p>
      <Field label="Edge type" htmlFor="edge-type">
        <Select id="edge-type" value={e.type ?? 'WALK'} disabled={readOnly} onChange={(ev) => patch({ type: ev.target.value as NonNullable<NavEdge['type']> })}>
          {EDGE_TYPES.map((t) => <option key={t}>{t}</option>)}
        </Select>
      </Field>
      <Field label="Cost (m, blank = measured)" htmlFor="edge-cost">
        <Input id="edge-cost" type="number" min={0} step={0.5} disabled={readOnly} value={e.costM ?? ''} onChange={(ev) => patch({ costM: ev.target.value === '' ? null : Math.max(0, parseFloat(ev.target.value)) })} />
      </Field>
      <label className="flex items-center gap-2 text-[13px] text-graphite-300"><input type="checkbox" checked={e.bidirectional !== false} disabled={readOnly} onChange={(ev) => patch({ bidirectional: ev.target.checked })} /> Two-way</label>
      <label className="flex items-center gap-2 text-[13px] text-graphite-300"><input type="checkbox" checked={!!e.restricted} disabled={readOnly} onChange={(ev) => patch({ restricted: ev.target.checked })} /> Restricted access</label>
      {!readOnly && <Button size="sm" variant="danger" onClick={archiveSelection}>Delete edge</Button>}
    </>
  );
}

const ZONE_TYPES: Zone['zoneType'][] = ['PRODUCTION', 'CIRCULATION', 'LAB', 'SUPPORT', 'STORAGE', 'LOGISTICS', 'UTILITY'];
function ZoneProps({ z }: { z: Zone }) {
  const { dispatch, readOnly } = useStudio();
  const patch = (p: Partial<Zone>, g?: string) => dispatch({ type: 'updateZone', id: z.id, patch: p, gesture: g });
  const b = z.bounds;
  const setB = (i: number, v: number) => patch({ bounds: b.map((x, j) => (j === i ? v : x)) as Zone['bounds'] }, `zb:${z.id}`);
  return (
    <>
      <Field label="Zone code" htmlFor="zone-id"><Input id="zone-id" value={z.id} readOnly disabled className="font-mono" /></Field>
      <Txt label="Name" value={z.name} disabled={readOnly} onChange={(v) => patch({ name: v }, `zn:${z.id}`)} />
      <Field label="Zone type" htmlFor="zone-type">
        <Select id="zone-type" value={z.zoneType} disabled={readOnly} onChange={(e) => patch({ zoneType: e.target.value as Zone['zoneType'] })}>
          {ZONE_TYPES.map((t) => <option key={t}>{t}</option>)}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Num label="Zone X from" value={b[0]} disabled={readOnly} onChange={(v) => setB(0, v)} />
        <Num label="Zone X to" value={b[2]} disabled={readOnly} onChange={(v) => setB(2, v)} />
        <Num label="Zone Z from" value={b[1]} disabled={readOnly} onChange={(v) => setB(1, v)} />
        <Num label="Zone Z to" value={b[3]} disabled={readOnly} onChange={(v) => setB(3, v)} />
      </div>
      <Txt label="Description" value={z.description ?? ''} disabled={readOnly} onChange={(v) => patch({ description: v }, `zd:${z.id}`)} />
      <p className="text-[12px] text-graphite-400">Zones group machines and fault routing; they are never deleted once published.</p>
    </>
  );
}

export function PropertiesPanel() {
  const { state, doc, readOnly, dispatch } = useStudio();
  const sel = state.selection;
  let body: React.ReactNode = <p className="text-[13px] text-graphite-400">Select an object on the plan or in the tree.</p>;
  let title = 'Properties';
  if (sel.length > 1) {
    title = `${sel.length} objects selected`;
    body = <p className="text-[13px] text-graphite-400">Drag to move together, arrows to nudge, Ctrl+D to duplicate, Del to archive.</p>;
  } else if (sel.length === 1) {
    const r = sel[0];
    if (r.type === 'space') { const s = (doc.spaces ?? []).find((x) => x.id === r.id); if (s) { title = `Space · ${s.name}`; body = <SpaceProps s={s} />; } }
    if (r.type === 'asset') { const a = doc.assetPlacements.find((x) => x.assetId === r.id); if (a) { title = `Machine · ${a.assetId}`; body = <AssetProps a={a} />; } }
    if (r.type === 'wall') { const w = [...doc.walls.exterior, ...doc.walls.interior].find((x) => x.id === r.id); if (w) { title = `Wall · ${w.id}`; body = <WallProps w={w} />; } }
    if (r.type === 'element') { const e = (doc.structuralElements ?? []).find((x) => x.id === r.id); if (e) { title = `${e.kind === 'ELEVATOR' ? 'Lift' : 'Stairs'} · ${e.name}`; body = <ElementProps e={e} />; } }
    if (r.type === 'node') { const n = (doc.navNodes ?? []).find((x) => x.id === r.id); if (n) { title = `Route node · ${n.label}`; body = <NodeProps n={n} />; } }
    if (r.type === 'edge') { const e = (doc.navEdges ?? []).find((x) => edgeId(x) === r.id); if (e) { title = 'Route edge'; body = <EdgeProps e={e} />; } }
    if (r.type === 'zone') { const z = doc.zones.find((x) => x.id === r.id); if (z) { title = `Zone · ${z.name}`; body = <ZoneProps z={z} />; } }
    if (r.type === 'floor') {
      const f = (doc.floors ?? []).find((x) => x.id === r.id);
      if (f) {
        title = `Floor · ${f.name}`;
        const p = (patch: Partial<typeof f>) => dispatch({ type: 'updateFloor', id: f.id, patch });
        body = (
          <>
            <Txt label="Name" value={f.name} disabled={readOnly} onChange={(v) => p({ name: v })} />
            <div className="grid grid-cols-2 gap-2">
              <Num label="Floor number" value={f.floorNumber} step={1} disabled={readOnly} onChange={(v) => p({ floorNumber: Math.round(v) })} />
              <Num label="Elevation (m)" value={f.elevationM} disabled={readOnly} onChange={(v) => p({ elevationM: v })} />
              <Num label="Height (m)" value={f.floorToCeilingHeightM} disabled={readOnly} onChange={(v) => p({ floorToCeilingHeightM: v })} />
            </div>
          </>
        );
      }
    }
    if (r.type === 'building') {
      const b = doc.buildings.find((x) => x.id === r.id);
      if (b) {
        title = `Building · ${b.name}`;
        const p = (patch: Record<string, unknown>) => dispatch({ type: 'updateBuilding', id: b.id, patch });
        body = (
          <>
            <Txt label="Name" value={b.name} disabled={readOnly} onChange={(v) => p({ name: v })} />
            <p className="font-mono text-[12px] text-graphite-400">{b.id} · footprint {b.footprint.join(', ')}</p>
            <div className="grid grid-cols-2 gap-2">
              <Num label="Eave height (m)" value={b.eaveHeight} disabled={readOnly} onChange={(v) => p({ eaveHeight: v })} />
              <Num label="Ridge height (m)" value={b.ridgeHeight} disabled={readOnly} onChange={(v) => p({ ridgeHeight: v })} />
            </div>
          </>
        );
      }
    }
  }
  return (
    <aside aria-label="Properties" className="flex w-72 shrink-0 flex-col border-l border-graphite-700 bg-graphite-900">
      <div className="border-b border-graphite-700 px-3 py-2 text-[13px] font-semibold text-graphite-100">{title}</div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">{body}</div>
    </aside>
  );
}
