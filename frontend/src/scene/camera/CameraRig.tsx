/**
 * Camera modes: overview (cinematic preset + intro), explore (orbit + WASD/QE), guided (fly the
 * nav route at ~3.4 m, then settle on the target view), inspect (orbit the selected asset).
 * Every transition is eased; pose reports are throttled to 4 Hz.
 */
import React, { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
type OrbitControlsImpl = React.ComponentRef<typeof OrbitControls>;
import type { Asset, FactoryLayout } from '@/types/contracts';
import type { CameraMode, CameraPose, FloorView, NavigationRequest } from '@/types/spatial';
import { prefersReducedMotion } from '../utils/motion';
import { clampToRect, easeInOutCubic, siteBounds, zoneIdAtPoint } from '../utils/coords';
import { buildRoutePath, samplePath, type RoutePath } from '../utils/route';
import { VERTICAL_MOVE_S, exploreFloorPose, floorBand, floorCameraPreset, floorMap, isMultiFloor, spaceCameraPreset, splitRoute, type RouteLeg } from '../utils/floors';

type Anim =
  | { kind: 'tween'; fromP: THREE.Vector3; fromT: THREE.Vector3; toP: THREE.Vector3; toT: THREE.Vector3; ctrl?: THREE.Vector3; t: number; dur: number; done?: () => void }
  | { kind: 'path'; path: RoutePath; t: number; dur: number; done: () => void };

export interface CameraRigProps {
  layout: FactoryLayout;
  assets: Asset[];
  mode: CameraMode;
  selectedAssetId: string | null;
  navigation: NavigationRequest | null;
  onModeChange?: (m: CameraMode) => void;
  onArrive?: (requestId: string, assetId: string | null) => void;
  onPose?: (p: CameraPose) => void;
  /** multi-floor (all optional; omitted = single-floor behaviour) */
  floorView?: FloorView;
  /** exploded-view vertical offset of a floor (m) */
  floorOffset?: (floorId: string | null | undefined) => number;
  /** focus-room request: change `nonce` to re-trigger */
  focusSpace?: { spaceId: string; nonce: number } | null;
  /** guided camera entered a route leg (floor to show); null = route finished */
  onLeg?: (leg: { index: number; floorId: string | null } | null) => void;
}

const EYE = 3.4;

export function CameraRig({ layout, assets, mode, selectedAssetId, navigation, onModeChange, onArrive, onPose, floorView, floorOffset, focusSpace, onLeg }: CameraRigProps) {
  const controls = useRef<OrbitControlsImpl>(null);
  const { camera, gl } = useThree();
  /** first-person look input accumulated between frames (radians) and walk distance (m) */
  const look = useRef({ yaw: 0, pitch: 0, walk: 0 });
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const anim = useRef<Anim | null>(null);
  const keys = useRef(new Set<string>());
  const lastPose = useRef(0);
  const guidedReq = useRef<string | null>(null);
  const first = useRef(true);
  const bounds = siteBounds(layout, 12);
  const eave = Math.max(...layout.buildings.map((b) => b.eaveHeight));
  const cbs = useRef({ onModeChange, onArrive, onPose, onLeg });
  cbs.current = { onModeChange, onArrive, onPose, onLeg };
  const multi = isMultiFloor(layout);
  const offsetOf = (id: string | null | undefined) => (floorOffset ? floorOffset(id) : 0);
  /** world y of a floor top (elevation + exploded offset) */
  const topOf = (id: string | null | undefined) => (id ? (floorMap(layout).get(id)?.elevationM ?? 0) + offsetOf(id) : 0);
  const maxTop = multi ? Math.max(...(layout.floors ?? []).map((f) => f.elevationM + offsetOf(f.id))) : 0;
  /** vertical band the free camera stays in while a single floor is selected (null = unrestricted) */
  const band = multi && floorView && floorView.floorId !== 'ALL' ? floorBand(layout, floorView.floorId, floorView.mode) : null;
  const reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const tweenTo = (toP: THREE.Vector3, toT: THREE.Vector3, dur = 2.2, done?: () => void, ctrl?: THREE.Vector3) => {
    const c = controls.current;
    // every camera flight (inspect, guided legs, presets) becomes a jump when the user asks for reduced motion
    const length = prefersReducedMotion() ? 0.01 : dur;
    anim.current = { kind: 'tween', fromP: camera.position.clone(), fromT: c ? c.target.clone() : new THREE.Vector3(), toP, toT, ctrl, t: 0, dur: length, done };
  };

  const assetCenter = (a: Asset) => new THREE.Vector3(a.position.x, Math.min(a.footprint.height * 0.45, 1.6), a.position.z);

  /** Multi-floor guided flight, leg by leg; vertical legs switch the floor and move the camera up/down. */
  const guidedLegs = (route: NavigationRequest['route'], requestId: string, legs: RouteLeg[]) => {
    const eyeY = (floorId: string | null | undefined) => topOf(floorId) + EYE;
    const finish = () => {
      const v = route.target.viewPosition;
      const l = route.target.lookAt;
      const last = legs[legs.length - 1];
      const off = offsetOf(route.target.floorId ?? last.floorId ?? last.toFloorId);
      tweenTo(new THREE.Vector3(v.x, v.y + off, v.z), new THREE.Vector3(l.x, l.y + off, l.z), 2.0, () => {
        cbs.current.onLeg?.(null);
        cbs.current.onArrive?.(requestId, route.target.assetId);
        cbs.current.onModeChange?.('inspect');
      });
    };
    const run = (i: number): void => {
      if (i >= legs.length) return finish();
      const leg = legs[i];
      if (leg.vertical) {
        const b = leg.points[leg.points.length - 1];
        cbs.current.onLeg?.({ index: i, floorId: leg.toFloorId ?? null });
        const toP = new THREE.Vector3(b.x, eyeY(leg.toFloorId), b.z);
        const nxt = legs[i + 1]?.points[Math.min(1, legs[i + 1].points.length - 1)] ?? b;
        const look = new THREE.Vector3(nxt.x, toP.y - 1.7, nxt.z);
        if (reduced) {
          camera.position.copy(toP);
          controls.current?.target.copy(look);
          return run(i + 1);
        }
        tweenTo(toP, look, VERTICAL_MOVE_S, () => run(i + 1));
        return;
      }
      cbs.current.onLeg?.({ index: i, floorId: leg.floorId });
      const path = buildRoutePath(leg.points, eyeY(leg.floorId), 2.0);
      if (path.length < 0.5) return run(i + 1);
      anim.current = { kind: 'path', path, t: 0, dur: prefersReducedMotion() ? 0.01 : 1.2 + path.length / 6.5, done: () => run(i + 1) };
    };
    const first = legs[0];
    const p0 = first.points[0];
    const startFloor = first.vertical ? first.fromFloorId : first.floorId;
    const startP = new THREE.Vector3(p0.x, eyeY(startFloor), p0.z);
    const ahead = first.points[Math.min(2, first.points.length - 1)];
    const inside = camera.position.y < eave;
    const ctrl = new THREE.Vector3(p0.x, inside ? Math.min(eave - 1.5, Math.max(camera.position.y, 4)) : Math.max(camera.position.y * 0.6, 16), p0.z);
    cbs.current.onLeg?.({ index: 0, floorId: startFloor ?? null });
    tweenTo(startP, new THREE.Vector3(ahead.x, startP.y - 1.7, ahead.z), 2.6, () => run(0), ctrl);
  };

  // mode changes
  useEffect(() => {
    const c = controls.current;
    const preset = layout.cameraPresets.overview;
    if (mode === 'overview') {
      const toP = new THREE.Vector3(...preset.position);
      const toT = new THREE.Vector3(...preset.target);
      if (first.current) {
        camera.position.set(toP.x - 60, toP.y + 70, toP.z + 80);
        c?.target.copy(toT);
        tweenTo(toP, toT, 3.5);
      } else tweenTo(toP, toT, 2.4);
    } else if (mode === 'explore') {
      const t = c ? c.target.clone() : new THREE.Vector3();
      const walk = multi && floorView && floorView.floorId !== 'ALL' ? exploreFloorPose(layout, floorView.floorId, floorView.mode) : null;
      if (walk) {
        // walk the SELECTED floor (eye height above its own slab), never fall back to the ground
        tweenTo(new THREE.Vector3(...walk.position), new THREE.Vector3(...walk.target), reduced ? 0.01 : 2.0);
      } else if (camera.position.y > eave) {
        const [x, z] = clampToRect(t.x, t.z, bounds);
        const toT = new THREE.Vector3(x, 1.2, z);
        tweenTo(new THREE.Vector3(x - 6, 6.5, z + 12), toT, 2.4);
      }
    } else if (mode === 'inspect') {
      const a = assets.find((x) => x.assetId === selectedAssetId);
      if (a && !(anim.current?.kind === 'path')) {
        tweenTo(new THREE.Vector3(a.viewPosition.x, a.viewPosition.y, a.viewPosition.z), assetCenter(a), 2.0);
      }
    }
    first.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, selectedAssetId]);

  // floor-aware preset: selecting a floor frames it; 'ALL' returns to the overview preset
  const floorKey = floorView ? `${floorView.floorId}|${floorView.mode}` : '';
  const prevFloorKey = useRef(floorKey);
  useEffect(() => {
    if (prevFloorKey.current === floorKey) return;
    prevFloorKey.current = floorKey;
    if (!floorView || !multi || mode === 'guided' || mode === 'inspect' || anim.current?.kind === 'path') return;
    if (mode === 'explore') {
      if (floorView.floorId === 'ALL') {
        // 'ALL' frames the whole plant: switch the mode with the camera (the mode effect flies to the overview)
        cbs.current.onModeChange?.('overview');
        return;
      }
      const walk = exploreFloorPose(layout, floorView.floorId, floorView.mode);
      if (walk) tweenTo(new THREE.Vector3(...walk.position), new THREE.Vector3(...walk.target), reduced ? 0.01 : 1.6);
      return;
    }
    const pose = floorView.floorId === 'ALL' ? null : floorCameraPreset(layout, floorView.floorId, floorView.mode);
    const p = pose ?? layout.cameraPresets.overview;
    tweenTo(new THREE.Vector3(...p.position), new THREE.Vector3(...p.target), reduced ? 0.01 : 1.6);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [floorKey]);

  // focus room
  useEffect(() => {
    if (!focusSpace || !multi) return;
    const pose = spaceCameraPreset(layout, focusSpace.spaceId, floorView?.mode);
    if (!pose) return;
    tweenTo(new THREE.Vector3(...pose.position), new THREE.Vector3(...pose.target), reduced ? 0.01 : 1.6);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSpace?.nonce]);

  // navigation requests
  useEffect(() => {
    if (!navigation || navigation.requestId === guidedReq.current) return;
    guidedReq.current = navigation.requestId;
    const { route, requestId } = navigation;
    if (mode !== 'guided') cbs.current.onModeChange?.('guided');
    const legs = multi ? splitRoute(route, layout) : [];
    if (multi && legs.length > 0 && (legs.length > 1 || legs[0].floorId)) {
      guidedLegs(route, requestId, legs);
      return;
    }
    const path = buildRoutePath(route.points, EYE, 2.0);
    const start = path.points[0] ?? { x: camera.position.x, y: EYE, z: camera.position.z };
    const ahead = samplePath(path, 6).position;
    const startP = new THREE.Vector3(start.x, EYE, start.z);
    const inside = camera.position.y < eave;
    const ctrlY = inside ? Math.min(eave - 1.5, Math.max(camera.position.y, 4)) : Math.max(camera.position.y * 0.6, 16);
    const ctrl = new THREE.Vector3(start.x, ctrlY, start.z);
    const finish = () => {
      const v = route.target.viewPosition;
      const l = route.target.lookAt;
      tweenTo(new THREE.Vector3(v.x, v.y, v.z), new THREE.Vector3(l.x, l.y, l.z), 2.0, () => {
        cbs.current.onArrive?.(requestId, route.target.assetId);
        cbs.current.onModeChange?.('inspect');
      });
    };
    tweenTo(startP, new THREE.Vector3(ahead.x, 1.6, ahead.z), 2.6, () => {
      if (path.length < 0.5) return finish();
      anim.current = { kind: 'path', path, t: 0, dur: prefersReducedMotion() ? 0.01 : 1.5 + path.length / 6.5, done: finish };
    }, ctrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation?.requestId]);

  // first-person look (explore): drag = turn the head (Street View style), wheel sideways = turn, wheel up/down = walk
  useEffect(() => {
    const el = gl.domElement;
    let drag: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      if (modeRef.current !== 'explore' || e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY };
      el.setPointerCapture?.(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!drag || modeRef.current !== 'explore') return;
      look.current.yaw += (e.clientX - drag.x) * 0.004;
      look.current.pitch += (e.clientY - drag.y) * 0.004;
      drag = { x: e.clientX, y: e.clientY };
    };
    const up = (e: PointerEvent) => {
      drag = null;
      el.releasePointerCapture?.(e.pointerId);
    };
    const wheel = (e: WheelEvent) => {
      if (modeRef.current !== 'explore') return;
      e.preventDefault();
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
      if (horizontal) look.current.yaw += (e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX) * 0.003;
      else look.current.walk += -e.deltaY * 0.012;
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
    };
  }, [gl]);

  // keyboard (explore)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (modeRef.current === 'explore' && e.key.startsWith('Arrow')) e.preventDefault();
      keys.current.add(e.key.toLowerCase());
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase());
    const blur = () => keys.current.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  const tmp = new THREE.Vector3();
  // scratch vectors for first-person walking, reused every frame instead of allocated
  const scratch = useRef({ fwd: new THREE.Vector3(), right: new THREE.Vector3(), mv: new THREE.Vector3(), np: new THREE.Vector3() });
  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const c = controls.current;
    if (!c) return;
    const a = anim.current;
    if (a) {
      c.enabled = false;
      a.t += dt;
      const k = Math.min(1, a.t / a.dur);
      if (a.kind === 'tween') {
        const e = easeInOutCubic(k);
        if (a.ctrl) {
          const u = 1 - e;
          camera.position.set(
            u * u * a.fromP.x + 2 * u * e * a.ctrl.x + e * e * a.toP.x,
            u * u * a.fromP.y + 2 * u * e * a.ctrl.y + e * e * a.toP.y,
            u * u * a.fromP.z + 2 * u * e * a.ctrl.z + e * e * a.toP.z,
          );
        } else camera.position.lerpVectors(a.fromP, a.toP, e);
        c.target.lerpVectors(a.fromT, a.toT, e);
      } else {
        const s = easeInOutCubic(k) * a.path.length;
        const p = samplePath(a.path, s).position;
        const ahead = samplePath(a.path, s + 6).position;
        camera.position.set(p.x, p.y, p.z);
        c.target.lerp(tmp.set(ahead.x, 1.7, ahead.z), Math.min(1, dt * 4));
      }
      camera.lookAt(c.target);
      if (k >= 1) {
        anim.current = null;
        a.done?.();
        if (!anim.current) {
          c.enabled = mode !== 'guided';
          c.update();
        }
      }
    } else {
      c.enabled = mode !== 'guided';
      if (mode === 'explore') {
        const k = keys.current;
        const lk = look.current;
        // turn with the arrow keys; drag / sideways wheel add to the same yaw
        const turn = ((k.has('arrowleft') ? 1 : 0) - (k.has('arrowright') ? 1 : 0)) * 1.8 * dt;
        const moving = k.size > 0 || lk.walk !== 0;
        if (turn !== 0 || lk.yaw !== 0 || lk.pitch !== 0 || moving) {
          // current view direction -> yaw / pitch (up stays +Y, so the view can never roll or flip)
          const dir = tmp.copy(c.target).sub(camera.position);
          const len = Math.max(0.5, dir.length());
          let yaw = Math.atan2(dir.x, dir.z);
          let pitch = Math.asin(Math.max(-1, Math.min(1, dir.y / len)));
          yaw += turn - lk.yaw; // dragging right turns the view left (grab the world)
          pitch = Math.max(-1.1, Math.min(1.1, pitch + lk.pitch));
          lk.yaw = 0;
          lk.pitch = 0;
          const { fwd, right, mv, np } = scratch.current;
          fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
          right.set(-fwd.z, 0, fwd.x);
          const speed = (k.has('shift') ? 12 : 5) * dt;
          mv.set(0, 0, 0);
          if (k.has('w') || k.has('arrowup')) mv.add(fwd);
          if (k.has('s') || k.has('arrowdown')) mv.sub(fwd);
          if (k.has('d')) mv.add(right);
          if (k.has('a')) mv.sub(right);
          mv.multiplyScalar(speed);
          mv.addScaledVector(fwd, lk.walk);
          lk.walk = 0;
          if (k.has('e')) mv.y += speed * 0.6;
          if (k.has('q')) mv.y -= speed * 0.6;
          np.copy(camera.position).add(mv);
          const [cx, cz] = clampToRect(np.x, np.z, bounds);
          const lo = band ? band.minY : 0.3;
          const hi = band ? band.maxY : Math.min(Math.max(9, maxTop + 4), 9999);
          np.set(cx, Math.min(hi, Math.max(lo, np.y)), cz);
          const reach = 3;
          camera.position.copy(np);
          c.target.set(np.x + Math.sin(yaw) * Math.cos(pitch) * reach, np.y + Math.sin(pitch) * reach, np.z + Math.cos(yaw) * Math.cos(pitch) * reach);
          c.update();
        }
      }
      if (mode === 'inspect') {
        const as = assets.find((x) => x.assetId === selectedAssetId);
        if (as) c.target.lerp(assetCenter(as), Math.min(1, dt * 3));
      }
    }
    if (band && mode === 'explore' && !a) {
      // a single selected floor: the camera cannot rise through the ceiling or sink under the slab
      const y = Math.min(band.maxY, Math.max(band.minY, camera.position.y));
      if (y !== camera.position.y) camera.position.y = y;
    }
    if (camera.position.y < 0.4) camera.position.y = 0.4;

    const now = state.clock.elapsedTime;
    if (now - lastPose.current > 0.25 && cbs.current.onPose) {
      lastPose.current = now;
      const ref = mode === 'explore' || mode === 'inspect' ? c.target : camera.position;
      const zoneId = camera.position.y > eave + 3 && mode === 'overview' ? null : zoneIdAtPoint(layout.zones, ref.x, ref.z);
      cbs.current.onPose({
        position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
        target: { x: c.target.x, y: c.target.y, z: c.target.z },
        zoneId,
      });
    }
  });

  const limits =
    mode === 'overview'
      ? { minDistance: 15, maxDistance: 240, maxPolarAngle: 1.3 }
      : mode === 'inspect'
        ? { minDistance: 2.5, maxDistance: 18, maxPolarAngle: 1.45 }
        : { minDistance: 1.2, maxDistance: 80, maxPolarAngle: 1.52 };
  const firstPerson = mode === 'explore';
  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      enableRotate={!firstPerson}
      enableZoom={!firstPerson}
      enablePan={!firstPerson}
      {...limits}
    />
  );
}
