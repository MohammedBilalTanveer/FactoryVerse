/** SVG floor-plan minimap (implements FactoryMinimapProps, types/spatial.ts). North is up (−Z). */
import { useMemo } from 'react';
import type { FactoryMinimapProps } from '@/types/spatial';
import type { WallSegment } from '@/types/contracts';
import { siteBounds } from '@/scene/utils/coords';
import { STATUS_COLOR, STATUS_TEXT } from '@/scene/assets/status';
import { activeFloors, assetFloorId, floorMap, geometryBounds, isLegacyFloor, isMultiFloor, splitRoute } from '@/scene/utils/floors';

function wallPieces(w: WallSegment): [number, number, number, number][] {
  const [x0, z0] = w.from;
  const [x1, z1] = w.to;
  const len = Math.hypot(x1 - x0, z1 - z0) || 1;
  const ux = (x1 - x0) / len;
  const uz = (z1 - z0) / len;
  const out: [number, number, number, number][] = [];
  let cur = 0;
  for (const o of [...w.openings].sort((a, b) => a.from - b.from)) {
    if (o.from > cur) out.push([x0 + ux * cur, z0 + uz * cur, x0 + ux * o.from, z0 + uz * o.from]);
    cur = o.to;
  }
  if (cur < len) out.push([x0 + ux * cur, z0 + uz * cur, x1, z1]);
  return out;
}

const ZONE_FILL: Record<string, string> = {
  PRODUCTION: '#1b212b',
  CIRCULATION: '#151a22',
  LAB: '#1a2230',
  SUPPORT: '#1b2029',
  STORAGE: '#1d1f27',
  LOGISTICS: '#1b2226',
  UTILITY: '#1f2228',
};

export function FactoryMinimap({ layout, assets: allAssets, selectedAssetId, cameraPose, route, floorId, onSelectAsset, onSelectZone, className }: FactoryMinimapProps) {
  const b = useMemo(() => siteBounds(layout, 3), [layout]);
  // multi-floor: draw only the selected floor (omitted = ground level, as before v2)
  const multi = isMultiFloor(layout);
  const floor = useMemo(() => {
    if (!multi) return undefined;
    const fm = floorMap(layout);
    return (floorId ? fm.get(floorId) : undefined) ?? activeFloors(layout).find(isLegacyFloor);
  }, [layout, multi, floorId]);
  const upper = !!floor && !isLegacyFloor(floor);
  const onFloor = useMemo(() => {
    const fm = floorMap(layout);
    return (id?: string | null) => (!floor ? true : upper ? id === floor.id : id == null || fm.get(id)?.elevationM === 0);
  }, [layout, floor, upper]);
  const assets = useMemo(() => (floor ? allAssets.filter((a) => onFloor(assetFloorId(a, layout))) : allAssets), [allAssets, floor, onFloor, layout]);
  const walls = useMemo(
    () => ({
      ext: layout.walls.exterior.filter((w) => onFloor(w.floorId)).flatMap(wallPieces),
      int: layout.walls.interior.filter((w) => onFloor(w.floorId)).flatMap(wallPieces),
    }),
    [layout, onFloor],
  );
  const spaces = useMemo(() => (upper ? (layout.spaces ?? []).filter((sp) => sp.floorId === floor!.id && sp.isActive) : []), [layout, upper, floor]);
  const legs = useMemo(() => (route && multi ? splitRoute(route, layout) : []), [route, multi, layout]);
  const fm2 = useMemo(() => floorMap(layout), [layout]);
  const routeLines = legs.length ? legs.filter((l) => !l.vertical && onFloor(l.floorId)).map((l) => l.points) : route ? [route.points] : [];
  const markers = legs.flatMap((l) => {
    if (!l.vertical) return [];
    const name = l.label?.replace(/^(Take|Use)\s+/i, '') ?? (l.kind === 'ELEVATOR' ? 'Lift' : 'Stairs');
    const out: { x: number; z: number; text: string }[] = [];
    if (onFloor(l.fromFloorId)) out.push({ x: l.points[0].x, z: l.points[0].z, text: `↑ ${name} to ${fm2.get(l.toFloorId ?? '')?.name ?? 'next floor'}` });
    if (onFloor(l.toFloorId)) out.push({ x: l.points[l.points.length - 1].x, z: l.points[l.points.length - 1].z, text: `↓ ${name} from ${fm2.get(l.fromFloorId ?? '')?.name ?? 'previous floor'}` });
    return out;
  });
  const vb = `${b[0]} ${b[1]} ${b[2] - b[0]} ${b[3] - b[1]}`;
  let cam: { x: number; z: number; ang: number } | null = null;
  if (cameraPose) {
    const dx = cameraPose.target.x - cameraPose.position.x;
    const dz = cameraPose.target.z - cameraPose.position.z;
    cam = { x: Math.min(b[2], Math.max(b[0], cameraPose.position.x)), z: Math.min(b[3], Math.max(b[1], cameraPose.position.z)), ang: (Math.atan2(dz, dx) * 180) / Math.PI };
  }
  return (
    <div className={className} style={{ background: '#10141b', border: '1px solid #262e3a', borderRadius: 8, padding: 6 }}>
      <svg viewBox={vb} style={{ width: '100%', height: '100%', display: 'block' }} role="img" aria-label="Plant floor plan">
        {(upper ? [] : layout.buildings).map((bd) => (
          <rect key={bd.id} x={bd.footprint[0]} y={bd.footprint[1]} width={bd.footprint[2] - bd.footprint[0]} height={bd.footprint[3] - bd.footprint[1]} fill="#0a0d12" />
        ))}
        {upper && floor && (() => {
          const fb = geometryBounds(floor.footprint);
          return <rect x={fb[0]} y={fb[1]} width={fb[2] - fb[0]} height={fb[3] - fb[1]} fill="#0a0d12" />;
        })()}
        {spaces.map((sp) => {
          const sb = geometryBounds(sp.geometry);
          return (
            <g key={sp.id} style={{ cursor: sp.zoneId ? 'pointer' : 'default' }} onClick={() => sp.zoneId && onSelectZone(sp.zoneId)}>
              <rect x={sb[0]} y={sb[1]} width={sb[2] - sb[0]} height={sb[3] - sb[1]} fill={sp.spaceType === 'CORRIDOR' ? '#151a22' : '#1a2230'} stroke="#343e4d" strokeWidth={0.2}>
                <title>{sp.name}</title>
              </rect>
              {sp.spaceType !== 'CORRIDOR' && (
                <text x={(sb[0] + sb[2]) / 2} y={sb[1] + 2.6} fill="#6b778a" fontSize={2.1} textAnchor="middle" style={{ pointerEvents: 'none', fontFamily: 'Inter, Segoe UI, sans-serif' }}>
                  {sp.name}
                </text>
              )}
            </g>
          );
        })}
        {(upper ? [] : layout.zones).map((z) => (
          <g key={z.id} style={{ cursor: 'pointer' }} onClick={() => onSelectZone(z.id)}>
            <rect x={z.bounds[0]} y={z.bounds[1]} width={z.bounds[2] - z.bounds[0]} height={z.bounds[3] - z.bounds[1]} fill={ZONE_FILL[z.zoneType] ?? '#1b212b'} stroke="#343e4d" strokeWidth={0.2}>
              <title>{z.name}</title>
            </rect>
            {z.zoneType !== 'CIRCULATION' && (
              <text x={(z.bounds[0] + z.bounds[2]) / 2} y={z.bounds[1] + 2.6} fill="#6b778a" fontSize={2.1} textAnchor="middle" style={{ pointerEvents: 'none', fontFamily: 'Inter, Segoe UI, sans-serif' }}>
                {z.name}
              </text>
            )}
          </g>
        ))}
        {walls.int.map((s, i) => (
          <line key={`i${i}`} x1={s[0]} y1={s[1]} x2={s[2]} y2={s[3]} stroke="#4a5566" strokeWidth={0.3} />
        ))}
        {walls.ext.map((s, i) => (
          <line key={`e${i}`} x1={s[0]} y1={s[1]} x2={s[2]} y2={s[3]} stroke="#98a3b3" strokeWidth={0.6} />
        ))}
        {routeLines.map((pts, i) =>
          pts.length > 1 ? <polyline key={i} points={pts.map((p) => `${p.x},${p.z}`).join(' ')} fill="none" stroke="#4fd1e3" strokeWidth={0.7} strokeLinejoin="round" strokeDasharray="1.6 0.8" /> : null,
        )}
        {markers.map((mk, i) => (
          <g key={`m${i}`} style={{ pointerEvents: 'none' }}>
            <circle cx={mk.x} cy={mk.z} r={1.1} fill="#0a0d12" stroke="#4fd1e3" strokeWidth={0.35} />
            <text x={mk.x} y={mk.z - 1.8} fill="#4fd1e3" fontSize={1.9} textAnchor="middle" style={{ fontFamily: 'Inter, Segoe UI, sans-serif' }}>
              {mk.text}
            </text>
          </g>
        ))}
        {assets.map((a) => {
          const sel = a.assetId === selectedAssetId;
          return (
            <g key={a.assetId} style={{ cursor: 'pointer' }} onClick={(e) => { e.stopPropagation(); onSelectAsset(a.assetId); }}>
              <title>{`${a.name} (${a.assetId}) — ${STATUS_TEXT[a.status]}`}</title>
              {sel && <circle cx={a.position.x} cy={a.position.z} r={2.4} fill="none" stroke="#4fd1e3" strokeWidth={0.45} />}
              <circle cx={a.position.x} cy={a.position.z} r={1.3} fill={STATUS_COLOR[a.status]} stroke="#0a0d12" strokeWidth={0.3} />
              <text x={a.position.x} y={a.position.z - 2.0} fill={sel ? '#e4e8ee' : '#98a3b3'} fontSize={1.9} textAnchor="middle" style={{ fontFamily: 'JetBrains Mono, Consolas, monospace', pointerEvents: 'none' }}>
                {a.assetId}
              </text>
            </g>
          );
        })}
        {cam && (
          <g transform={`translate(${cam.x} ${cam.z}) rotate(${cam.ang})`} style={{ pointerEvents: 'none' }}>
            <path d="M0 0 L7 -3.5 L7 3.5 Z" fill="#4fd1e3" opacity={0.18} />
            <circle r={1.1} fill="#4fd1e3" stroke="#0a0d12" strokeWidth={0.3} />
          </g>
        )}
      </svg>
    </div>
  );
}
