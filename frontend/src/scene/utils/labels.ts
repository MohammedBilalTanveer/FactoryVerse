/** Label level-of-detail and culling (pure, unit-tested). Used by the DOM label layer. */
import type { Rect } from '@/types/contracts';

export interface LabelCandidate {
  id: string;
  /** normalised device coordinates of the anchor; z > 1 = behind the camera / far plane */
  ndcX: number;
  ndcY: number;
  ndcZ: number;
  distance: number;
  maxDistance: number;
  /** higher wins when the budget is exceeded */
  priority: number;
  /** never culled by distance, budget or occlusion (selected / hovered / fault) */
  pinned?: boolean;
  /** true when a floor slab lies between the camera and the anchor */
  occluded?: boolean;
}

/** Ids of the labels to show: on screen, in range, not occluded, at most `budget` unpinned ones. */
export function selectVisibleLabels(items: LabelCandidate[], budget: number): Set<string> {
  const out = new Set<string>();
  const rest: LabelCandidate[] = [];
  for (const l of items) {
    const onScreen = l.ndcZ <= 1 && Math.abs(l.ndcX) <= 1.1 && Math.abs(l.ndcY) <= 1.1;
    if (!onScreen) continue;
    if (l.pinned) out.add(l.id);
    else if (l.distance <= l.maxDistance && !l.occluded) rest.push(l);
  }
  rest.sort((a, b) => b.priority - a.priority || a.distance - b.distance);
  for (const l of rest.slice(0, Math.max(0, budget))) out.add(l.id);
  return out;
}

export const LABEL_BUDGET: Record<'high' | 'medium' | 'low', number> = { high: 40, medium: 24, low: 12 };

export interface SlabOccluder {
  /** world Y of the slab top */
  y: number;
  rect: Rect;
}

/**
 * A label under a floor slab is hidden while the camera is above that slab and looks down through it
 * (approximated by the label's plan position being inside the slab footprint).
 */
export function labelOccludedBySlab(cam: { x: number; y: number; z: number }, label: { x: number; y: number; z: number }, slabs: SlabOccluder[]): boolean {
  for (const s of slabs) {
    if (cam.y > s.y && label.y < s.y - 0.1 && label.x >= s.rect[0] && label.x <= s.rect[2] && label.z >= s.rect[1] && label.z <= s.rect[3]) return true;
  }
  return false;
}
