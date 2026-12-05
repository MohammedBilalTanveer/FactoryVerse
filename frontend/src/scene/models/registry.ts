/**
 * Model registry keyed by Asset.modelKey. Each entry builds a procedural PBR model;
 * a GLB at /assets/models/<modelKey>.glb (HEAD 200) overrides it at runtime (see ModelLoader).
 */
import { beltConveyor } from './beltConveyor';
import { bridgeCmm } from './bridgeCmm';
import { cncTurningCentre } from './cncTurningCentre';
import { cncVerticalMachiningCentre } from './cncVerticalMachiningCentre';
import { electricReachTruck } from './electricReachTruck';
import { genericEnclosure } from './genericEnclosure';
import { hydraulicPress } from './hydraulicPress';
import { palletisingRobotCell } from './palletisingRobotCell';
import { roboticWeldingCell } from './roboticWeldingCell';
import { rotaryScrewCompressor } from './rotaryScrewCompressor';
import type { ModelDefinition } from './types';

export const MODEL_REGISTRY: Readonly<Record<string, ModelDefinition>> = Object.freeze({
  [cncVerticalMachiningCentre.modelKey]: cncVerticalMachiningCentre,
  [cncTurningCentre.modelKey]: cncTurningCentre,
  [hydraulicPress.modelKey]: hydraulicPress,
  [beltConveyor.modelKey]: beltConveyor,
  [roboticWeldingCell.modelKey]: roboticWeldingCell,
  [rotaryScrewCompressor.modelKey]: rotaryScrewCompressor,
  [palletisingRobotCell.modelKey]: palletisingRobotCell,
  [bridgeCmm.modelKey]: bridgeCmm,
  [electricReachTruck.modelKey]: electricReachTruck,
});

export const GENERIC_MODEL = genericEnclosure;

export function hasModel(modelKey: string): boolean {
  return Object.prototype.hasOwnProperty.call(MODEL_REGISTRY, modelKey);
}

/** Procedural definition for a modelKey, or the labelled generic enclosure. */
export function getModelDefinition(modelKey: string): ModelDefinition {
  return hasModel(modelKey) ? MODEL_REGISTRY[modelKey] : GENERIC_MODEL;
}

export function glbUrlFor(modelKey: string): string {
  return `/assets/models/${encodeURIComponent(modelKey)}.glb`;
}
