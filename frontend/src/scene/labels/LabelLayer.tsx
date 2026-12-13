/**
 * DOM label layer for the 3-D scene.
 *
 * Replaces drei's <Html>. <Html> mounts a nested React DOM root per label and unmounts it synchronously
 * from a layout-effect cleanup while the scene is being committed, which React reports as
 * "Attempted to synchronously unmount a root while React was already rendering". Here the label content is
 * ordinary React DOM rendered by the page's own root (no nested roots); the scene only registers an anchor
 * object and a projector moves the DOM nodes each frame. This also lets us cull labels (off-screen, distance,
 * budget, hidden behind a floor slab) instead of keeping every label in the DOM.
 */
import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { RenderQuality } from '@/types/spatial';
import { LABEL_BUDGET, labelOccludedBySlab, selectVisibleLabels, placeLabel, type ScreenBox, type LabelCandidate, type SlabOccluder } from '../utils/labels';

export interface LabelEntry {
  id: string;
  anchor: THREE.Object3D;
  content: ReactNode;
  maxDistance: number;
  priority: number;
  pinned: boolean;
}

export class LabelStore {
  entries = new Map<string, LabelEntry>();
  els = new Map<string, HTMLElement>();
  slabs: SlabOccluder[] = [];
  /** number of labels currently shown (for tests and the benchmark) */
  shown = 0;
  private version = 0;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = () => this.version;
  private bump() {
    this.version++;
    this.listeners.forEach((l) => l());
  }
  upsert(e: LabelEntry) {
    this.entries.set(e.id, e);
    this.bump();
  }
  remove(id: string) {
    if (this.entries.delete(id)) {
      this.els.delete(id);
      this.bump();
    }
  }
}

const Ctx = createContext<LabelStore | null>(null);

/** Page-level host: renders the label DOM above the canvas. Wrap the <Canvas> in <LabelProvider>. */
export function LabelProvider({ store, children }: { store: LabelStore; children: ReactNode }) {
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function LabelLayerDom({ store }: { store: LabelStore }) {
  useSyncExternalStore(store.subscribe, store.getVersion);
  return (
    <div aria-hidden="true" data-testid="label-layer" style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
      {[...store.entries.values()].map((e) => (
        <div
          key={e.id}
          data-scene-label={e.id}
          ref={(el) => {
            if (el) store.els.set(e.id, el);
            else store.els.delete(e.id);
          }}
          style={{ position: 'absolute', left: 0, top: 0, width: 'max-content', visibility: 'hidden' }}
        >
          {e.content}
        </div>
      ))}
    </div>
  );
}

/** Registers a label anchored at `position` (parent-local). Render inside the scene graph. */
export function Label3D({
  id,
  position,
  children,
  maxDistance = 45,
  priority = 1,
  pinned = false,
}: {
  id: string;
  position: [number, number, number];
  children: ReactNode;
  maxDistance?: number;
  priority?: number;
  pinned?: boolean;
}) {
  const store = useContext(Ctx);
  const ref = useRef<THREE.Object3D>(null);
  useEffect(() => {
    if (store && ref.current) store.upsert({ id, anchor: ref.current, content: children, maxDistance, priority, pinned });
  });
  useEffect(
    () => () => {
      store?.remove(id);
    },
    [store, id],
  );
  return <object3D ref={ref} position={position} />;
}

/** Projects the registered anchors each frame and applies the culling rules. Render inside the <Canvas>. */
export function LabelProjector({ quality }: { quality: RenderQuality }) {
  const store = useContext(Ctx);
  const { camera, size, gl } = useThree();
  const tmp = useRef({ w: new THREE.Vector3(), p: new THREE.Vector3(), last: new WeakMap<HTMLElement, string>(), n: 0 });
  useFrame(() => {
    if (!store) return;
    const t = tmp.current;
    if (++t.n % 2 !== 0) return; // 30 Hz is plenty for labels
    const cands: LabelCandidate[] = [];
    for (const e of store.entries.values()) {
      e.anchor.getWorldPosition(t.w);
      t.p.copy(t.w).project(camera);
      cands.push({
        id: e.id,
        ndcX: t.p.x,
        ndcY: t.p.y,
        ndcZ: t.p.z,
        distance: camera.position.distanceTo(t.w),
        maxDistance: e.maxDistance,
        priority: e.priority,
        pinned: e.pinned,
        occluded: !e.pinned && labelOccludedBySlab(camera.position, t.w, store.slabs),
      });
    }
    // Read all geometry before writing transforms. Hidden tags retain their natural dimensions.
    const origin = gl.domElement.getBoundingClientRect();
    const occupied: ScreenBox[] = [];
    for (const panel of document.querySelectorAll('[data-map-overlay]')) {
      const r = panel.getBoundingClientRect();
      if (r.width && r.height) occupied.push({ left: r.left - origin.left, right: r.right - origin.left,
        top: r.top - origin.top, bottom: r.bottom - origin.top });
    }
    const positions = new Map<string, ScreenBox>();
    selectVisibleLabels(cands, LABEL_BUDGET[quality], (c) => {
      const el = store.els.get(c.id);
      if (!el) return false;
      const x = (c.ndcX + 1) * size.width / 2;
      const y = (1 - c.ndcY) * size.height / 2;
      const box = placeLabel(x, y, el.offsetWidth, el.offsetHeight, size, occupied, !!c.pinned);
      if (!box) return false;
      positions.set(c.id, box);
      occupied.push(box);
      return true;
    });
    store.shown = positions.size;
    for (const [id, el] of store.els) {
      const box = positions.get(id);
      const key = box ? `${box.left},${box.top}` : 'off';
      if (t.last.get(el) === key) continue;
      el.style.visibility = box ? 'visible' : 'hidden';
      if (box) el.style.transform = `translate3d(${box.left}px,${box.top}px,0)`;
      t.last.set(el, key);
    }
  });
  return null;
}
