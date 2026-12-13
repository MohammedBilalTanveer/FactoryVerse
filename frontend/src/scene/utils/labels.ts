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
export function selectVisibleLabels(items: LabelCandidate[], budget: number, fits: (item: LabelCandidate) => boolean = () => true): Set<string> {
  const out = new Set<string>();
  const ranked = items.filter((l) => Math.abs(l.ndcZ) <= 1 && Math.abs(l.ndcX) <= 1.1 && Math.abs(l.ndcY) <= 1.1
    && (l.pinned || (l.distance <= l.maxDistance && !l.occluded)));
  ranked.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.priority - a.priority || a.distance - b.distance);
  let remaining = budget;
  for (const label of ranked) {
    if ((!label.pinned && remaining <= 0) || !fits(label)) continue;
    out.add(label.id);
    if (!label.pinned) remaining--;
  }
  return out;
}

export type ScreenBox = { left: number; top: number; right: number; bottom: number };

/** Keep ordinary tags at their machine. A focused card can move just clear of a nearby obstruction. */
export function placeLabel(x: number, y: number, width: number, height: number, viewport: { width: number; height: number }, occupied: ScreenBox[], pinned: boolean): ScreenBox | undefined {
  const gap = 5;
  if (!width || !height || width + 2 * gap > viewport.width || height + 2 * gap > viewport.height) return;
  const left = Math.round(Math.min(Math.max(gap, x - width / 2), viewport.width - width - gap));
  const top = Math.round(Math.min(Math.max(gap, y - height / 2), viewport.height - height - gap));
  const box = (l: number, t: number) => ({ left: l, top: t, right: l + width, bottom: t + height });
  const intersects = (a: ScreenBox, b: ScreenBox) => a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap;
  const anchor = box(left, top);
  const blockers = occupied.filter((b) => intersects(anchor, b));
  if (!blockers.length) return anchor;
  if (!pinned) return;
  const alternatives = blockers.flatMap((b) => [
    box(left, Math.floor(b.top - height - gap)), box(left, Math.ceil(b.bottom + gap)),
    box(Math.floor(b.left - width - gap), top), box(Math.ceil(b.right + gap), top),
  ]);
  const distance = (b: ScreenBox) => Math.hypot(b.left - left, b.top - top);
  alternatives.sort((a, b) => distance(a) - distance(b));
  return alternatives.find((b) => b.left >= gap && b.top >= gap && b.right <= viewport.width - gap && b.bottom <= viewport.height - gap
    && distance(b) <= Math.max(width, height) && !occupied.some((o) => intersects(b, o)));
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
