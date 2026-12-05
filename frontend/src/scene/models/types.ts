import * as THREE from 'three';
import type { MaterialLibrary } from '../materials/library';
import type { StatusIndicator } from './parts';
import { mergeStatic, type MergeStats } from './merge';
import type { Kit } from './kit';

export interface ModelBuildContext {
  assetId: string;
  name: string;
  modelKey: string;
  footprint: { width: number; depth: number; height: number };
}

export interface ModelInstance {
  /** Origin at footprint centre on the floor, operator side facing local +Z. */
  root: THREE.Group;
  indicator?: StatusIndicator;
  /** Per-frame animation. `running` is false when the asset is stopped (fault/maintenance/offline). */
  update?: (dt: number, t: number, running: boolean) => void;
  /** Height (m, model space) above which labels are placed. */
  labelHeight: number;
  stats?: MergeStats;
}

export type ModelBuilder = (ctx: ModelBuildContext, m: MaterialLibrary) => ModelInstance;

export interface ModelDefinition {
  modelKey: string;
  label: string;
  /** Footprint the procedural model was authored for (W × D × H). */
  nominal: { width: number; depth: number; height: number };
  build: ModelBuilder;
}

/**
 * Merge static parts and fit the authored model to the asset footprint with a uniform scale
 * (never distorts proportions; clamped to ±40 %).
 */
export function finalize(
  kit: Kit,
  ctx: ModelBuildContext,
  nominal: ModelDefinition['nominal'],
  rest: Omit<ModelInstance, 'root' | 'stats'>,
): ModelInstance {
  const stats = mergeStatic(kit.group);
  const s = Math.min(
    ctx.footprint.width / nominal.width,
    ctx.footprint.depth / nominal.depth,
    ctx.footprint.height / nominal.height,
  );
  const scale = Number.isFinite(s) && s > 0 ? Math.min(1.4, Math.max(0.6, s)) : 1;
  const root = new THREE.Group();
  root.name = `model:${ctx.modelKey}`;
  kit.group.scale.setScalar(scale);
  root.add(kit.group);
  return { ...rest, root, stats, labelHeight: rest.labelHeight * scale };
}

/** Oscillator helper for animations: smooth periodic value in [-1, 1]. */
export const osc = (t: number, period: number, phase = 0) => Math.sin(((t / period) * 2 + phase) * Math.PI);
