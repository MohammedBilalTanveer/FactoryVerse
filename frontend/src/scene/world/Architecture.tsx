/**
 * Mounts the procedural plant (architecture + props) and runs the dollhouse cutaway:
 * roofs and upper wall bands facing the camera are hidden while the camera is above the eaves.
 */
import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Asset, FactoryLayout } from '@/types/contracts';
import { buildArchitecture } from '../architecture/building';
import { buildProps } from '../architecture/props';
import { getMaterials } from '../materials/library';
import { applyPbrToLibrary } from '../materials/pbr';
import type { RenderQuality } from '@/types/spatial';
import { disposeObject } from '../models/merge';
import { legacyLayout } from '../utils/floors';
import { Fixtures } from './Lighting';

/** Stable key so the plant is only rebuilt when geometry-relevant data changes (not on status updates). */
export function layoutKey(layout: FactoryLayout, assets: Asset[]): string {
  return JSON.stringify([
    layout.buildings.map((b) => [b.id, b.footprint, b.eaveHeight]),
    layout.walls.exterior.length,
    layout.walls.interior.length,
    layout.zones.map((z) => z.id),
    assets.map((a) => [a.assetId, a.position.x, a.position.z, a.rotation.y, a.footprint.width, a.footprint.depth]),
  ]);
}

export function Architecture({ layout: fullLayout, assets, quality = 'high', forceCutaway = false, visible = true, hiddenBuildings }: { layout: FactoryLayout; assets: Asset[]; quality?: RenderQuality; forceCutaway?: boolean; /** false when the ground floor is hidden: the merged legacy shell goes with it */ visible?: boolean; /** buildings whose ground floors are hidden: roof + upper shell hidden */ hiddenBuildings?: Set<string> }) {
  // upper-floor walls are drawn by FloorLevels; the legacy builder only gets ground-level walls
  const layout = useMemo(() => legacyLayout(fullLayout), [fullLayout]);
  const key = layoutKey(layout, assets);
  const built = useMemo(() => {
    const m = getMaterials();
    const arch = buildArchitecture(layout, assets, m);
    const props = buildProps(layout, assets, m);
    arch.root.add(props);
    return arch;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => () => disposeObject(built.root), [built]);
  useEffect(() => {
    applyPbrToLibrary(getMaterials(), quality);
  }, [quality]);

  useFrame(({ camera }) => {
    if (!visible) return;
    const { x, y, z } = camera.position;
    for (const c of built.cutaways) {
      const above = y > c.eave + 0.5;
      let visible = true;
      if (forceCutaway) visible = false;
      else if (above) {
        if (!c.normal) visible = false;
        else visible = (x - c.center[0]) * c.normal[0] + (z - c.center[1]) * c.normal[1] < 0;
      } else if (!c.normal) {
        visible = true;
      }
      if (c.buildingId && hiddenBuildings?.has(c.buildingId)) visible = false;
      c.group.visible = visible;
    }
  });

  return (
    <>
      <group visible={visible}>
        <primitive object={built.root} />
      </group>
      {visible && <Fixtures fixtures={built.fixtures} />}
    </>
  );
}
