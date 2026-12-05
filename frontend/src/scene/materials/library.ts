/**
 * Shared PBR material library (singleton, created lazily on first use).
 * UVs everywhere are in metres (see models/merge.ts), so texture repeat = 1 / tile size.
 * Colours follow common industrial paint references (RAL-like), roughness/normal variation
 * comes from the procedural maps in ./textures.ts.
 */
import * as THREE from 'three';
import {
  asphaltMaps,
  blockworkMaps,
  brushedMaps,
  cardboardMaps,
  concreteMaps,
  corrugatedMaps,
  epoxyMaps,
  galvanisedMaps,
  graniteMaps,
  groundMaps,
  hatchMaps,
  hazardMaps,
  orangePeelMaps,
  rubberMaps,
  slatMaps,
  standingSeamMaps,
  treadPlateMaps,
  vinylMaps,
  wireMeshMaps,
  woodMaps,
  type SurfaceMaps,
} from './textures';
import { exitSignTexture, walkwayStencilTexture } from './canvasText';

export interface MaterialLibrary {
  // floors & site
  concrete: THREE.MeshStandardMaterial;
  epoxy: THREE.MeshStandardMaterial;
  vinyl: THREE.MeshStandardMaterial;
  asphalt: THREE.MeshStandardMaterial;
  ground: THREE.MeshStandardMaterial;
  paving: THREE.MeshStandardMaterial;
  // floor markings
  lineYellow: THREE.MeshStandardMaterial;
  lineWhite: THREE.MeshStandardMaterial;
  walkwayGreen: THREE.MeshStandardMaterial;
  hatchYellow: THREE.MeshStandardMaterial;
  hazardLine: THREE.MeshStandardMaterial;
  stencilWhite: THREE.MeshStandardMaterial;
  // painted steel
  machineWhite: THREE.MeshStandardMaterial;
  machineGrey: THREE.MeshStandardMaterial;
  machineBlueGrey: THREE.MeshStandardMaterial;
  machineDark: THREE.MeshStandardMaterial;
  machineGreen: THREE.MeshStandardMaterial;
  safetyYellow: THREE.MeshStandardMaterial;
  robotOrange: THREE.MeshStandardMaterial;
  signalRed: THREE.MeshStandardMaterial;
  fireRed: THREE.MeshStandardMaterial;
  pipeBlue: THREE.MeshStandardMaterial;
  pipeGreen: THREE.MeshStandardMaterial;
  rackBlue: THREE.MeshStandardMaterial;
  rackOrange: THREE.MeshStandardMaterial;
  cabinetRed: THREE.MeshStandardMaterial;
  structuralSteel: THREE.MeshStandardMaterial;
  // metals
  brushed: THREE.MeshStandardMaterial;
  galvanised: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  castIron: THREE.MeshStandardMaterial;
  aluminium: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  copper: THREE.MeshStandardMaterial;
  treadPlate: THREE.MeshStandardMaterial;
  // non-metals
  rubber: THREE.MeshStandardMaterial;
  plasticBlack: THREE.MeshStandardMaterial;
  belt: THREE.MeshStandardMaterial;
  hazard: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  polycarbonate: THREE.MeshStandardMaterial;
  glazing: THREE.MeshStandardMaterial;
  meshGuard: THREE.MeshStandardMaterial;
  weldScreen: THREE.MeshStandardMaterial;
  granite: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  cardboard: THREE.MeshStandardMaterial;
  stretchWrap: THREE.MeshStandardMaterial;
  toteBlue: THREE.MeshStandardMaterial;
  toteGrey: THREE.MeshStandardMaterial;
  // building envelope
  cladding: THREE.MeshStandardMaterial;
  claddingDark: THREE.MeshStandardMaterial;
  roofLiner: THREE.MeshStandardMaterial;
  roofSheet: THREE.MeshStandardMaterial;
  kerb: THREE.MeshStandardMaterial;
  fenceMesh: THREE.MeshStandardMaterial;
  carPaint: THREE.MeshStandardMaterial;
  rollerSlat: THREE.MeshStandardMaterial;
  plinth: THREE.MeshStandardMaterial;
  blockwork: THREE.MeshStandardMaterial;
  // emissive / special
  fixtureDiffuser: THREE.MeshStandardMaterial;
  skylight: THREE.MeshStandardMaterial;
  screenOff: THREE.MeshStandardMaterial;
  exitSign: THREE.MeshStandardMaterial;
  workLight: THREE.MeshStandardMaterial;
}

let lib: MaterialLibrary | null = null;

type StdParams = Omit<THREE.MeshStandardMaterialParameters, "normalScale"> & { maps?: SurfaceMaps; ns?: number };

function std(name: string, p: StdParams): THREE.MeshStandardMaterial {
  const { maps, ns, ...rest } = p;
  const m = new THREE.MeshStandardMaterial({ ...rest });
  m.name = name;
  if (maps) {
    if (maps.map) m.map = maps.map;
    if (maps.normalMap) {
      m.normalMap = maps.normalMap;
      const s = ns ?? 1;
      m.normalScale.set(s, s);
    }
    if (maps.roughnessMap) m.roughnessMap = maps.roughnessMap;
    if (maps.alphaMap) m.alphaMap = maps.alphaMap;
  }
  return m;
}

/** Shared paint: subtle orange-peel normal + roughness map. */
function paint(name: string, color: THREE.ColorRepresentation, roughness = 0.45, extra: StdParams = {}): THREE.MeshStandardMaterial {
  return std(name, { color, roughness, metalness: 0.05, maps: orangePeelMaps(), ns: 0.35, ...extra });
}

function decal(m: THREE.MeshStandardMaterial, factor = -2, units = -4): THREE.MeshStandardMaterial {
  m.polygonOffset = true;
  m.polygonOffsetFactor = factor;
  m.polygonOffsetUnits = units;
  return m;
}

export function getMaterials(): MaterialLibrary {
  if (lib) return lib;
  const peel = orangePeelMaps();
  const exitTex = exitSignTexture();
  const walkTex = walkwayStencilTexture();
  lib = {
    concrete: std('concrete', { color: 0xffffff, roughness: 1, metalness: 0, maps: concreteMaps(6), ns: 0.5 }),
    epoxy: std('epoxy', { color: 0xc4c9cf, roughness: 1, metalness: 0, maps: epoxyMaps(4), ns: 0.3 }),
    vinyl: std('vinyl', { color: 0xffffff, roughness: 1, metalness: 0, maps: vinylMaps(2), ns: 0.3 }),
    asphalt: std('asphalt', { color: 0xffffff, roughness: 1, metalness: 0, maps: asphaltMaps(8), ns: 0.8 }),
    ground: std('ground', { color: 0xffffff, roughness: 1, metalness: 0, maps: groundMaps(20), ns: 0.8 }),
    paving: std('paving', { color: 0xc9c6bf, roughness: 1, metalness: 0, maps: concreteMaps(3), ns: 0.6 }),

    lineYellow: decal(std('lineYellow', { color: 0xe0a614, roughness: 0.55, metalness: 0 }), -3, -6),
    lineWhite: decal(std('lineWhite', { color: 0xe6e6e1, roughness: 0.55, metalness: 0 }), -3, -6),
    hazardLine: decal(std('hazardLine', { color: 0xffffff, roughness: 1, metalness: 0, maps: hazardMaps(0.4) }), -3, -6),
    walkwayGreen: decal(std('walkwayGreen', { color: 0x3c7a52, roughness: 0.6, metalness: 0 }), -1, -1),
    hatchYellow: decal(
      std('hatchYellow', { color: 0xe0a614, roughness: 0.55, transparent: true, depthWrite: false, maps: hatchMaps(0.8) }),
    ),
    stencilWhite: decal(std('stencilWhite', { color: 0xf2f2ee, roughness: 0.6, transparent: true, depthWrite: false, alphaMap: walkTex }), -3, -6),

    machineWhite: paint('machineWhite', 0xe4e3dd, 0.38),
    machineGrey: paint('machineGrey', 0xb9bdbb, 0.42),
    machineBlueGrey: paint('machineBlueGrey', 0x4d6378, 0.42),
    machineDark: paint('machineDark', 0x34393d, 0.5),
    machineGreen: paint('machineGreen', 0x4f6b58, 0.45),
    safetyYellow: paint('safetyYellow', 0xe0a51c, 0.42),
    robotOrange: paint('robotOrange', 0xd8641e, 0.36),
    signalRed: paint('signalRed', 0xc0161c, 0.35),
    fireRed: paint('fireRed', 0xb0141a, 0.3),
    pipeBlue: paint('pipeBlue', 0x2b6aa8, 0.35),
    pipeGreen: paint('pipeGreen', 0x3f7a4c, 0.4),
    rackBlue: paint('rackBlue', 0x1f4c86, 0.45),
    rackOrange: paint('rackOrange', 0xdd5c19, 0.42),
    cabinetRed: paint('cabinetRed', 0x9e1f1a, 0.38),
    structuralSteel: paint('structuralSteel', 0x8b949c, 0.55),

    brushed: std('brushed', { color: 0xc9ccd0, roughness: 0.38, metalness: 1, maps: brushedMaps(0.6), ns: 0.3 }),
    galvanised: std('galvanised', { color: 0xb8bcc0, roughness: 0.55, metalness: 0.9, maps: galvanisedMaps(0.8), ns: 0.25 }),
    chrome: std('chrome', { color: 0xe6e8ea, roughness: 0.12, metalness: 1 }),
    castIron: std('castIron', { color: 0x505355, roughness: 0.62, metalness: 0.6, maps: { normalMap: peel.normalMap }, ns: 0.6 }),
    aluminium: std('aluminium', { color: 0xb9bdc3, roughness: 0.4, metalness: 0.95, maps: brushedMaps(0.6), ns: 0.15 }),
    brass: std('brass', { color: 0xb38f45, roughness: 0.35, metalness: 1 }),
    copper: std('copper', { color: 0xb5693c, roughness: 0.35, metalness: 1 }),
    treadPlate: std('treadPlate', { color: 0xaeb3b8, roughness: 0.6, metalness: 0.9, maps: treadPlateMaps(0.3), ns: 1 }),

    rubber: std('rubber', { color: 0x1b1c1d, roughness: 0.82, metalness: 0, maps: { normalMap: rubberMaps(0.5).normalMap }, ns: 0.3 }),
    plasticBlack: std('plasticBlack', { color: 0x1a1c1e, roughness: 0.55, metalness: 0 }),
    belt: std('belt', { color: 0xffffff, roughness: 1, metalness: 0, maps: rubberMaps(0.5), ns: 0.5 }),
    hazard: std('hazard', { color: 0xffffff, roughness: 1, metalness: 0, maps: hazardMaps(0.4) }),
    glass: std('glass', { color: 0xdbe7ea, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, depthWrite: false, envMapIntensity: 1.6 }),
    polycarbonate: std('polycarbonate', { color: 0x93a3a8, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.32, depthWrite: false, envMapIntensity: 1.4 }),
    glazing: std('glazing', { color: 0x6f8794, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.38, depthWrite: false, envMapIntensity: 1.8 }),
    meshGuard: std('meshGuard', {
      color: 0x2a2c2e,
      roughness: 0.6,
      metalness: 0.3,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      maps: wireMeshMaps(0.1),
    }),
    weldScreen: std('weldScreen', { color: 0xb8420f, roughness: 0.35, metalness: 0, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }),
    granite: std('granite', { color: 0xffffff, roughness: 1, metalness: 0, maps: graniteMaps(0.8), ns: 0.2 }),
    wood: std('wood', { color: 0xffffff, roughness: 1, metalness: 0, maps: woodMaps(1.2), ns: 0.6 }),
    cardboard: std('cardboard', { color: 0xffffff, roughness: 1, metalness: 0, maps: cardboardMaps(0.6), ns: 0.4 }),
    stretchWrap: std('stretchWrap', { color: 0xf0f3f5, roughness: 0.18, metalness: 0, transparent: true, opacity: 0.42, depthWrite: false }),
    toteBlue: std('toteBlue', { color: 0x2c5a88, roughness: 0.55, metalness: 0 }),
    toteGrey: std('toteGrey', { color: 0x6b737a, roughness: 0.6, metalness: 0 }),

    cladding: std('cladding', { color: 0xaab4bc, roughness: 0.55, metalness: 0.15, maps: corrugatedMaps(1), ns: 1 }),
    claddingDark: std('claddingDark', { color: 0x3b4146, roughness: 0.5, metalness: 0.15, maps: corrugatedMaps(1), ns: 1 }),
    roofLiner: std('roofLiner', { color: 0xdcdedd, roughness: 0.6, metalness: 0.1, maps: corrugatedMaps(1), ns: 0.8 }),
    roofSheet: std('roofSheet', { color: 0xaeb6bc, roughness: 0.5, metalness: 0.35, maps: standingSeamMaps(1), ns: 1 }),
    kerb: std('kerb', { color: 0xb9b6af, roughness: 1, metalness: 0, maps: concreteMaps(6), ns: 0.5 }),
    fenceMesh: std('fenceMesh', { color: 0x8a9096, roughness: 0.5, metalness: 0.7, transparent: true, depthWrite: false, side: THREE.DoubleSide, alphaTest: 0.2, maps: wireMeshMaps(0.1) }),
    carPaint: std('carPaint', { color: 0x9aa3ab, roughness: 0.3, metalness: 0.5 }),
    rollerSlat: std('rollerSlat', { color: 0xc4c8cb, roughness: 0.5, metalness: 0.5, maps: slatMaps(0.5), ns: 1 }),
    plinth: std('plinth', { color: 0xc9c5bd, roughness: 1, metalness: 0, maps: concreteMaps(6), ns: 0.5 }),
    blockwork: std('blockwork', { color: 0xf3f2ee, roughness: 1, metalness: 0, maps: blockworkMaps(), ns: 0.8 }),

    fixtureDiffuser: std('fixtureDiffuser', { color: 0x222222, emissive: 0xfff3e0, emissiveIntensity: 3.2, roughness: 0.4 }),
    skylight: std('skylight', { color: 0xdfe7ec, emissive: 0xd5e4f0, emissiveIntensity: 1.25, roughness: 0.3, metalness: 0 }),
    screenOff: std('screenOff', { color: 0x0b0d10, roughness: 0.15, metalness: 0.1 }),
    exitSign: std('exitSign', { color: 0x000000, emissive: 0xffffff, emissiveIntensity: 1.6, emissiveMap: exitTex, map: exitTex, roughness: 0.4 }),
    workLight: std('workLight', { color: 0x111111, emissive: 0xf4f8ff, emissiveIntensity: 2.0, roughness: 0.4 }),
  };
  // Painted / opaque materials share a slightly reduced env contribution so the interior stays grounded.
  for (const m of Object.values(lib)) {
    const mat = m as THREE.MeshStandardMaterial;
    if (mat.metalness < 0.5 && !mat.transparent) mat.envMapIntensity = 0.85;
    mat.userData.shared = true;
  }
  return lib;
}

/** Per-instance clone (e.g. a belt with its own scrolling texture). Not shared → disposed with the instance. */
export function cloneWithOwnMaps(m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const c = m.clone();
  if (m.map) c.map = m.map.clone();
  if (m.normalMap) c.normalMap = m.normalMap.clone();
  if (m.roughnessMap) c.roughnessMap = m.roughnessMap.clone();
  c.userData = { shared: false };
  return c;
}

/** Simple emissive material for screens/indicators (instance-owned). */
export function emissiveMaterial(color: THREE.ColorRepresentation, intensity: number, map?: THREE.Texture): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: 0x050505,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.25,
    metalness: 0,
  });
  if (map) {
    m.emissiveMap = map;
    m.map = map;
    m.color.set(0x000000);
  }
  m.userData = { shared: false, emissiveOwned: true };
  return m;
}
