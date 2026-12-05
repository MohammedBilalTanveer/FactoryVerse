/**
 * Lighting & environment: RoomEnvironment IBL (PMREM, no downloads), procedural sky dome,
 * a soft-shadowed key light standing in for the dense high-bay array + daylight, a cool fill and
 * hemisphere bounce, and instanced high-bay fixtures with emissive diffusers.
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { FactoryLayout } from '@/types/contracts';
import type { RenderQuality } from '@/types/spatial';
import { unionRects } from '../utils/coords';
import { getMaterials } from '../materials/library';

/** Sky horizon colour; scene fog uses the same value so the ground fades seamlessly into the sky. */
export const HORIZON_COLOR = 0xc9d2d6;

const HDRI_URL = '/assets/hdri/farm_field_puresky_1k.hdr';
let hdriPromise: Promise<THREE.DataTexture | null> | null = null;
/** Poly Haven CC0 sky HDR, loaded once; null if it cannot be loaded (procedural sky / RoomEnvironment remain). */
function loadHdri(): Promise<THREE.DataTexture | null> {
  if (!hdriPromise) {
    hdriPromise = new HDRLoader()
      .loadAsync(HDRI_URL)
      .then((t) => {
        t.mapping = THREE.EquirectangularReflectionMapping;
        t.minFilter = THREE.LinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.generateMipmaps = false;
        return t;
      })
      .catch(() => null);
  }
  return hdriPromise;
}

/** Image-based lighting: RoomEnvironment immediately, replaced by the HDRI sky once it has loaded. */
export function Environment({ intensity = 0.55 }: { intensity?: number }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = new RoomEnvironment();
    let rt = pmrem.fromScene(env, 0.04);
    scene.environment = rt.texture;
    scene.environmentIntensity = intensity;
    let alive = true;
    void loadHdri().then((hdr) => {
      if (!alive || !hdr) return;
      const next = pmrem.fromEquirectangular(hdr);
      rt.dispose();
      rt = next;
      scene.environment = next.texture;
      scene.environmentIntensity = intensity * 1.25;
    });
    return () => {
      alive = false;
      scene.environment = null;
      rt.dispose();
      pmrem.dispose();
      env.dispose();
    };
  }, [gl, scene, intensity]);
  return null;
}

/** Procedural gradient sky blended with the HDRI (above the horizon) and fading into the fog colour at the horizon. */
export function SkyDome() {
  const mat = useMemo(() => {
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color(0x6a8fb6) },
        horizon: { value: new THREE.Color(HORIZON_COLOR) },
        ground: { value: new THREE.Color(HORIZON_COLOR) },
        hdr: { value: null as THREE.Texture | null },
        hdrMix: { value: 0 },
      },
      vertexShader: 'varying vec3 vW; void main(){ vW = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 ground; uniform sampler2D hdr; uniform float hdrMix; varying vec3 vW;
        void main(){
          float h = vW.y;
          vec3 c = h > 0.0 ? mix(horizon, top, pow(clamp(h,0.0,1.0),0.55)) : mix(horizon, ground, clamp(-h*6.0,0.0,1.0));
          if (hdrMix > 0.0) {
            vec3 d = normalize(vW);
            vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y,-1.0,1.0)) / 3.1415927 + 0.5);
            vec3 s = texture2D(hdr, uv).rgb * 0.8;
            float k = hdrMix * smoothstep(0.02, 0.28, h);
            c = mix(c, s, k);
          }
          gl_FragColor = vec4(c,1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    return m;
  }, []);
  useEffect(() => {
    let alive = true;
    void loadHdri().then((t) => {
      if (!alive || !t) return;
      mat.uniforms.hdr.value = t;
      mat.uniforms.hdrMix.value = 1;
    });
    return () => {
      alive = false;
      mat.dispose();
    };
  }, [mat]);
  return (
    <mesh material={mat} renderOrder={-10} frustumCulled={false}>
      <sphereGeometry args={[700, 32, 16]} />
    </mesh>
  );
}

const SHADOW_SIZE: Record<RenderQuality, number> = { high: 2048, medium: 1024, low: 1024 };

const SUN_DIR = new THREE.Vector3(0.42, 0.72, 0.55).normalize();

export function Lights({ layout, quality }: { layout: FactoryLayout; quality: RenderQuality }) {
  const key = useRef<THREE.DirectionalLight>(null);
  const bounds = useMemo(() => unionRects(layout.buildings.map((b) => b.footprint)), [layout]);
  const maxH = useMemo(() => Math.max(...layout.buildings.map((b) => b.ridgeHeight ?? b.eaveHeight)), [layout]);
  const cx = (bounds[0] + bounds[2]) / 2;
  const cz = (bounds[1] + bounds[3]) / 2;
  const { gl } = useThree();
  useLayoutEffect(() => {
    const l = key.current;
    if (!l) return;
    const dist = 160;
    l.position.set(cx + SUN_DIR.x * dist, SUN_DIR.y * dist, cz + SUN_DIR.z * dist);
    l.target.position.set(cx, 0, cz);
    l.target.updateMatrixWorld();
    l.updateMatrixWorld();
    // Fit the orthographic shadow frustum tightly around the plant (bounding-box corners in light space).
    const view = new THREE.Matrix4().lookAt(l.position, l.target.position, new THREE.Vector3(0, 1, 0)).setPosition(l.position).invert();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const x of [bounds[0] - 1, bounds[2] + 1]) {
      for (const y of [-0.5, maxH + 1]) {
        for (const z of [bounds[1] - 1, bounds[3] + 1]) {
          const v = new THREE.Vector3(x, y, z).applyMatrix4(view);
          minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
          minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
          minZ = Math.min(minZ, v.z); maxZ = Math.max(maxZ, v.z);
        }
      }
    }
    const cam = l.shadow.camera;
    cam.left = minX;
    cam.right = maxX;
    cam.bottom = minY;
    cam.top = maxY;
    cam.near = Math.max(1, -maxZ - 5);
    cam.far = -minZ + 5;
    cam.updateProjectionMatrix();
    l.shadow.mapSize.set(SHADOW_SIZE[quality], SHADOW_SIZE[quality]);
    l.shadow.map?.dispose();
    l.shadow.map = null;
    l.shadow.bias = -0.0004;
    l.shadow.normalBias = 0.05;
    l.shadow.radius = quality === 'low' ? 1 : 2.5;
    gl.shadowMap.needsUpdate = true;
  }, [cx, cz, bounds, maxH, quality, gl]);
  // Static scene: refresh the shadow map at a reduced rate (animated parts still update).
  const frame = useRef(0);
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    return () => {
      gl.shadowMap.autoUpdate = true;
    };
  }, [gl]);
  useFrame(() => {
    frame.current++;
    const every = quality === 'high' ? 2 : quality === 'medium' ? 4 : 30;
    if (frame.current % every === 0) gl.shadowMap.needsUpdate = true;
  });
  return (
    <>
      <hemisphereLight args={[0xcfdcec, 0x6f6a60, 0.5]} />
      <directionalLight
        ref={key}
        castShadow
        color={0xfff1de}
        intensity={2.6}
      />
      <directionalLight color={0xc4d4ea} intensity={0.3} position={[cx - 60, 50, cz - 40]} />
    </>
  );
}

/** Instanced high-bay LED fixtures: housing + emissive diffuser (2 draw calls). */
export function Fixtures({ fixtures }: { fixtures: { position: [number, number, number]; scale: number }[] }) {
  const housing = useRef<THREE.InstancedMesh>(null);
  const diffuser = useRef<THREE.InstancedMesh>(null);
  const m = getMaterials();
  const geos = useMemo(() => {
    const h = new THREE.CylinderGeometry(0.28, 0.36, 0.22, 20);
    const fins = new THREE.CylinderGeometry(0.2, 0.2, 0.18, 16);
    fins.translate(0, 0.2, 0);
    const d = new THREE.CylinderGeometry(0.33, 0.33, 0.02, 24);
    d.translate(0, -0.12, 0);
    return { h, fins, d };
  }, []);
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    fixtures.forEach((f, i) => {
      o.position.set(...f.position);
      o.scale.setScalar(f.scale);
      o.updateMatrix();
      housing.current?.setMatrixAt(i, o.matrix);
      diffuser.current?.setMatrixAt(i, o.matrix);
    });
    if (housing.current) housing.current.instanceMatrix.needsUpdate = true;
    if (diffuser.current) diffuser.current.instanceMatrix.needsUpdate = true;
    housing.current?.computeBoundingSphere();
    diffuser.current?.computeBoundingSphere();
  }, [fixtures]);
  useEffect(() => () => Object.values(geos).forEach((g) => g.dispose()), [geos]);
  if (!fixtures.length) return null;
  return (
    <group>
      <instancedMesh ref={housing} args={[geos.h, m.machineGrey, fixtures.length]} frustumCulled={false} />
      <instancedMesh ref={diffuser} args={[geos.d, m.fixtureDiffuser, fixtures.length]} frustumCulled={false} />
    </group>
  );
}
