import { useEffect, useRef } from 'react';
import { GRID_M, NUDGE_BIG_M, ROTATE_STEP_DEG } from './model';
import type { StudioCtx, Tool } from './studio';

const TOOL_KEYS: Record<string, Tool> = { v: 'select', r: 'room', w: 'wall', d: 'door', m: 'machine', t: 'stairs', l: 'lift', n: 'node', g: 'edge' };

/** Spec §4: V R W D M tools, Del archive, Ctrl+Z/Y, Ctrl+D, arrows nudge (Shift = 1 m). Extras: Ctrl+S save, Q/E rotate 15°. */
export function handleShortcut(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey'>, c: StudioCtx, onSave?: () => void): boolean {
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (mod && k === 's') { onSave?.(); return true; }
  if (c.readOnly) return false;
  if (mod && k === 'z') { c.dispatch({ type: e.shiftKey ? 'redo' : 'undo' }); return true; }
  if (mod && k === 'y') { c.dispatch({ type: 'redo' }); return true; }
  if (mod && k === 'd') { c.dispatch({ type: 'duplicate', refs: c.state.selection }); return true; }
  if (mod) return false;
  if (TOOL_KEYS[k]) { c.setTool(TOOL_KEYS[k]); return true; }
  if (k === 'Escape') { c.setTool('select'); c.dispatch({ type: 'select', refs: [] }); return true; }
  if (k === 'Delete' || k === 'Backspace') { if (c.state.selection.length) c.archiveSelection(); return true; }
  if (k === 'q') { c.rotateSelection(-ROTATE_STEP_DEG); return true; }
  if (k === 'e') { c.rotateSelection(ROTATE_STEP_DEG); return true; }
  const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[k] && c.state.selection.length) {
    const step = e.shiftKey ? NUDGE_BIG_M : GRID_M;
    const [ax, az] = arrows[k];
    const dx = ax * step;
    const dz = az * step;
    const sel = c.state.selection;
    const ids = new Set(sel.map((s) => s.id));
    const offender = sel.find((s) => s.type === 'space' && c.doc.assetPlacements.some((a) => a.spaceId === s.id && a.lifecycleStatus !== 'RETIRED' && !ids.has(a.assetId)));
    if (offender) {
      const sp = (c.doc.spaces ?? []).find((s) => s.id === offender.id);
      if (sp && sp.geometry.kind === 'RECT') c.setSpaceRect(sp.id, { x0: sp.geometry.x0 + dx, z0: sp.geometry.z0 + dz, x1: sp.geometry.x1 + dx, z1: sp.geometry.z1 + dz }, 'move');
    } else c.dispatch({ type: 'nudge', refs: sel, dx, dz });
    return true;
  }
  return false;
}

export function useShortcuts(ctx: StudioCtx | null, onSave: () => void) {
  const ref = useRef({ ctx, onSave });
  ref.current = { ctx, onSave };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const c = ref.current.ctx;
      if (!c) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || t.closest('[role="dialog"]'))) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (handleShortcut(e, c, ref.current.onSave)) e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}
