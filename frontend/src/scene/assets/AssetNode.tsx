/**
 * One asset in the world: procedural model (or GLB override), status ring, stack light,
 * hover/click handling and a compact HTML label.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { Label3D } from '../labels/LabelLayer';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Asset } from '@/types/contracts';
import type { CameraMode } from '@/types/spatial';
import { getMaterials } from '../materials/library';
import { disposeObject } from '../models/merge';
import { getModelDefinition, glbUrlFor } from '../models/registry';
import { rotationToEuler } from '../utils/coords';
import { prefersReducedMotion } from '../utils/motion';
import { STATUS_COLOR, STATUS_TEXT } from './status';

export { STATUS_COLOR, STATUS_TEXT };

const glbProbe = new Map<string, Promise<THREE.Group | null>>();
/** HEAD /assets/models/<key>.glb; only a real binary (not the SPA html fallback) counts. */
function probeGlb(modelKey: string): Promise<THREE.Group | null> {
  let p = glbProbe.get(modelKey);
  if (!p) {
    const url = glbUrlFor(modelKey);
    p = fetch(url, { method: 'HEAD' })
      .then((r) => (r.ok && !(r.headers.get('content-type') ?? '').includes('text/html') ? new GLTFLoader().loadAsync(url).then((g) => g.scene) : null))
      .catch(() => null);
    glbProbe.set(modelKey, p);
  }
  return p;
}

function ringGeometry(w: number, d: number, margin: number, thick: number): THREE.ShapeGeometry {
  const rr = (W: number, D: number, r: number) => {
    const s = new THREE.Shape();
    s.moveTo(-W / 2 + r, -D / 2);
    s.lineTo(W / 2 - r, -D / 2);
    s.quadraticCurveTo(W / 2, -D / 2, W / 2, -D / 2 + r);
    s.lineTo(W / 2, D / 2 - r);
    s.quadraticCurveTo(W / 2, D / 2, W / 2 - r, D / 2);
    s.lineTo(-W / 2 + r, D / 2);
    s.quadraticCurveTo(-W / 2, D / 2, -W / 2, D / 2 - r);
    s.lineTo(-W / 2, -D / 2 + r);
    s.quadraticCurveTo(-W / 2, -D / 2, -W / 2 + r, -D / 2);
    return s;
  };
  const outer = rr(w + 2 * margin, d + 2 * margin, 0.4);
  const inner = rr(w + 2 * margin - 2 * thick, d + 2 * margin - 2 * thick, 0.35);
  outer.holes.push(inner);
  const g = new THREE.ShapeGeometry(outer, 6);
  g.rotateX(-Math.PI / 2);
  return g;
}

export interface AssetNodeProps {
  asset: Asset;
  selected: boolean;
  highlighted: boolean;
  hovered: boolean;
  cameraMode: CameraMode;
  pulse: number;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
  onNavigate?: (t: { assetId: string }) => void;
  registerObject: (id: string, o: THREE.Object3D | null) => void;
  /** multi-floor: floor not drawn: no labels, no events, no animation */
  hidden?: boolean;
  /** multi-floor: non-selected floor: chip labels only */
  lowDetail?: boolean;
  /** exploded view vertical shift (m) */
  yOffset?: number;
}

export function AssetNode({ asset, selected, highlighted, hovered, cameraMode, pulse, onHover, onSelect, onNavigate, registerObject, hidden = false, lowDetail = false, yOffset = 0 }: AssetNodeProps) {
  const inst = useMemo(() => {
    const def = getModelDefinition(asset.modelKey);
    return def.build({ assetId: asset.assetId, name: asset.name, modelKey: asset.modelKey, footprint: asset.footprint }, getMaterials());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.modelKey, asset.footprint.width, asset.footprint.depth, asset.footprint.height]);
  useEffect(() => () => disposeObject(inst.root), [inst]);

  const [glb, setGlb] = useState<THREE.Group | null>(null);
  useEffect(() => {
    let live = true;
    probeGlb(asset.modelKey).then((g) => live && setGlb(g ? g.clone(true) : null));
    return () => {
      live = false;
    };
  }, [asset.modelKey]);

  useEffect(() => inst.indicator?.setStatus(asset.status), [inst, asset.status]);
  const running = asset.status === 'OPERATIONAL' || asset.status === 'WARNING';

  const ring = useMemo(() => ringGeometry(asset.footprint.width, asset.footprint.depth, 0.45, 0.12), [asset.footprint.width, asset.footprint.depth]);
  const selRing = useMemo(() => ringGeometry(asset.footprint.width, asset.footprint.depth, 0.75, 0.07), [asset.footprint.width, asset.footprint.depth]);
  const ringMat = useMemo(() => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), []);
  const selMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7fe6f5).multiplyScalar(1.6), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), []);
  useEffect(() => () => {
    ring.dispose();
    selRing.dispose();
    ringMat.dispose();
    selMat.dispose();
  }, [ring, selRing, ringMat, selMat]);

  const group = useRef<THREE.Group>(null);
  useEffect(() => {
    registerObject(asset.assetId, group.current);
    return () => registerObject(asset.assetId, null);
  }, [asset.assetId, registerObject]);

  // label level of detail: 0 = hidden, 1 = compact chip, 2 = full card (distance based, with hysteresis)
  const [lod, setLod] = useState<0 | 1 | 2>(0);
  const lodRef = useRef(0);
  const frameN = useRef(0);
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const wasNonOp = asset.status !== 'OPERATIONAL';
  const nonOpRef = useRef(wasNonOp);
  nonOpRef.current = wasNonOp;
  const modeRef = useRef(cameraMode);
  modeRef.current = cameraMode;
  const focusRef = useRef(false);
  focusRef.current = selected || hovered || highlighted;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const lowRef = useRef(lowDetail);
  lowRef.current = lowDetail;
  useEffect(() => {
    if (hidden) {
      lodRef.current = 0;
      setLod(0);
    }
  }, [hidden]);

  useFrame((state, dt) => {
    if (hiddenRef.current) return;
    if (++frameN.current % 6 === 0) {
      const d = state.camera.position.distanceTo(tmp.set(asset.position.x, 0, asset.position.z));
      const prev = lodRef.current;
      let next: 0 | 1 | 2;
      if (focusRef.current) next = 2;
      else if (modeRef.current === 'overview') next = nonOpRef.current ? 1 : 0;
      else {
        const full = prev === 2 ? 15 : 12;
        const chip = prev >= 1 ? 42 : 36;
        next = d < full ? 2 : d < chip || nonOpRef.current ? 1 : 0;
      }
      if (lowRef.current && !focusRef.current && next > 1) next = 1;
      if (next !== prev) {
        lodRef.current = next;
        setLod(next);
      }
    }
    const t = state.clock.elapsedTime;
    const reduced = prefersReducedMotion(); // no machine animation, no pulsing rings
    inst.indicator?.update(t);
    inst.update?.(Math.min(dt, 0.1), t, running && !reduced);
    const c = STATUS_COLOR[asset.status];
    ringMat.color.set(c);
    let op = asset.status === 'OPERATIONAL' ? 0.18 : 0.55;
    if (asset.status === 'FAULT') op = reduced ? 0.6 : 0.35 + 0.3 * (0.5 + 0.5 * Math.sin(t * 3));
    if (hovered || highlighted) op = Math.max(op, 0.7);
    ringMat.opacity = op;
    const p = Math.max(0, pulse - t);
    selMat.opacity = selected ? 0.9 : p > 0 ? 0.8 : 0;
  });

  const onOver = (e: ThreeEvent<PointerEvent>) => {
    if (hidden) return;
    e.stopPropagation();
    onHover(asset.assetId);
    document.body.style.cursor = 'pointer';
  };
  const onOut = () => {
    onHover(null);
    document.body.style.cursor = '';
  };
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (hidden) return;
    e.stopPropagation();
    onSelect(asset.assetId);
  };

  const wo = asset.activeWorkOrder;
  const woPending = wo && (wo.status === 'PENDING_SUPERVISOR_APPROVAL' || wo.status === 'AWAITING_WORKER_CONFIRMATION');
  const labelY = inst.labelHeight + 0.6;

  return (
    <group visible={!hidden} position={[asset.position.x, asset.position.y + yOffset, asset.position.z]} rotation={rotationToEuler(asset.rotation)}>
      <group ref={group} onPointerOver={onOver} onPointerOut={onOut} onClick={onClick}>
        {glb ? <primitive object={glb} /> : <primitive object={inst.root} />}
      </group>
      <mesh geometry={ring} material={ringMat} position={[0, 0.012, 0]} renderOrder={2} />
      <mesh geometry={selRing} material={selMat} position={[0, 0.014, 0]} renderOrder={3} />
      {lod > 0 && !hidden && (
      <Label3D id={`asset:${asset.assetId}`} position={[0, labelY, 0]} maxDistance={lowDetail ? 60 : 80} priority={(nonOpRef.current ? 5 : 1) + (lod === 2 ? 3 : 0)} pinned={selected || hovered || highlighted}>
        {lod === 1 ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: asset.status === 'OPERATIONAL' ? 0 : '1px 6px 1px 4px', borderRadius: 10, background: asset.status === 'OPERATIONAL' ? 'transparent' : 'rgba(16,20,27,0.78)', color: '#e4e8ee', font: '600 10px Inter, Segoe UI, sans-serif', whiteSpace: 'nowrap' }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: STATUS_COLOR[asset.status], boxShadow: '0 0 0 1.5px rgba(16,20,27,0.85)' }} />
            {asset.status !== 'OPERATIONAL' && (
              <>
                {asset.assetId}
                <span style={{ color: STATUS_COLOR[asset.status] }}>· {STATUS_TEXT[asset.status]}</span>
              </>
            )}
          </div>
        ) : (
          <div
            style={{
              minWidth: selected ? 190 : 0,
              padding: '6px 9px',
              borderRadius: 6,
              background: 'rgba(16,20,27,0.88)',
              border: `1px solid ${selected ? '#4fd1e3' : 'rgba(152,163,179,0.25)'}`,
              color: '#e4e8ee',
              font: '12px Inter, Segoe UI, sans-serif',
              whiteSpace: 'nowrap',
              transform: 'translateY(-50%)',
              opacity: hovered || selected || highlighted ? 1 : 0.88,
            }}
          >
            <div style={{ fontWeight: 600, fontSize: 13 }}>{asset.name}</div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 2 }}>
              <span style={{ font: '11px JetBrains Mono, Consolas, monospace', color: '#98a3b3' }}>{asset.assetId}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '0 6px', borderRadius: 8, background: 'rgba(255,255,255,0.06)', color: STATUS_COLOR[asset.status], fontSize: 11, fontWeight: 600 }}>
                <span style={{ width: 6, height: 6, borderRadius: 3, background: STATUS_COLOR[asset.status] }} />
                {STATUS_TEXT[asset.status]}
              </span>
            </div>
            {wo && (
              <div style={{ marginTop: 4, fontSize: 11, fontWeight: 600, color: woPending ? '#e3b341' : '#4fd1e3' }}>
                {wo.workOrderNumber ?? wo.requestNumber} · {wo.status === 'AWAITING_WORKER_CONFIRMATION' ? 'Awaiting confirmation' : wo.status === 'PENDING_SUPERVISOR_APPROVAL' ? 'Pending approval' : wo.status === 'IN_PROGRESS' ? 'In progress' : wo.status.replace(/_/g, ' ').toLowerCase()}
              </div>
            )}
            {selected && (
              <>
                <div style={{ marginTop: 4, fontSize: 11, color: '#98a3b3' }}>
                  {asset.zoneName} · {asset.makeModel}
                </div>
                {onNavigate && (
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => onNavigate({ assetId: asset.assetId })}
                    style={{ pointerEvents: 'auto', marginTop: 6, padding: '3px 10px', borderRadius: 4, border: '1px solid #22b8cf', background: 'rgba(34,184,207,0.15)', color: '#4fd1e3', font: '600 11px Inter, Segoe UI, sans-serif', cursor: 'pointer' }}
                  >
                    Navigate here
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </Label3D>
      )}
    </group>
  );
}
