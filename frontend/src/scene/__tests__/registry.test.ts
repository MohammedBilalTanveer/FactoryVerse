import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import registryJson from '@seed/asset_registry.json';
import { MODEL_REGISTRY, getModelDefinition, GENERIC_MODEL, glbUrlFor, hasModel } from '../models/registry';
import { getMaterials } from '../materials/library';

const assets = registryJson.assets as {
  assetId: string;
  name: string;
  modelKey: string;
  footprint: { width: number; depth: number; height: number };
}[];

describe('model registry', () => {
  it('has a procedural model for every modelKey in the asset registry', () => {
    const keys = [...new Set(assets.map((a) => a.modelKey))];
    expect(keys).toHaveLength(9);
    for (const key of keys) expect(hasModel(key), key).toBe(true);
    expect(Object.keys(MODEL_REGISTRY).sort()).toEqual([...keys].sort());
  });

  it('falls back to the labelled generic enclosure for unknown keys', () => {
    expect(getModelDefinition('does_not_exist')).toBe(GENERIC_MODEL);
    expect(glbUrlFor('cnc_turning_centre')).toBe('/assets/models/cnc_turning_centre.glb');
  });

  it('builds every model within its footprint, merged into few draw calls', () => {
    const mats = getMaterials();
    for (const a of assets) {
      const def = getModelDefinition(a.modelKey);
      const inst = def.build({ assetId: a.assetId, name: a.name, modelKey: a.modelKey, footprint: a.footprint }, mats);
      inst.indicator?.setStatus('WARNING');
      inst.update?.(0.016, 1, true);
      inst.root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(inst.root);
      const size = box.getSize(new THREE.Vector3());
      const tol = (v: number) => v * 1.15 + 0.3;
      expect(size.x, `${a.assetId} width ${size.x}`).toBeLessThanOrEqual(tol(a.footprint.width));
      expect(size.z, `${a.assetId} depth ${size.z}`).toBeLessThanOrEqual(tol(a.footprint.depth));
      expect(size.y, `${a.assetId} height ${size.y}`).toBeLessThanOrEqual(tol(a.footprint.height));
      expect(box.min.y, `${a.assetId} floor`).toBeGreaterThanOrEqual(-0.01);
      expect(inst.stats?.after ?? 0, `${a.assetId} draw calls`).toBeLessThan(90);
      expect(inst.stats?.before ?? 0).toBeGreaterThan((inst.stats?.after ?? 0) * 3);
    }
  }, 20_000);

  it('builds the generic enclosure for an unknown key', () => {
    const inst = GENERIC_MODEL.build(
      { assetId: 'X', name: 'X', modelKey: 'mystery', footprint: { width: 2, depth: 1, height: 2 } },
      getMaterials(),
    );
    expect(inst.root.children.length).toBeGreaterThan(0);
    expect(inst.indicator).toBeDefined();
  });
});
