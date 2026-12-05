/**
 * Fallback for unknown modelKeys: a clearly labelled machine enclosure sized to the footprint,
 * never silently skipped (INTEGRATION_GUIDE §3.1).
 */
import * as THREE from 'three';
import { plateTexture } from '../materials/canvasText';
import { Kit } from './kit';
import { cabinet, levelFeet, louvre, stackLight } from './parts';
import { finalize, type ModelDefinition } from './types';

export const genericEnclosure: ModelDefinition = {
  modelKey: '__generic__',
  label: 'Generic machine enclosure',
  nominal: { width: 2, depth: 1.5, height: 2 },
  build(ctx, m) {
    const k = Kit.create(m, 'generic');
    const w = Math.max(0.6, ctx.footprint.width);
    const d = Math.max(0.6, ctx.footprint.depth);
    const h = Math.max(0.8, ctx.footprint.height) - 0.25;
    k.boxMM([-w / 2 + 0.05, 0.05, -d / 2 + 0.05], [w / 2 - 0.05, 0.14, d / 2 - 0.05], m.machineDark);
    levelFeet(k, [
      [-w / 2 + 0.12, -d / 2 + 0.12],
      [w / 2 - 0.12, -d / 2 + 0.12],
      [-w / 2 + 0.12, d / 2 - 0.12],
      [w / 2 - 0.12, d / 2 - 0.12],
    ]);
    k.boxMM([-w / 2, 0.14, -d / 2], [w / 2 * 0.55, h, d / 2], m.machineGrey, { r: 0.02 });
    louvre(k, [-w * 0.2, h * 0.35, d / 2 + 0.002], Math.min(0.6, w * 0.3), 0.3);
    const label = new THREE.MeshStandardMaterial({ map: plateTexture(`${ctx.modelKey}`, '#f2c230', '#111'), roughness: 0.5 });
    label.userData = { shared: false };
    k.plane(Math.min(w * 0.6, 1.2), Math.min(w * 0.6, 1.2) / 4, label, [-w * 0.2, h * 0.75, d / 2 + 0.003]);
    const cab = k.plain('cab', [w / 2 * 0.55 + (w / 2 * 0.45) / 2, 0.14, 0]);
    cabinet(cab, [0, 0, 0], w / 2 * 0.42, Math.min(1.8, h - 0.2), d * 0.6, m.machineGrey);
    const indicator = stackLight(k, [w / 2 * 0.4, h, d / 2 - 0.15], 0.1);
    return finalize(k, ctx, { width: w, depth: d, height: h + 0.25 }, { indicator, labelHeight: h + 0.4 });
  },
};
