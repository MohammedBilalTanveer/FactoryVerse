/** Centre 2-D plan editor: plain SVG, world metres (x east, z south). */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from 'react';
import {
  GRID_M,
  MIN_SIZE_M,
  alignRect,
  assetBounds,
  assetsOn,
  elementsOn,
  normRect,
  rectOf,
  resizeRect,
  round2,
  snap,
  spacesOn,
  wallLength,
  wallsOn,
  type Guide,
  type Handle,
  type Rect,
  type Ref,
} from './model';
import { edgeId, navEdges, navNodes } from './nav';
import { useStudio } from './studio';

interface VB {
  x: number;
  z: number;
  w: number;
  h: number;
}
type Gesture =
  | { kind: 'pan'; sx: number; sz: number; vb: VB }
  | { kind: 'draw'; x: number; z: number }
  | { kind: 'wall'; x: number; z: number }
  | { kind: 'move'; x: number; z: number; moved: boolean }
  | { kind: 'resize'; id: string; handle: Handle; base: Rect };

const SPACE_FILL: Record<string, string> = {
  ROOM: '#1d3a46',
  CORRIDOR: '#2a3140',
  OPEN_AREA: '#1f2937',
  PRODUCTION: '#1c3a3a',
  STORAGE: '#3a3320',
  MAINTENANCE: '#3a2a2a',
  UTILITY: '#2f2a3d',
  LAB: '#1f3a2d',
  OFFICE: '#2b3550',
};
const HANDLES: [Handle, number, number][] = [
  ['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5],
];

function distToSegment(px: number, pz: number, a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / len2));
  return { d: Math.hypot(px - (a[0] + t * dx), pz - (a[1] + t * dz)), t };
}

export function Canvas2D() {
  const { doc, state, dispatch, floorId, tool, setTool, readOnly, highlight, setSpaceRect, addSpace, addWall, addOpening, addVertical, placeMachine, showNav, edgeFrom, setEdgeFrom, addNavNode, connectNodes } = useStudio();
  const svgRef = useRef<SVGSVGElement>(null);
  const [vb, setVb] = useState<VB>({ x: -60, z: -50, w: 140, h: 100 });
  const [cursor, setCursor] = useState<{ x: number; z: number } | null>(null);
  const [preview, setPreview] = useState<Rect | null>(null);
  const [wallPreview, setWallPreview] = useState<[number, number, number, number] | null>(null);
  const [offset, setOffset] = useState<{ dx: number; dz: number } | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const gesture = useRef<Gesture | null>(null);

  const floor = (doc.floors ?? []).find((f) => f.id === floorId);
  // Fit the view to the floor whenever the floor changes.
  useEffect(() => {
    if (!floor) return;
    const r = rectOf(floor.footprint);
    const pad = 6;
    setVb({ x: r.x0 - pad, z: r.z0 - pad, w: r.x1 - r.x0 + pad * 2, h: r.z1 - r.z0 + pad * 2 });
  }, [floor?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const spaces = useMemo(() => (floorId ? spacesOn(doc, floorId) : []), [doc, floorId]);
  const walls = useMemo(() => (floorId ? wallsOn(doc, floorId) : []), [doc, floorId]);
  const assets = useMemo(() => (floorId ? assetsOn(doc, floorId) : []), [doc, floorId]);
  const elements = useMemo(() => (floorId ? elementsOn(doc, floorId) : []), [doc, floorId]);
  const ground = floor?.floorNumber === 0;
  const visibleNodes = useMemo(() => navNodes(doc).filter((n) => n.floorId === floorId || (ground && n.floorId == null)), [doc, floorId, ground]);
  const visibleEdges = useMemo(() => {
    const byId = new Map(visibleNodes.map((n) => [n.id, n]));
    return navEdges(doc).filter((e) => byId.has(e.from) && byId.has(e.to)).map((e) => ({ e, a: byId.get(e.from)!, b: byId.get(e.to)! }));
  }, [doc, visibleNodes]);

  const toWorld = useCallback(
    (e: { clientX: number; clientY: number }) => {
      const el = svgRef.current;
      const r = el?.getBoundingClientRect();
      if (!r || !r.width || !r.height) return { x: vb.x + vb.w / 2, z: vb.z + vb.h / 2 };
      const scale = Math.min(r.width / vb.w, r.height / vb.h);
      const ox = (r.width - vb.w * scale) / 2;
      const oz = (r.height - vb.h * scale) / 2;
      return { x: vb.x + (e.clientX - r.left - ox) / scale, z: vb.z + (e.clientY - r.top - oz) / scale };
    },
    [vb],
  );

  const isSel = (r: Ref) => state.selection.some((s) => s.type === r.type && s.id === r.id);
  const fs = Math.max(vb.w / 90, 0.45);

  const selectRef = (e: RPointerEvent, ref: Ref) => {
    // Drawing/placing tools work anywhere on the plan, including on top of existing objects, so only the
    // select tool, the edge tool on a node and the door tool on a wall consume the event here.
    const consumes = tool === 'select' || (tool === 'edge' && ref.type === 'node') || (tool === 'door' && ref.type === 'wall');
    if (!consumes) return;
    e.stopPropagation();
    if (tool === 'door' && ref.type === 'wall') {
      const w = walls.find((x) => x.id === ref.id);
      if (w && !readOnly) {
        const p = toWorld(e);
        addOpening(w.id, distToSegment(p.x, p.z, w.from, w.to).t * wallLength(w));
      }
      return;
    }
    if (tool === 'edge' && ref.type === 'node') {
      if (!edgeFrom) setEdgeFrom(ref.id);
      else {
        connectNodes(edgeFrom, ref.id);
        setEdgeFrom(null);
      }
      return;
    }
    if (tool !== 'select') return;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (!isSel(ref) || additive) dispatch({ type: 'select', refs: [ref], additive });
    if (readOnly || additive) return;
    const p = toWorld(e);
    gesture.current = { kind: 'move', x: p.x, z: p.z, moved: false };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };

  const selectedRects = useCallback(
    (selection: Ref[]): Rect[] =>
      selection.flatMap((r) => {
        if (r.type === 'space') { const s = spaces.find((x) => x.id === r.id); return s ? [rectOf(s.geometry)] : []; }
        if (r.type === 'asset') { const a = assets.find((x) => x.assetId === r.id); return a ? [assetBounds(a)] : []; }
        if (r.type === 'element') { const el = elements.find((x) => x.id === r.id); return el ? [rectOf(el.geometry)] : []; }
        return [];
      }),
    [spaces, assets, elements],
  );

  const onBgDown = (e: RPointerEvent) => {
    const p = toWorld(e);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    if (e.button === 1 || (tool === 'select' && !readOnly && false)) return;
    if (tool === 'select') {
      if (!(e.shiftKey || e.ctrlKey)) dispatch({ type: 'select', refs: [] });
      gesture.current = { kind: 'pan', sx: e.clientX, sz: e.clientY, vb };
    } else if (tool === 'room' || tool === 'stairs' || tool === 'lift') {
      gesture.current = { kind: 'draw', x: snap(p.x), z: snap(p.z) };
      setPreview({ x0: snap(p.x), z0: snap(p.z), x1: snap(p.x), z1: snap(p.z) });
    } else if (tool === 'wall') {
      gesture.current = { kind: 'wall', x: snap(p.x), z: snap(p.z) };
      setWallPreview([snap(p.x), snap(p.z), snap(p.x), snap(p.z)]);
    } else if (tool === 'machine') {
      placeMachine(p.x, p.z);
    } else if (tool === 'node') {
      addNavNode(p.x, p.z);
    } else if (tool === 'edge') {
      setEdgeFrom(null);
    } else if (tool === 'door') {
      const hit = walls.map((w) => ({ w, ...distToSegment(p.x, p.z, w.from, w.to) })).sort((a, b) => a.d - b.d)[0];
      if (hit && hit.d < 0.6) addOpening(hit.w.id, hit.t * wallLength(hit.w));
    }
  };

  const onMove = (e: RPointerEvent) => {
    const p = toWorld(e);
    setCursor({ x: round2(p.x), z: round2(p.z) });
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pan') {
      const r = svgRef.current!.getBoundingClientRect();
      const scale = Math.min(r.width / g.vb.w, r.height / g.vb.h) || 1;
      setVb({ ...g.vb, x: g.vb.x - (e.clientX - g.sx) / scale, z: g.vb.z - (e.clientY - g.sz) / scale });
    } else if (g.kind === 'draw') {
      setPreview(normRect({ x0: g.x, z0: g.z, x1: snap(p.x), z1: snap(p.z) }));
    } else if (g.kind === 'wall') {
      let x = snap(p.x);
      let z = snap(p.z);
      if (Math.abs(x - g.x) >= Math.abs(z - g.z)) z = g.z; else x = g.x; // axis-aligned walls
      setWallPreview([g.x, g.z, x, z]);
    } else if (g.kind === 'move') {
      let dx = snap(p.x - g.x);
      let dz = snap(p.z - g.z);
      if (dx || dz) g.moved = true;
      const rects = selectedRects(state.selection);
      if (rects.length === 1 && g.moved) {
        const others = [...spaces.map((s) => rectOf(s.geometry)), ...assets.map(assetBounds)].filter((r) => !rects.includes(r));
        const r0 = rects[0];
        const al = alignRect({ x0: r0.x0 + dx, z0: r0.z0 + dz, x1: r0.x1 + dx, z1: r0.z1 + dz }, others);
        dx += al.dx;
        dz += al.dz;
        setGuides(al.guides);
      }
      setOffset({ dx, dz });
    } else if (g.kind === 'resize') {
      setPreview(resizeRect(g.base, g.handle, snap(p.x), snap(p.z)));
    }
  };

  const onUp = () => {
    const g = gesture.current;
    gesture.current = null;
    setGuides([]);
    if (!g) return;
    if (g.kind === 'draw' && preview) {
      if (preview.x1 - preview.x0 >= MIN_SIZE_M && preview.z1 - preview.z0 >= MIN_SIZE_M) {
        if (tool === 'room') addSpace(preview);
        else addVertical(tool === 'lift' ? 'ELEVATOR' : 'STAIRS', preview);
        setTool('select');
      }
      setPreview(null);
    } else if (g.kind === 'wall' && wallPreview) {
      const [x0, z0, x1, z1] = wallPreview;
      if (Math.hypot(x1 - x0, z1 - z0) >= MIN_SIZE_M) addWall([x0, z0], [x1, z1]);
      setWallPreview(null);
    } else if (g.kind === 'move' && offset && (offset.dx || offset.dz)) {
      const { dx, dz } = offset;
      const selectedIds = new Set(state.selection.map((s) => s.id));
      const spaceSel = state.selection.filter((s) => s.type === 'space');
      const offender = spaceSel.find((s) => doc.assetPlacements.some((a) => a.spaceId === s.id && a.lifecycleStatus !== 'RETIRED' && !selectedIds.has(a.assetId)));
      if (offender) {
        const sp = spaces.find((s) => s.id === offender.id)!;
        const r = rectOf(sp.geometry);
        setSpaceRect(sp.id, { x0: r.x0 + dx, z0: r.z0 + dz, x1: r.x1 + dx, z1: r.z1 + dz }, 'move');
      } else dispatch({ type: 'nudge', refs: state.selection, dx, dz });
      dispatch({ type: 'endGesture' });
    } else if (g.kind === 'resize' && preview) {
      setSpaceRect(g.id, preview, 'resize');
      setPreview(null);
    }
    setOffset(null);
  };

  const onWheel = (e: RWheelEvent) => {
    const p = toWorld(e);
    const f = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    setVb((v) => ({ x: p.x - (p.x - v.x) * f, z: p.z - (p.z - v.z) * f, w: v.w * f, h: v.h * f }));
  };

  const startResize = (e: RPointerEvent, id: string, handle: Handle, base: Rect) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    gesture.current = { kind: 'resize', id, handle, base };
    setPreview(base);
  };

  const shifted = (r: Rect, ref: Ref): Rect => (offset && isSel(ref) ? { x0: r.x0 + offset.dx, z0: r.z0 + offset.dz, x1: r.x1 + offset.dx, z1: r.z1 + offset.dz } : r);
  const single = state.selection.length === 1 ? state.selection[0] : null;
  const dim = (v: number) => `${round2(v)} m`;

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden bg-graphite-950" data-testid="canvas-2d">
      <svg
        ref={svgRef}
        role="application"
        aria-label="2-D floor plan editor"
        viewBox={`${vb.x} ${vb.z} ${vb.w} ${vb.h}`}
        className="h-full w-full touch-none select-none"
        style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }}
        onPointerDown={onBgDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onWheel={onWheel}
      >
        <defs>
          <pattern id="fc-grid-minor" width={1} height={1} patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="#273041" strokeWidth={0.5} vectorEffect="non-scaling-stroke" /></pattern>
          <pattern id="fc-grid-major" width={5} height={5} patternUnits="userSpaceOnUse"><path d="M5 0H0V5" fill="none" stroke="#3a455a" strokeWidth={0.8} vectorEffect="non-scaling-stroke" /></pattern>
        </defs>
        <rect x={vb.x - 500} y={vb.z - 500} width={vb.w + 1000} height={vb.h + 1000} fill="url(#fc-grid-minor)" pointerEvents="all" data-bg />
        <rect x={vb.x - 500} y={vb.z - 500} width={vb.w + 1000} height={vb.h + 1000} fill="url(#fc-grid-major)" pointerEvents="none" />
        {floor && (() => { const r = rectOf(floor.footprint); return <rect x={r.x0} y={r.z0} width={r.x1 - r.x0} height={r.z1 - r.z0} fill="none" stroke="#5b6b85" strokeDasharray="1 0.5" strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />; })()}

        {spaces.map((s) => {
          const ref: Ref = { type: 'space', id: s.id };
          const r = shifted(rectOf(s.geometry), ref);
          const sel = isSel(ref);
          return (
            <g key={s.id} data-testid={`space-${s.id}`} opacity={s.isActive ? 1 : 0.35}>
              <rect
                x={r.x0} y={r.z0} width={r.x1 - r.x0} height={r.z1 - r.z0}
                fill={SPACE_FILL[s.spaceType] ?? '#1f2937'} fillOpacity={0.75}
                stroke={sel ? '#4fd1e3' : '#4b5a73'} strokeWidth={sel ? 2.5 : 1.2} strokeDasharray={s.isActive ? undefined : '0.6 0.4'}
                vectorEffect="non-scaling-stroke" onPointerDown={(e) => selectRef(e, ref)} style={{ cursor: tool === 'select' && !readOnly ? 'move' : undefined }}
              />
              <text x={r.x0 + 0.4} y={r.z0 + fs * 1.3} fontSize={fs} fill="#c3ccdb" pointerEvents="none">{s.name}</text>
              <text x={r.x0 + 0.4} y={r.z0 + fs * 2.5} fontSize={fs * 0.8} fill="#7d8aa3" pointerEvents="none">{round2((r.x1 - r.x0) * (r.z1 - r.z0))} m²</text>
            </g>
          );
        })}

        {elements.map((el) => {
          const ref: Ref = { type: 'element', id: el.id };
          const r = shifted(rectOf(el.geometry), ref);
          const sel = isSel(ref);
          return (
            <g key={el.id} opacity={el.isActive ? 1 : 0.35}>
              <rect x={r.x0} y={r.z0} width={r.x1 - r.x0} height={r.z1 - r.z0} fill={el.kind === 'ELEVATOR' ? '#5a3a7a' : '#7a5a2a'} fillOpacity={0.55} stroke={sel ? '#4fd1e3' : '#d9a441'} strokeWidth={sel ? 2.5 : 1.2} vectorEffect="non-scaling-stroke" onPointerDown={(e) => selectRef(e, ref)} />
              <text x={r.x0 + 0.2} y={r.z0 + fs} fontSize={fs * 0.9} fill="#f3e6c7" pointerEvents="none">{el.kind === 'ELEVATOR' ? '⇅' : '≡'} {el.name}</text>
            </g>
          );
        })}

        {walls.map((w) => {
          const ref: Ref = { type: 'wall', id: w.id };
          const sel = isSel(ref);
          const len = wallLength(w) || 1;
          const ux = (w.to[0] - w.from[0]) / len;
          const uz = (w.to[1] - w.from[1]) / len;
          const o = offset && sel ? offset : { dx: 0, dz: 0 };
          return (
            <g key={w.id} data-testid={`wall-${w.id}`} transform={`translate(${o.dx} ${o.dz})`} opacity={(w as { isActive?: boolean }).isActive === false ? 0.35 : 1}>
              <line x1={w.from[0]} y1={w.from[1]} x2={w.to[0]} y2={w.to[1]} stroke={sel ? '#4fd1e3' : '#9aa7bd'} strokeWidth={sel ? 4 : 3} strokeDasharray={(w as { isActive?: boolean }).isActive === false ? '4 3' : undefined} vectorEffect="non-scaling-stroke" strokeLinecap="square" />
              {w.openings.map((op, i) => (
                <line key={op.id ?? i} x1={w.from[0] + ux * op.from} y1={w.from[1] + uz * op.from} x2={w.from[0] + ux * op.to} y2={w.from[1] + uz * op.to} stroke="#22304a" strokeWidth={5} vectorEffect="non-scaling-stroke" />
              ))}
              {w.openings.map((op, i) => (
                <line key={`d${op.id ?? i}`} x1={w.from[0] + ux * op.from} y1={w.from[1] + uz * op.from} x2={w.from[0] + ux * op.to} y2={w.from[1] + uz * op.to} stroke={op.kind === 'WINDOW' ? '#7fd0ff' : '#e0b04a'} strokeWidth={1.5} strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />
              ))}
              <line x1={w.from[0]} y1={w.from[1]} x2={w.to[0]} y2={w.to[1]} stroke="transparent" strokeWidth={14} vectorEffect="non-scaling-stroke" onPointerDown={(e) => selectRef(e, ref)} />
            </g>
          );
        })}

        {assets.map((a) => {
          const ref: Ref = { type: 'asset', id: a.assetId };
          const sel = isSel(ref);
          const o = offset && sel ? offset : { dx: 0, dz: 0 };
          return (
            <g key={a.assetId} data-testid={`asset-${a.assetId}`} opacity={a.lifecycleStatus === 'RETIRED' ? 0.35 : 1} transform={`translate(${a.position.x + o.dx} ${a.position.z + o.dz}) rotate(${a.rotationYDeg})`} onPointerDown={(e) => selectRef(e, ref)}>
              <rect x={-a.footprint.width / 2} y={-a.footprint.depth / 2} width={a.footprint.width} height={a.footprint.depth} fill="#0f3d47" stroke={sel ? '#4fd1e3' : '#22b8cf'} strokeWidth={sel ? 2.5 : 1.3} strokeDasharray={a.lifecycleStatus === 'RETIRED' ? '0.5 0.3' : undefined} vectorEffect="non-scaling-stroke" />
              <line x1={0} y1={0} x2={0} y2={-a.footprint.depth / 2} stroke="#4fd1e3" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
              <text transform={`rotate(${-a.rotationYDeg})`} textAnchor="middle" dy={fs * 0.35} fontSize={fs * 0.85} fill="#e8f7fa" pointerEvents="none">{a.assetId}</text>
            </g>
          );
        })}

        {showNav && (
          <g data-testid="nav-overlay">
            {visibleEdges.map(({ e, a, b }) => {
              const ref: Ref = { type: 'edge', id: edgeId(e) };
              const sel = isSel(ref);
              const oa = offset && isSel({ type: 'node', id: a.id }) ? offset : { dx: 0, dz: 0 };
              const ob = offset && isSel({ type: 'node', id: b.id }) ? offset : { dx: 0, dz: 0 };
              const colour = e.type === 'DOOR' ? '#e0b04a' : '#3ddc97';
              return (
                <g key={edgeId(e)} data-testid={`nav-edge-${edgeId(e)}`}>
                  <line x1={a.position.x + oa.dx} y1={a.position.z + oa.dz} x2={b.position.x + ob.dx} y2={b.position.z + ob.dz} stroke={sel ? '#4fd1e3' : colour} strokeWidth={sel ? 3 : 1.6} strokeDasharray="5 3" vectorEffect="non-scaling-stroke" pointerEvents="none" />
                  <line x1={a.position.x + oa.dx} y1={a.position.z + oa.dz} x2={b.position.x + ob.dx} y2={b.position.z + ob.dz} stroke="transparent" strokeWidth={10} vectorEffect="non-scaling-stroke" onPointerDown={(ev) => { if (tool === 'select') selectRef(ev, ref); }} />
                </g>
              );
            })}
            {visibleNodes.map((n) => {
              const ref: Ref = { type: 'node', id: n.id };
              const sel = isSel(ref);
              const o = offset && sel ? offset : { dx: 0, dz: 0 };
              const vertical = n.kind === 'STAIR_LANDING' || n.kind === 'LIFT_LOBBY';
              const r = Math.max(vb.w / 220, 0.28);
              return (
                <g key={n.id} data-testid={`nav-node-${n.id}`} transform={`translate(${n.position.x + o.dx} ${n.position.z + o.dz})`} onPointerDown={(ev) => selectRef(ev, ref)} style={{ cursor: tool === 'select' || tool === 'edge' ? 'pointer' : undefined }}>
                  {vertical ? <rect x={-r} y={-r} width={r * 2} height={r * 2} fill="#d9a441" stroke={sel ? '#4fd1e3' : '#0b1018'} strokeWidth={sel ? 2.5 : 1} vectorEffect="non-scaling-stroke" /> : <circle r={r} fill={edgeFrom === n.id ? '#ff7ad9' : n.kind === 'DOOR' ? '#e0b04a' : n.kind === 'ASSET_APPROACH' ? '#22b8cf' : '#3ddc97'} stroke={sel ? '#4fd1e3' : '#0b1018'} strokeWidth={sel ? 2.5 : 1} vectorEffect="non-scaling-stroke" />}
                </g>
              );
            })}
          </g>
        )}

        {highlight && <HighlightBox doc={doc} refTarget={highlight} />}

        {single?.type === 'space' && !readOnly && (() => {
          const s = spaces.find((x) => x.id === single.id);
          if (!s || !s.isActive) return null;
          const r = preview && gesture.current?.kind === 'resize' ? preview : shifted(rectOf(s.geometry), single);
          const hs = Math.max(vb.w / 110, 0.3);
          return (
            <g>
              {HANDLES.map(([h, fx, fz]) => (
                <rect key={h} data-testid={`handle-${h}`} x={r.x0 + (r.x1 - r.x0) * fx - hs / 2} y={r.z0 + (r.z1 - r.z0) * fz - hs / 2} width={hs} height={hs} fill="#4fd1e3" stroke="#0b1018" strokeWidth={1} vectorEffect="non-scaling-stroke" style={{ cursor: `${h}-resize` }} onPointerDown={(e) => startResize(e, s.id, h, rectOf(s.geometry))} />
              ))}
              <text x={(r.x0 + r.x1) / 2} y={r.z0 - fs * 0.4} textAnchor="middle" fontSize={fs} fill="#4fd1e3" pointerEvents="none">{dim(r.x1 - r.x0)}</text>
              <text x={r.x1 + fs * 0.4} y={(r.z0 + r.z1) / 2} fontSize={fs} fill="#4fd1e3" pointerEvents="none">{dim(r.z1 - r.z0)}</text>
            </g>
          );
        })()}

        {guides.map((g, i) => g.axis === 'x'
          ? <line key={i} x1={g.at} x2={g.at} y1={vb.z} y2={vb.z + vb.h} stroke="#ff7ad9" strokeWidth={1} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" pointerEvents="none" />
          : <line key={i} y1={g.at} y2={g.at} x1={vb.x} x2={vb.x + vb.w} stroke="#ff7ad9" strokeWidth={1} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" pointerEvents="none" />)}

        {preview && (
          <g pointerEvents="none">
            <rect x={preview.x0} y={preview.z0} width={preview.x1 - preview.x0} height={preview.z1 - preview.z0} fill="#22b8cf" fillOpacity={0.15} stroke="#4fd1e3" strokeDasharray="4 3" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
            <text x={(preview.x0 + preview.x1) / 2} y={preview.z0 - fs * 0.4} textAnchor="middle" fontSize={fs} fill="#4fd1e3">{dim(preview.x1 - preview.x0)} × {dim(preview.z1 - preview.z0)}</text>
          </g>
        )}
        {wallPreview && (
          <g pointerEvents="none">
            <line x1={wallPreview[0]} y1={wallPreview[1]} x2={wallPreview[2]} y2={wallPreview[3]} stroke="#4fd1e3" strokeWidth={3} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
            <text x={(wallPreview[0] + wallPreview[2]) / 2} y={(wallPreview[1] + wallPreview[3]) / 2 - fs * 0.5} textAnchor="middle" fontSize={fs} fill="#4fd1e3">{dim(Math.hypot(wallPreview[2] - wallPreview[0], wallPreview[3] - wallPreview[1]))}</text>
          </g>
        )}
      </svg>
      <div className="pointer-events-none absolute bottom-2 left-2 rounded border border-graphite-700 bg-graphite-900/90 px-2 py-1 font-mono text-[12px] text-graphite-300" data-testid="xz-readout" aria-live="off">
        X {cursor ? cursor.x.toFixed(2) : '—'} · Z {cursor ? cursor.z.toFixed(2) : '—'} · grid {GRID_M} m · tool {tool}
      </div>
    </div>
  );
}

function HighlightBox({ doc, refTarget }: { doc: ReturnType<typeof useStudio>['doc']; refTarget: Ref }) {
  let r: Rect | null = null;
  if (refTarget.type === 'space') { const s = (doc.spaces ?? []).find((x) => x.id === refTarget.id); if (s) r = rectOf(s.geometry); }
  else if (refTarget.type === 'asset') { const a = doc.assetPlacements.find((x) => x.assetId === refTarget.id); if (a) r = assetBounds(a); }
  else if (refTarget.type === 'element') { const e = (doc.structuralElements ?? []).find((x) => x.id === refTarget.id); if (e) r = rectOf(e.geometry); }
  else if (refTarget.type === 'node') { const n = (doc.navNodes ?? []).find((x) => x.id === refTarget.id); if (n) r = { x0: n.position.x, z0: n.position.z, x1: n.position.x, z1: n.position.z }; }
  else if (refTarget.type === 'edge') { const e = (doc.navEdges ?? []).find((x) => `${x.from}->${x.to}` === refTarget.id); const nn = (doc.navNodes ?? []); const a = nn.find((x) => x.id === e?.from); const b = nn.find((x) => x.id === e?.to); if (a && b) r = normRect({ x0: a.position.x, z0: a.position.z, x1: b.position.x, z1: b.position.z }); }
  else if (refTarget.type === 'wall') { const w = [...doc.walls.exterior, ...doc.walls.interior].find((x) => x.id === refTarget.id); if (w) r = normRect({ x0: w.from[0], z0: w.from[1], x1: w.to[0], z1: w.to[1] }); }
  if (!r) return null;
  return <rect data-testid="canvas-highlight" x={r.x0 - 0.3} y={r.z0 - 0.3} width={r.x1 - r.x0 + 0.6} height={r.z1 - r.z0 + 0.6} fill="none" stroke="#ff5d5d" strokeWidth={3} strokeDasharray="2 1" vectorEffect="non-scaling-stroke" pointerEvents="none" />;
}
