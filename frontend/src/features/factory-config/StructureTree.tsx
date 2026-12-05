import { useState } from 'react';
import { clsx } from 'clsx';
import type { Zone } from '@/types/contracts';
import { Button, Field, Input, SectionTitle, Select, Tag } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { assetsOn, elementsOn, floorsOf, sameRef, spacesOn, wallsOn, type Ref } from './model';
import { useStudio } from './studio';

function Row({ r, label, sub, archived, depth = 0 }: { r: Ref; label: string; sub?: string; archived?: boolean; depth?: number }) {
  const { state, dispatch, setHighlight } = useStudio();
  const active = state.selection.some((s) => sameRef(s, r));
  return (
    <button
      type="button"
      onClick={(e) => dispatch({ type: 'select', refs: [r], additive: e.shiftKey || e.ctrlKey })}
      onMouseEnter={() => setHighlight(r)}
      onMouseLeave={() => setHighlight(null)}
      aria-pressed={active}
      style={{ paddingLeft: 8 + depth * 12 }}
      className={clsx('flex w-full items-center justify-between gap-2 rounded py-1 pr-2 text-left text-[13px]', active ? 'bg-accent-600/25 text-graphite-50' : 'text-graphite-200 hover:bg-graphite-800', archived && 'line-through opacity-50')}
    >
      <span className="truncate">{label}</span>
      {sub && <span className="shrink-0 font-mono text-[11px] text-graphite-400">{sub}</span>}
    </button>
  );
}

export function StructureTree() {
  const { doc, buildingId, floorId, setFloorId, readOnly, addFloor, addBuilding, addZone } = useStudio();
  const [adding, setAdding] = useState(false);
  const [addingBuilding, setAddingBuilding] = useState(false);
  const [addingZone, setAddingZone] = useState(false);
  const [bName, setBName] = useState('');
  const maxX = Math.max(0, ...doc.buildings.map((b) => b.footprint[2]));
  const [bRect, setBRect] = useState<string[]>([String(maxX + 12), '-10', String(maxX + 36), '10']);
  const [bHeight, setBHeight] = useState('4.5');
  const [zName, setZName] = useState('');
  const [zType, setZType] = useState<Zone['zoneType']>('PRODUCTION');
  const [zRect, setZRect] = useState<string[]>(['0', '0', '10', '10']);
  const [formError, setFormError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [elev, setElev] = useState('5');
  const [height, setHeight] = useState('4.5');
  const floors = floorsOf(doc, buildingId);
  const building = doc.buildings.find((b) => b.id === buildingId);
  const floor = floors.find((f) => f.id === floorId);
  const walls = floor ? wallsOn(doc, floor.id) : [];

  return (
    <aside aria-label="Structure" className="flex w-60 shrink-0 flex-col border-r border-graphite-700 bg-graphite-900">
      <div className="flex items-center justify-between border-b border-graphite-700 px-3 py-2">
        <span className="text-[13px] font-semibold text-graphite-100">Structure</span>
        {!readOnly && (
          <span className="flex gap-1">
            <Button size="sm" onClick={() => { setFormError(null); setBName(''); setAddingBuilding(true); }}>+ Building</Button>
            <Button size="sm" onClick={() => { setName(''); setAdding(true); }}>+ Floor</Button>
          </span>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
        {building && <Row r={{ type: 'building', id: building.id }} label={building.name} sub="building" />}
        <SectionTitle className="pl-2">Zones</SectionTitle>
        {doc.zones.filter((z) => z.buildingId === buildingId).map((z) => <Row key={z.id} r={{ type: 'zone', id: z.id }} label={z.name} sub={z.zoneType} />)}
        {!readOnly && building && (
          <Button size="sm" onClick={() => { const [x0, z0, x1, z1] = building.footprint; setZRect([String(x0), String(z0), String(x1), String(z1)]); setZName(''); setFormError(null); setAddingZone(true); }}>+ Zone</Button>
        )}
        {floors.map((f) => (
          <div key={f.id}>
            <button type="button" onClick={() => setFloorId(f.id)} className={clsx('flex w-full items-center justify-between rounded px-2 py-1 text-left text-[13px] font-medium', f.id === floorId ? 'text-accent-400' : 'text-graphite-300 hover:bg-graphite-800')} aria-current={f.id === floorId}>
              <span>{f.name}</span>
              <Tag>{f.elevationM} m</Tag>
            </button>
            {f.id === floorId && (
              <div className="mt-0.5 space-y-0.5">
                <Row r={{ type: 'floor', id: f.id }} label="Floor properties" depth={1} />
                <SectionTitle className="pl-5">Spaces</SectionTitle>
                {spacesOn(doc, f.id).map((s) => <Row key={s.id} r={{ type: 'space', id: s.id }} label={s.name} sub={s.spaceType} archived={!s.isActive} depth={1} />)}
                <SectionTitle className="pl-5">Machines</SectionTitle>
                {assetsOn(doc, f.id).map((a) => <Row key={a.assetId} r={{ type: 'asset', id: a.assetId }} label={a.name} sub={a.assetId} archived={a.lifecycleStatus === 'RETIRED'} depth={1} />)}
                <SectionTitle className="pl-5">Structure</SectionTitle>
                {elementsOn(doc, f.id).map((e) => <Row key={e.id} r={{ type: 'element', id: e.id }} label={e.name} sub={e.kind === 'ELEVATOR' ? 'lift' : 'stairs'} archived={!e.isActive} depth={1} />)}
                {walls.map((w) => <Row key={w.id} r={{ type: 'wall', id: w.id }} label={`Wall ${w.id}`} sub={`${w.openings.length} op.`} depth={1} />)}
              </div>
            )}
          </div>
        ))}
      </div>
      <Dialog
        open={addingBuilding}
        onClose={() => setAddingBuilding(false)}
        title="Add building"
        description="Creates the building with a Ground Floor and a main zone. Footprint is a plant-frame rectangle in metres."
        width="sm"
        footer={
          <>
            <Button onClick={() => setAddingBuilding(false)}>Cancel</Button>
            <Button variant="primary" onClick={() => {
              const [x0, z0, x1, z1] = bRect.map(parseFloat);
              const err = addBuilding({ name: bName, rect: { x0, z0, x1, z1 }, floorHeightM: parseFloat(bHeight) });
              if (err) setFormError(err); else setAddingBuilding(false);
            }}>Add building</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Building name" htmlFor="nb-name"><Input id="nb-name" value={bName} onChange={(e) => setBName(e.target.value)} placeholder="Annex Building" /></Field>
          <div className="grid grid-cols-2 gap-2">
            {['X from (m)', 'Z from (m)', 'X to (m)', 'Z to (m)'].map((l, i) => {
              const idx = [0, 1, 2, 3][i];
              return <Field key={l} label={`Footprint ${l}`} htmlFor={`nb-r${idx}`}><Input id={`nb-r${idx}`} type="number" value={bRect[idx]} onChange={(e) => setBRect(bRect.map((v, j) => (j === idx ? e.target.value : v)))} /></Field>;
            })}
          </div>
          <Field label="Floor-to-ceiling height (m)" htmlFor="nb-h"><Input id="nb-h" type="number" value={bHeight} onChange={(e) => setBHeight(e.target.value)} /></Field>
          {formError && <p role="alert" className="text-[13px] text-status-crit">{formError}</p>}
        </div>
      </Dialog>
      <Dialog
        open={addingZone}
        onClose={() => setAddingZone(false)}
        title="Add zone"
        description="A zone groups machines and fault routing inside this building."
        width="sm"
        footer={
          <>
            <Button onClick={() => setAddingZone(false)}>Cancel</Button>
            <Button variant="primary" onClick={() => {
              const [x0, z0, x1, z1] = zRect.map(parseFloat);
              const err = addZone({ name: zName, zoneType: zType, rect: { x0, z0, x1, z1 } });
              if (err) setFormError(err); else setAddingZone(false);
            }}>Add zone</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Zone name" htmlFor="nz-name"><Input id="nz-name" value={zName} onChange={(e) => setZName(e.target.value)} placeholder="Quality lab" /></Field>
          <Field label="Zone type" htmlFor="nz-type">
            <Select id="nz-type" value={zType} onChange={(e) => setZType(e.target.value as Zone['zoneType'])}>
              {['PRODUCTION', 'CIRCULATION', 'LAB', 'SUPPORT', 'STORAGE', 'LOGISTICS', 'UTILITY'].map((t) => <option key={t}>{t}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            {['X from (m)', 'Z from (m)', 'X to (m)', 'Z to (m)'].map((l, i) => (
              <Field key={l} label={`Zone ${l}`} htmlFor={`nz-r${i}`}><Input id={`nz-r${i}`} type="number" value={zRect[i]} onChange={(e) => setZRect(zRect.map((v, j) => (j === i ? e.target.value : v)))} /></Field>
            ))}
          </div>
          {formError && <p role="alert" className="text-[13px] text-status-crit">{formError}</p>}
        </div>
      </Dialog>
      <Dialog
        open={adding}
        onClose={() => setAdding(false)}
        title="Add floor"
        description="The floor starts with the building footprint; draw rooms on it afterwards."
        width="sm"
        footer={
          <>
            <Button onClick={() => setAdding(false)}>Cancel</Button>
            <Button variant="primary" disabled={!name.trim() || !(parseFloat(height) > 0) || !Number.isFinite(parseFloat(elev))} onClick={() => { addFloor(name.trim(), parseFloat(elev), parseFloat(height)); setAdding(false); }}>
              Add floor
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Floor name" htmlFor="nf-name"><Input id="nf-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="First Floor" /></Field>
          <Field label="Elevation (m)" htmlFor="nf-elev"><Input id="nf-elev" type="number" value={elev} onChange={(e) => setElev(e.target.value)} /></Field>
          <Field label="Floor-to-ceiling height (m)" htmlFor="nf-h"><Input id="nf-h" type="number" value={height} onChange={(e) => setHeight(e.target.value)} /></Field>
        </div>
      </Dialog>
    </aside>
  );
}
