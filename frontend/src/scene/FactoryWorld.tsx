/**
 * FactoryWorld — controlled 3D digital-twin view (implements FactoryWorldProps, types/spatial.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import { Label3D, LabelLayerDom, LabelProjector, LabelProvider, LabelStore } from './labels/LabelLayer';
import { Bloom, EffectComposer, N8AO, Outline, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import type { FactoryWorldProps, RenderQuality } from '@/types/spatial';
import { AssetNode } from './assets/AssetNode';
import { CameraRig } from './camera/CameraRig';
import { RouteOverlay } from './navigation/RouteOverlay';
import { Architecture } from './world/Architecture';
import { Surroundings } from './world/Surroundings';
import { Environment, HORIZON_COLOR, Lights, SkyDome } from './world/Lighting';
import { rectCenter } from './utils/coords';
import { FloorLevels } from './world/FloorLevels';
import { activeFloors, assetFloorId, explodeOffset, floorMap, geometryBounds, isMultiFloor, buildingsWithHiddenGround, legacyShellVisible, visibleFloorIds } from './utils/floors';
import type { FloorView } from '@/types/spatial';

/** Scene-only extras on top of the shared FactoryWorldProps (requested for the shared types in docs/handover/3d.md). */
export interface FactoryWorldExtras {
  /** focus-room request from the app: change `nonce` to re-trigger */
  focusSpace?: { spaceId: string; nonce: number } | null;
  /** the guided camera switched to this floor (leg of a multi-floor route) */
  onActiveFloorChange?: (floorId: string) => void;
}

const ORDER: RenderQuality[] = ['low', 'medium', 'high'];
const minQ = (a: RenderQuality, b: RenderQuality) => (ORDER.indexOf(a) < ORDER.indexOf(b) ? a : b);

function PerfReporter({ quality, onSample }: { quality: RenderQuality; onSample?: FactoryWorldProps['onPerformanceSample'] }) {
  const { gl } = useThree();
  const acc = useRef({ frames: 0, t0: performance.now(), calls: 0, tris: 0 });
  useEffect(() => {
    gl.info.autoReset = false;
    return () => {
      gl.info.autoReset = true;
    };
  }, [gl]);
  useFrame(() => {
    // runs first each frame: read totals of the previous frame (all passes incl. shadows), then reset
    const a = acc.current;
    a.calls = gl.info.render.calls;
    a.tris = gl.info.render.triangles;
    gl.info.reset();
    a.frames++;
    const now = performance.now();
    if (now - a.t0 >= 1000) {
      const fps = (a.frames * 1000) / (now - a.t0);
      onSample?.({ fps: Math.round(fps * 10) / 10, frameMs: Math.round((1000 / fps) * 10) / 10, drawCalls: a.calls, triangles: a.tris, quality });
      a.frames = 0;
      a.t0 = now;
    }
  }, -1000);
  return null;
}

/**
 * Compiles every scene shader before the first frame. With KHR_parallel_shader_compile (Chrome/Edge) the driver
 * compiles them off the main thread, so the page stays responsive; without it, the first render would block on
 * each program in turn (~6 s on an Intel iGPU through ANGLE/D3D11). Mounted last, so its effect runs after the
 * siblings have built their meshes, materials and environment.
 */
function ShaderWarmup({ onReady }: { onReady: () => void }) {
  const { gl, scene, camera } = useThree();
  const done = useRef(onReady);
  done.current = onReady;
  useEffect(() => {
    let alive = true;
    const finish = () => alive && done.current();
    if (typeof (gl as Partial<THREE.WebGLRenderer>).compileAsync !== 'function') {
      finish();
      return () => {
        alive = false;
      };
    }
    // Two variants per material: straight to the canvas (low quality, no post-processing) and into a render
    // target (the EffectComposer path), which three.js compiles separately (tone mapping / colour space differ).
    // compileAsync builds its program list synchronously, so the bound target only has to be set around the call.
    const offscreen = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const previous = gl.getRenderTarget();
    const jobs: Promise<unknown>[] = [gl.compileAsync(scene, camera)];
    gl.setRenderTarget(offscreen);
    jobs.push(gl.compileAsync(scene, camera));
    gl.setRenderTarget(previous);
    void Promise.allSettled(jobs).then(() => {
      offscreen.dispose();
      finish();
    });
    return () => {
      alive = false;
    };
  }, [gl, scene, camera]);
  return null;
}

function Effects({ level, outlined }: { level: RenderQuality; outlined: THREE.Object3D[] }) {
  if (level === 'low') return null;
  return (
    <EffectComposer autoClear={false} multisampling={level === 'high' ? 4 : 0}>
      <>{level === 'high' ? <N8AO halfRes aoRadius={1.0} distanceFalloff={0.6} intensity={1.1} quality="performance" /> : null}</>
      <Bloom mipmapBlur luminanceThreshold={1.2} luminanceSmoothing={0.15} intensity={0.25} />
      <Outline selection={outlined} visibleEdgeColor={0x7fe6f5} hiddenEdgeColor={0x23535c} edgeStrength={3} blur />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
    </EffectComposer>
  );
}

function ZoneLabels({ layout }: Pick<FactoryWorldProps, 'layout'>) {
  return (
    <>
      {layout.zones.map((z) => {
        const [x, zz] = rectCenter(z.bounds);
        return (
          <Label3D key={z.id} id={`zone:${z.id}`} position={[x, 0.5, zz]} maxDistance={400} priority={2}>
            <div style={{ padding: '2px 7px', borderRadius: 3, background: 'rgba(10,13,18,0.62)', color: '#d3d9e1', font: '600 10.5px Inter, Segoe UI, sans-serif', letterSpacing: '0.06em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
              {z.name}
            </div>
          </Label3D>
        );
      })}
    </>
  );
}

export function FactoryWorld(props: FactoryWorldProps & FactoryWorldExtras) {
  const { layout, assets, selectedAssetId, cameraMode, navigation, highlightAssetIds, quality = 'high' } = props;
  const [adaptive, setAdaptive] = useState<RenderQuality>(quality);
  useEffect(() => setAdaptive(quality), [quality]);
  const level = minQ(quality, adaptive);
  const [dpr, setDpr] = useState(1);
  // No frames until the shaders are compiled (see ShaderWarmup); the overlay below shows progress meanwhile.
  const [shadersReady, setShadersReady] = useState(false);
  const onShadersReady = useCallback(() => setShadersReady(true), []);
  const [hovered, setHovered] = useState<string | null>(null);
  const [pulseUntil, setPulseUntil] = useState<{ id: string | null; t: number }>({ id: null, t: 0 });
  const objects = useRef(new Map<string, THREE.Object3D>());
  const [objVersion, setObjVersion] = useState(0);
  const registerObject = useCallback((id: string, o: THREE.Object3D | null) => {
    if (o) objects.current.set(id, o);
    else objects.current.delete(id);
    setObjVersion((v) => v + 1);
  }, []);
  const outlined = useMemo(() => {
    const ids = new Set<string>([...(selectedAssetId ? [selectedAssetId] : []), ...(hovered ? [hovered] : [])]);
    return [...ids].map((id) => objects.current.get(id)).filter((o): o is THREE.Object3D => !!o);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAssetId, hovered, objVersion]);
  const highlight = useMemo(() => new Set(highlightAssetIds ?? []), [highlightAssetIds]);
  const clock = useRef<THREE.Clock | null>(null);
  const cb = useRef(props);
  cb.current = props;

  // ── multi-floor view (no-op without layout.floors) ──
  const multi = isMultiFloor(layout);
  const [leg, setLeg] = useState<{ index: number; floorId: string | null } | null>(null);
  const [localFocus, setLocalFocus] = useState<{ spaceId: string; nonce: number } | null>(null);
  const focus = props.focusSpace && (!localFocus || props.focusSpace.nonce >= localFocus.nonce) ? props.focusSpace : localFocus;
  const baseView = props.floorView;
  const view: FloorView | undefined = useMemo(
    () => (multi && leg?.floorId ? { buildingId: baseView?.buildingId ?? null, floorId: leg.floorId, mode: baseView?.mode ?? 'NORMAL' } : baseView),
    [multi, leg?.floorId, baseView],
  );
  const hiddenKey = (props.hiddenFloorIds ?? []).join('|');
  const selectedAsset = useMemo(() => assets.find((a) => a.assetId === selectedAssetId), [assets, selectedAssetId]);
  const selectedFloor = multi && selectedAsset ? assetFloorId(selectedAsset, layout) : undefined;
  const visibleFloors = useMemo(
    () => visibleFloorIds(layout, view, props.hiddenFloorIds ?? [], selectedFloor),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layout, view, hiddenKey, selectedFloor],
  );
  const floorOffset = useCallback(
    (id: string | null | undefined) => (id && multi ? explodeOffset(floorMap(layout).get(id) ?? { floorNumber: 0 }, view?.mode) : 0),
    [layout, multi, view?.mode],
  );
  const floorY = useCallback((id: string | null | undefined) => (id ? (floorMap(layout).get(id)?.elevationM ?? 0) + floorOffset(id) : 0), [layout, floorOffset]);
  const hiddenBuildings = useMemo(() => buildingsWithHiddenGround(layout, visibleFloors), [layout, visibleFloors]);
  const shellVisible = useMemo(() => legacyShellVisible(layout, visibleFloors), [layout, visibleFloors]);
  // floor slabs hide the labels of lower floors when seen from above
  const labels = useMemo(() => new LabelStore(), []);
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __fvLabelsShown?: () => number }).__fvLabelsShown = () => labels.shown;
  }, [labels]);
  useEffect(() => {
    labels.slabs = multi
      ? activeFloors(layout)
          .filter((f) => f.elevationM > 0 && visibleFloors.has(f.id))
          .map((f) => ({ y: floorY(f.id), rect: geometryBounds(f.footprint) }))
      : [];
  }, [labels, layout, multi, visibleFloors, floorY]);
  const onLeg = useCallback((l: { index: number; floorId: string | null } | null) => {
    setLeg(l);
    if (l?.floorId) cb.current.onActiveFloorChange?.(l.floorId);
  }, []);
  useEffect(() => {
    if (!navigation) setLeg(null);
  }, [navigation]);
  const onSpaceClick = useCallback((spaceId: string) => {
    setLocalFocus((f) => ({ spaceId, nonce: (f?.nonce ?? 0) + 1 }));
    cb.current.onFocusSpace?.(spaceId);
  }, []);

  const onArrive = useCallback((requestId: string, assetId: string | null) => {
    setPulseUntil({ id: assetId, t: (clock.current?.elapsedTime ?? 0) + 4 });
    cb.current.onNavigationArrive?.(requestId);
  }, []);

  return (
    <LabelProvider store={labels}>
    <div role="img" aria-label="3-D view of the factory. The Floors and rooms list and the asset directory give keyboard and screen reader access to the same floors, rooms and machines." style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Canvas
        shadows="percentage"
        frameloop={shadersReady ? 'always' : 'never'}
        dpr={level === 'low' ? Math.min(dpr, 1) : dpr}
        gl={{ antialias: true, powerPreference: 'high-performance', stencil: false }}
        camera={{ fov: 45, near: 0.2, far: 1500, position: layout.cameraPresets.overview.position }}
        onCreated={({ gl, clock: c, scene, camera }) => {
          if (import.meta.env.DEV) (window as unknown as { __fv?: unknown }).__fv = { scene, camera, gl }; // dev harness inspection
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 0.95;
          const maxAniso = gl.capabilities.getMaxAnisotropy();
          THREE.Texture.DEFAULT_ANISOTROPY = maxAniso;
          gl.outputColorSpace = THREE.SRGBColorSpace;
          clock.current = c;
        }}
        onPointerMissed={() => props.onSelectAsset(null)}
      >
        <PerformanceMonitor
          onDecline={() => {
            setDpr((d) => Math.max(0.75, d - 0.25));
            setAdaptive((q) => (q === 'high' ? 'medium' : 'low'));
          }}
          // no onIncline: raising the pixel ratio again resizes the canvas, which flashes the whole scene
          flipflops={3} ms={150} iterations={6}
        />
        <fog attach="fog" args={[HORIZON_COLOR, 210, 580]} />
        <SkyDome />
        <Environment intensity={0.55} />
        <Lights layout={layout} quality={level} />
        <Architecture layout={layout} assets={assets} quality={level} visible={shellVisible} hiddenBuildings={hiddenBuildings} forceCutaway={multi && (view?.mode === 'CUTAWAY' || view?.mode === 'EXPLODED')} />
        {multi && <FloorLevels layout={layout} visible={visibleFloors} view={view} quality={level} showLabels={cameraMode !== 'guided'} onSpaceClick={onSpaceClick} />}
        <Surroundings layout={layout} quality={level} />
        {assets.map((a) => {
          const fid = multi ? assetFloorId(a, layout) : undefined;
          return (
          <AssetNode
            key={a.assetId}
            hidden={!!fid && !visibleFloors.has(fid)}
            lowDetail={!!fid && !!view && view.floorId !== 'ALL' && view.floorId !== fid}
            yOffset={floorOffset(fid)}
            asset={a}
            selected={a.assetId === selectedAssetId}
            highlighted={highlight.has(a.assetId)}
            hovered={a.assetId === hovered}
            cameraMode={cameraMode}
            pulse={pulseUntil.id === a.assetId ? pulseUntil.t : 0}
            onHover={setHovered}
            onSelect={(id) => props.onSelectAsset(id)}
            onNavigate={props.onRequestNavigate}
            registerObject={registerObject}
          />
          );
        })}
        {cameraMode === 'overview' && <ZoneLabels layout={layout} />}
        {navigation && <RouteOverlay route={navigation.route} layout={multi ? layout : undefined} visibleFloorIds={visibleFloors} floorY={floorY} currentLeg={leg?.index ?? null} />}
        <CameraRig
          layout={layout}
          assets={assets}
          mode={cameraMode}
          selectedAssetId={selectedAssetId}
          navigation={navigation}
          onModeChange={props.onCameraModeChange}
          onArrive={onArrive}
          onPose={props.onCameraPoseChange}
          floorView={view}
          floorOffset={floorOffset}
          focusSpace={focus}
          onLeg={onLeg}
        />
        <LabelProjector quality={level} />
        <PerfReporter quality={level} onSample={props.onPerformanceSample} />
        <Effects level={level} outlined={outlined} />
        {!shadersReady && <ShaderWarmup onReady={onShadersReady} />}
      </Canvas>
      {!shadersReady && (
        <div role="status" className="absolute inset-0 flex items-center justify-center bg-graphite-950/60 text-sm text-graphite-300">
          Preparing 3D view…
        </div>
      )}
      <LabelLayerDom store={labels} />
    </div>
    </LabelProvider>
  );
}
