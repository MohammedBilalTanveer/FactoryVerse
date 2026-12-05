/** DEV ONLY harness for the 3D module: http://localhost:5181/scene-dev.html */
import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../index.css';
import type { AssetStatus } from '@/types/contracts';
import type { CameraMode, CameraPose, NavigationRequest, PerformanceSample, RenderQuality } from '@/types/spatial';
import { FactoryMinimap, FactoryWorld } from '@/features/spatial';
import { bfsRoute, seedAssets, seedLayout } from './adapter';
import { multiFloorAssets, multiFloorLayout } from '@/test/fixtures.multifloor';
import { FloorSelector, defaultFloorBuilding } from '@/features/spatial/FloorSelector';
import type { FloorView } from '@/types/spatial';
import { installBench } from './bench';

installBench();

const STATUSES: AssetStatus[] = ['OPERATIONAL', 'WARNING', 'FAULT', 'UNDER_MAINTENANCE', 'OFFLINE'];
const MODES: CameraMode[] = ['overview', 'explore', 'guided', 'inspect'];

function Harness() {
  // ?multi=1 or the toggle loads the multi-floor fixture (layout v2); default = legacy single floor
  const [multi, setMulti] = useState(() => new URLSearchParams(location.search).has('multi'));
  const [assets, setAssets] = useState(() => (multi ? multiFloorAssets() : seedAssets()));
  const [rev, setRev] = useState(0);
  const layout = useMemo(() => {
    const l = multi ? multiFloorLayout(assets) : seedLayout(assets);
    if (!multi || rev === 0) return l;
    // simulated new revision: rev 1 = identical content (no rebuild); rev >= 2 = first-floor walls 0.5 m taller
    return {
      ...l,
      revision: { ...l.revision!, id: `rev-dev-${rev}`, number: 2 + rev },
      walls: rev < 2 ? l.walls : { ...l.walls, interior: l.walls.interior.map((w) => (w.floorId === 'MAIN_FACTORY_1F' ? { ...w, height: w.height + 0.5 } : w)) },
    };
  }, [assets, multi, rev]);
  const [floorView, setFloorView] = useState<FloorView>({ buildingId: null, floorId: 'ALL', mode: 'NORMAL' });
  const [hiddenFloors, setHiddenFloors] = useState<string[]>([]);
  const [focus, setFocus] = useState<{ spaceId: string; nonce: number } | null>(null);
  const view = multi ? { ...floorView, buildingId: floorView.buildingId ?? defaultFloorBuilding(layout) } : undefined;
  const toggleMulti = () => {
    setMulti((m) => !m);
    setAssets(!multi ? multiFloorAssets() : seedAssets());
    setSelected(null);
    setNav(null);
    setFloorView({ buildingId: null, floorId: 'ALL', mode: 'NORMAL' });
    setHiddenFloors([]);
    setRev(0);
  };
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<CameraMode>('overview');
  const [quality, setQuality] = useState<RenderQuality>('high');
  const [nav, setNav] = useState<NavigationRequest | null>(null);
  const [pose, setPose] = useState<CameraPose | null>(null);
  const [perf, setPerf] = useState<PerformanceSample | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const push = (s: string) => setLog((l) => [s, ...l].slice(0, 6));
  const sel = assets.find((a) => a.assetId === selected) ?? null;

  const navigate = (assetId: string) => {
    const a = assets.find((x) => x.assetId === assetId);
    if (!a) return;
    const route = bfsRoute(layout, a, pose ? { x: pose.position.x, z: pose.position.z } : null);
    if (!route) return push(`no route to ${assetId}`);
    setSelected(assetId);
    setNav({ requestId: `dev-${Date.now()}`, target: { assetId, zoneId: a.zoneId }, route });
    setMode('guided');
    push(`route ${route.nodeIds.join('→')} (${route.distanceM} m)`);
  };
  const setStatus = (s: AssetStatus) => selected && setAssets((as) => as.map((a) => (a.assetId === selected ? { ...a, status: s } : a)));
  const toggleWo = () =>
    selected &&
    setAssets((as) =>
      as.map((a) =>
        a.assetId !== selected
          ? a
          : {
              ...a,
              activeWorkOrder: a.activeWorkOrder
                ? a.activeWorkOrder.status === 'PENDING_SUPERVISOR_APPROVAL'
                  ? { ...a.activeWorkOrder, status: 'IN_PROGRESS', workOrderNumber: 'WO-2026-0042' }
                  : null
                : { workOrderId: 'x', requestNumber: 'REQ-0042', workOrderNumber: null, status: 'PENDING_SUPERVISOR_APPROVAL', priority: 'HIGH' },
            },
      ),
    );

  const btn = 'rounded border border-graphite-600 bg-graphite-800 px-2 py-1 text-xs hover:border-accent-500';
  return (
    <div className="relative h-full w-full">
      <FactoryWorld
        layout={layout}
        assets={assets}
        selectedAssetId={selected}
        cameraMode={mode}
        navigation={nav}
        quality={quality}
        floorView={view}
        hiddenFloorIds={multi ? hiddenFloors : undefined}
        focusSpace={focus}
        onFocusSpace={(id) => push(`focus space ${id}`)}
        onActiveFloorChange={(f) => setFloorView((v) => ({ ...v, floorId: f }))}
        onSelectAsset={(id) => {
          setSelected(id);
          if (id && mode !== 'guided') setMode('inspect');
        }}
        onRequestNavigate={(t) => t.assetId && navigate(t.assetId)}
        onCameraModeChange={(m) => {
          setMode(m);
          push(`mode → ${m}`);
        }}
        onNavigationArrive={(id) => push(`arrived ${id}`)}
        onCameraPoseChange={setPose}
        onPerformanceSample={(p) => {
          setPerf(p);
          (window as unknown as { __fvPerf?: PerformanceSample }).__fvPerf = p;
          (window as unknown as { __perf: PerformanceSample[] }).__perf = [...((window as unknown as { __perf?: PerformanceSample[] }).__perf ?? []), p].slice(-60);
        }}
      />
      <div className="absolute left-3 top-3 w-72 space-y-2 rounded-lg bg-graphite-900/90 p-3 text-graphite-100 shadow-lg">
        <div className="text-sm font-semibold">FactoryVerse 3D — dev harness</div>
        <div className="flex flex-wrap gap-1">
          {MODES.map((m) => (
            <button key={m} className={`${btn} ${m === mode ? 'text-accent-400' : ''}`} onClick={() => setMode(m)}>
              {m}
            </button>
          ))}
        </div>
        <select className="w-full rounded bg-graphite-800 p-1 text-xs" value={selected ?? ''} onChange={(e) => setSelected(e.target.value || null)}>
          <option value="">— select asset —</option>
          {assets.map((a) => (
            <option key={a.assetId} value={a.assetId}>
              {a.name} ({a.assetId}) · {a.status}
            </option>
          ))}
        </select>
        {sel && (
          <>
            <div className="flex flex-wrap gap-1">
              {STATUSES.map((s) => (
                <button key={s} className={btn} onClick={() => setStatus(s)}>
                  {s}
                </button>
              ))}
            </div>
            <div className="flex gap-1">
              <button className={btn} onClick={() => navigate(sel.assetId)}>Navigate</button>
              <button className={btn} onClick={toggleWo}>Cycle work order</button>
            </div>
          </>
        )}
        <div className="flex gap-1">
          <button className={btn} onClick={() => navigate('CNC-A01')}>Go CNC-A01</button>
          <button className={btn} onClick={() => navigate('UTIL-C01')}>Go UTIL-C01</button>
          {multi && <button className={btn} onClick={() => navigate('CNC-C03')}>Go CNC-C03</button>}
        </div>
        <div className="flex flex-wrap gap-1">
          <button className={`${btn} ${multi ? 'text-accent-400' : ''}`} onClick={toggleMulti}>
            multi-floor fixture: {multi ? 'ON' : 'off'}
          </button>
          {multi && (
            <>
              <button className={btn} onClick={() => setRev(1)}>rev: same content</button>
              <button className={btn} onClick={() => setRev(2)}>rev: edit 1F walls</button>
            </>
          )}
        </div>
        {multi && (
          <FloorSelector
            layout={layout}
            view={view!}
            onChange={setFloorView}
            hiddenFloorIds={hiddenFloors}
            onToggleHidden={(id) => setHiddenFloors((h) => (h.includes(id) ? h.filter((x) => x !== id) : [...h, id]))}
            onFocusSpace={(id) => setFocus((f) => ({ spaceId: id, nonce: (f?.nonce ?? 0) + 1 }))}
          />
        )}
        <div className="flex gap-1">
          {(['high', 'medium', 'low'] as RenderQuality[]).map((q) => (
            <button key={q} className={`${btn} ${q === quality ? 'text-accent-400' : ''}`} onClick={() => setQuality(q)}>
              {q}
            </button>
          ))}
        </div>
        <div id="perf" className="font-mono text-[11px] text-graphite-300">
          {perf ? `${perf.fps} fps · ${perf.frameMs} ms · ${perf.drawCalls} calls · ${(perf.triangles / 1e6).toFixed(2)}M tris · ${perf.quality}` : 'measuring…'}
          <br />
          zone: {pose?.zoneId ?? '—'}
        </div>
        <div className="font-mono text-[10px] text-graphite-400">{log.map((l, i) => <div key={i}>{l}</div>)}</div>
        <div className="text-[10px] text-graphite-400">Explore: drag to orbit, WASD/arrows move, Q/E down/up, Shift fast.</div>
      </div>
      <FactoryMinimap
        className="absolute bottom-3 right-3 h-52 w-96"
        layout={layout}
        assets={assets}
        selectedAssetId={selected}
        cameraPose={pose}
        route={nav?.route ?? null}
        floorId={view && view.floorId !== 'ALL' ? view.floorId : undefined}
        onSelectAsset={(id) => setSelected(id)}
        onSelectZone={(z) => push(`zone ${z}`)}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);
