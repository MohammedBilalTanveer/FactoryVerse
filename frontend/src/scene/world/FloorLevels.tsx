/**
 * One <FloorLevel> per floor, keyed by floor id. A level rebuilds only when its own content hash changes
 * (walls / spaces / structure of that floor, or detail tier) — a new layout revision therefore reconciles
 * by stable ids and the Canvas never remounts. Hidden floors are not mounted: zero draw calls.
 */
import { memo, useEffect, useMemo } from 'react';
import { Label3D } from '../labels/LabelLayer';
import type { ThreeEvent } from '@react-three/fiber';
import type { FactoryLayout, Floor } from '@/types/contracts';
import type { FloorView, RenderQuality } from '@/types/spatial';
import { buildFloorLevel } from '../architecture/levels';
import { getMaterials } from '../materials/library';
import { disposeObject } from '../models/merge';
import { explodeOffset, floorContentHash, floorDetail, floorMap, geometryBounds, isLegacyFloor } from '../utils/floors';

interface LevelProps {
  layout: FactoryLayout;
  floor: Floor;
  view?: FloorView;
  quality: RenderQuality;
  showLabels: boolean;
  onSpaceClick?: (spaceId: string) => void;
}

const FloorLevel = memo(function FloorLevel({ layout, floor, view, quality, showLabels, onSpaceClick }: LevelProps) {
  const detail = floorDetail(floor, view, quality);
  const hash = floorContentHash(layout, floor.id, detail);
  const built = useMemo(() => buildFloorLevel(layout, floor, getMaterials(), detail), [hash]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      disposeObject(built.root);
      for (const p of built.picks) disposeObject(p.mesh);
    },
    [built],
  );

  // exploded view: stretch stairs / lifts between the shifted floors
  const mode = view?.mode;
  useEffect(() => {
    const fm = floorMap(layout);
    for (const s of built.structures) {
      const t = s.targetFloorId ? fm.get(s.targetFloorId) : undefined;
      s.group.scale.y = t ? 1 + (explodeOffset(t, mode) - explodeOffset(floor, mode)) / s.riseM : 1;
    }
  }, [built, mode, layout, floor]);

  const click = (id: string) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSpaceClick?.(id);
  };
  const spaces = (layout.spaces ?? []).filter((s) => s.floorId === floor.id && s.isActive && !isLegacyFloor(floor));
  return (
    <group position-y={floor.elevationM + explodeOffset(floor, mode)}>
      <primitive object={built.root} />
      {onSpaceClick &&
        built.picks.map((p) => (
          <primitive key={p.spaceId} object={p.mesh} onClick={click(p.spaceId)} />
        ))}
      {showLabels &&
        detail === 'high' &&
        spaces.map((s) => {
          const b = geometryBounds(s.geometry);
          return (
            <Label3D key={s.id} id={`space:${s.id}`} position={[(b[0] + b[2]) / 2, 0.6, (b[1] + b[3]) / 2]} maxDistance={55} priority={0}>
              <div style={{ padding: '2px 7px', borderRadius: 3, background: 'rgba(10,13,18,0.62)', color: '#d3d9e1', font: '600 10.5px Inter, Segoe UI, sans-serif', letterSpacing: '0.06em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                {s.name}
              </div>
            </Label3D>
          );
        })}
    </group>
  );
});

export function FloorLevels({ layout, visible, ...rest }: Omit<LevelProps, 'floor'> & { visible: Set<string> }) {
  return (
    <>
      {(layout.floors ?? [])
        .filter((f) => visible.has(f.id))
        .map((f) => (
          <FloorLevel key={f.id} layout={layout} floor={f} {...rest} />
        ))}
    </>
  );
}
