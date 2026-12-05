/** Floor guide for an active route: restrained glowing line, flowing chevrons, destination pulse. */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { FactoryLayout, NavRoute, Vec3 } from '@/types/contracts';
import { splitRoute } from '../utils/floors';
import { buildRoutePath, chevronsAlongPath } from '../utils/route';

const MAX_CHEVRONS = 300;

/** One polyline on one floor: glowing line, flowing chevrons, optional destination pulse. */
function RouteLine({ points, baseY = 0, dim = false, end }: { points: Vec3[]; baseY?: number; dim?: boolean; end?: Vec3 | null }) {
  const path = useMemo(() => buildRoutePath(points, baseY + 0.03, 1.2), [points, baseY]);
  const tube = useMemo(() => {
    if (path.points.length < 2) return null;
    const cp = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 1; i < path.points.length; i++) {
      const a = path.points[i - 1];
      const b = path.points[i];
      cp.add(new THREE.LineCurve3(new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z)));
    }
    const g = new THREE.TubeGeometry(cp, Math.max(16, path.points.length * 4), 0.05, 6, false);
    g.scale(1, 0.35, 1);
    return g;
  }, [path]);
  const chevGeo = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(0, -0.35);
    s.lineTo(0.32, 0.1);
    s.lineTo(0.18, 0.1);
    s.lineTo(0, -0.14);
    s.lineTo(-0.18, 0.1);
    s.lineTo(-0.32, 0.1);
    s.closePath();
    const g = new THREE.ShapeGeometry(s);
    g.rotateX(-Math.PI / 2);
    g.rotateY(Math.PI); // tip along local −Z (travel direction)
    return g;
  }, []);
  const lineMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(0x22d3ee).multiplyScalar(1.4), transparent: true, opacity: 0.85, depthWrite: false }), []);
  const chevMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7fe6f5).multiplyScalar(1.2), transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }), []);
  const pulseMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(0x4fd1e3).multiplyScalar(1.5), transparent: true, depthWrite: false, side: THREE.DoubleSide }), []);
  const pulseGeo = useMemo(() => {
    const g = new THREE.RingGeometry(0.9, 1.05, 48);
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);
  useEffect(() => () => {
    tube?.dispose();
    chevGeo.dispose();
    pulseGeo.dispose();
    lineMat.dispose();
    chevMat.dispose();
    pulseMat.dispose();
  }, [tube, chevGeo, pulseGeo, lineMat, chevMat, pulseMat]);

  const inst = useRef<THREE.InstancedMesh>(null);
  const pulse = useRef<THREE.Mesh>(null);
  const o = useMemo(() => new THREE.Object3D(), []);
  useEffect(() => {
    lineMat.opacity = dim ? 0.3 : 0.85;
    chevMat.opacity = dim ? 0.25 : 0.8;
  }, [dim, lineMat, chevMat]);
  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const im = inst.current;
    if (im) {
      const cs = chevronsAlongPath(path, 2.2, t * 1.6, 0.8).slice(0, MAX_CHEVRONS);
      cs.forEach((c, i) => {
        o.position.set(c.x, baseY + 0.035, c.z);
        o.rotation.set(0, c.yaw, 0);
        o.updateMatrix();
        im.setMatrixAt(i, o.matrix);
      });
      im.count = cs.length;
      im.instanceMatrix.needsUpdate = true;
    }
    if (pulse.current && end) {
      const k = (t % 1.8) / 1.8;
      pulse.current.scale.setScalar(1 + k * 1.6);
      pulseMat.opacity = 0.8 * (1 - k);
    }
  });
  return (
    <group renderOrder={5}>
      {tube && <mesh geometry={tube} material={lineMat} renderOrder={5} />}
      <instancedMesh ref={inst} args={[chevGeo, chevMat, MAX_CHEVRONS]} frustumCulled={false} renderOrder={6} />
      {end && <mesh ref={pulse} geometry={pulseGeo} material={pulseMat} position={[end.x, baseY + 0.04, end.z]} renderOrder={6} />}
    </group>
  );
}

const connMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7fe6f5).multiplyScalar(1.3), transparent: true, opacity: 0.75, depthWrite: false });
/** Vertical link (stairs / lift) between two floors: always drawn, even when a floor is hidden. */
function Connector({ a, b }: { a: Vec3; b: Vec3 }) {
  const { pos, len, quat } = useMemo(() => {
    const va = new THREE.Vector3(a.x, a.y, a.z);
    const vb = new THREE.Vector3(b.x, b.y, b.z);
    const d = vb.clone().sub(va);
    return { pos: va.clone().add(vb).multiplyScalar(0.5), len: d.length(), quat: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()) };
  }, [a, b]);
  return (
    <mesh position={pos} quaternion={quat} material={connMat} renderOrder={6}>
      <cylinderGeometry args={[0.06, 0.06, len, 6]} />
    </mesh>
  );
}

export interface RouteOverlayProps {
  route: NavRoute;
  layout?: FactoryLayout;
  /** floors currently drawn (multi-floor only) */
  visibleFloorIds?: Set<string>;
  /** floor id -> world y of its floor top (elevation + exploded offset) */
  floorY?: (floorId: string | null | undefined) => number;
  /** bright leg; others dim */
  currentLeg?: number | null;
}

export function RouteOverlay({ route, layout, visibleFloorIds, floorY, currentLeg = null }: RouteOverlayProps) {
  const legs = useMemo(() => (layout ? splitRoute(route, layout) : []), [route, layout]);
  const flats = useMemo(() => legs.map((l) => l.points.map((p) => ({ x: p.x, y: 0, z: p.z }))), [legs]);
  const end = route.target.lookAt;
  if (!layout || !floorY || !visibleFloorIds || (legs.length <= 1 && !legs[0]?.floorId)) return <RouteLine points={route.points} end={end} />;
  const lastHoriz = [...legs].reverse().find((l) => !l.vertical)?.index;
  return (
    <>
      {legs.map((l) => {
        if (l.vertical) {
          const a = l.points[0];
          const b = l.points[l.points.length - 1];
          return <Connector key={l.index} a={{ x: a.x, y: floorY(l.fromFloorId) + 0.05, z: a.z }} b={{ x: b.x, y: floorY(l.toFloorId) + 0.05, z: b.z }} />;
        }
        if (l.floorId && !visibleFloorIds.has(l.floorId)) return null;
        return <RouteLine key={l.index} points={flats[l.index]} baseY={floorY(l.floorId)} dim={currentLeg !== null && currentLeg !== l.index} end={l.index === lastHoriz ? end : null} />;
      })}
    </>
  );
}
