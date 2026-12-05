/**
 * Reusable machine sub-assemblies: stack lights, HMI panels, motors, cabinets, tanks, fences…
 * All dimensions in metres; local +Z is the operator side.
 */
import * as THREE from 'three';
import type { AssetStatus } from '@/types/contracts';
import { emissiveMaterial } from '../materials/library';
import { hmiScreenTexture, plateTexture, stickerTexture, type StickerKind } from '../materials/canvasText';
import { Kit, type V3 } from './kit';

// ─────────────────────────── status indicators ───────────────────────────

export interface StatusIndicator {
  setStatus(status: AssetStatus): void;
  update(t: number): void;
}

const TIER_COLORS = { red: 0xff2a1f, amber: 0xffa20f, green: 0x26e05a, blue: 0x2f7bff } as const;
type Tier = keyof typeof TIER_COLORS;

function lensMaterial(color: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: new THREE.Color(color).multiplyScalar(0.35),
    emissive: color,
    emissiveIntensity: 0.04,
    roughness: 0.25,
    metalness: 0,
    transparent: true,
    opacity: 0.92,
  });
  m.userData = { shared: false };
  return m;
}

function statusTiers(status: AssetStatus): { on: Tier | null; blink: boolean } {
  switch (status) {
    case 'OPERATIONAL':
      return { on: 'green', blink: false };
    case 'WARNING':
      return { on: 'amber', blink: false };
    case 'FAULT':
      return { on: 'red', blink: true };
    case 'UNDER_MAINTENANCE':
      return { on: 'blue', blink: false };
    default:
      return { on: null, blink: false };
  }
}

/** Classic modular signal tower: base, pole, 4 tiers (red, amber, green, blue), cap. */
export function stackLight(k: Kit, pos: V3, poleLen = 0.12): StatusIndicator {
  const m = k.m;
  const g = k.plain('stackLight', pos);
  g.cyl(0.028, 0.03, m.plasticBlack, [0, 0.015, 0], { seg: 16 });
  g.cyl(0.011, poleLen, m.aluminium, [0, 0.03 + poleLen / 2, 0], { seg: 10 });
  const tiers: Tier[] = ['blue', 'green', 'amber', 'red'];
  const mats = new Map<Tier, THREE.MeshStandardMaterial>();
  let y = 0.03 + poleLen;
  g.cyl(0.032, 0.012, m.plasticBlack, [0, y + 0.006, 0], { seg: 18 });
  y += 0.012;
  for (const t of tiers) {
    const mat = lensMaterial(TIER_COLORS[t]);
    mats.set(t, mat);
    g.cyl(0.03, 0.055, mat, [0, y + 0.0275, 0], { seg: 18, noMerge: true, shadow: false });
    g.cyl(0.032, 0.006, m.plasticBlack, [0, y + 0.058, 0], { seg: 18 });
    y += 0.061;
  }
  g.cyl(0.031, 0.02, m.plasticBlack, [0, y + 0.01, 0], { r2: 0.032, seg: 18 });
  let state = statusTiers('OFFLINE');
  const apply = (lit: boolean) => {
    for (const [t, mat] of mats) {
      const on = state.on === t && lit;
      mat.emissiveIntensity = on ? 4.2 : 0.04;
      mat.opacity = on ? 1 : 0.9;
    }
  };
  return {
    setStatus(s) {
      state = statusTiers(s);
      apply(true);
    },
    update(t) {
      if (state.blink) apply(Math.sin(t * Math.PI * 2 * 0.9) > -0.2);
    },
  };
}

/** Rotating-style dome beacon (mobile equipment). */
export function statusBeacon(k: Kit, pos: V3): StatusIndicator {
  const m = k.m;
  k.cyl(0.05, 0.03, m.plasticBlack, [pos[0], pos[1] + 0.015, pos[2]], { seg: 16 });
  const mat = lensMaterial(0xffffff);
  k.sphere(0.045, mat, [pos[0], pos[1] + 0.03, pos[2]], { seg: 16, thetaLength: Math.PI / 2, noMerge: true, shadow: false });
  let state = statusTiers('OFFLINE');
  const apply = (lit: boolean) => {
    const c = state.on ? TIER_COLORS[state.on] : 0x333333;
    mat.emissive.set(c);
    mat.color.set(c).multiplyScalar(0.35);
    mat.emissiveIntensity = state.on && lit ? 3.8 : 0.05;
  };
  return {
    setStatus(s) {
      state = statusTiers(s);
      apply(true);
    },
    update(t) {
      if (state.blink) apply(Math.sin(t * Math.PI * 2 * 0.9) > -0.2);
    },
  };
}

/** Combine indicators. */
export function indicators(list: StatusIndicator[]): StatusIndicator {
  return {
    setStatus: (s) => list.forEach((i) => i.setStatus(s)),
    update: (t) => list.forEach((i) => i.update(t)),
  };
}

// ─────────────────────────── controls ───────────────────────────

/** Mushroom emergency stop on a yellow collar; protrudes along +Z from pos. */
export function eStop(k: Kit, pos: V3, r = 0.022): void {
  const m = k.m;
  k.cyl(r * 1.5, 0.012, m.safetyYellow, [pos[0], pos[1], pos[2] + 0.006], { axis: 'z', seg: 16 });
  k.cyl(r * 0.6, 0.02, m.plasticBlack, [pos[0], pos[1], pos[2] + 0.02], { axis: 'z', seg: 12 });
  k.cyl(r, 0.016, m.signalRed, [pos[0], pos[1], pos[2] + 0.036], { axis: 'z', seg: 16, r2: r * 0.92 });
}

/** Push buttons in a row (green/white/black) facing +Z. */
export function buttons(k: Kit, pos: V3, n = 3, spacing = 0.045): void {
  const m = k.m;
  const mats = [m.machineGreen, m.machineWhite, m.plasticBlack, m.pipeBlue];
  for (let i = 0; i < n; i++) {
    const x = pos[0] + (i - (n - 1) / 2) * spacing;
    k.cyl(0.016, 0.008, m.aluminium, [x, pos[1], pos[2] + 0.004], { axis: 'z', seg: 12 });
    k.cyl(0.012, 0.012, mats[i % mats.length], [x, pos[1], pos[2] + 0.012], { axis: 'z', seg: 12 });
  }
}

export interface HmiOpts {
  w?: number;
  h?: number;
  d?: number;
  title?: string;
  variant?: number;
  keypad?: boolean;
  estop?: boolean;
}

/** Operator panel: bevelled housing, emissive screen, membrane keys, e-stop. Faces +Z. */
export function hmiPanel(k: Kit, pos: V3, o: HmiOpts = {}): THREE.MeshStandardMaterial {
  const m = k.m;
  const w = o.w ?? 0.5;
  const h = o.h ?? 0.62;
  const d = o.d ?? 0.1;
  const [x, y, z] = pos;
  k.box(w, h, d, m.machineDark, [x, y, z], { r: 0.012 });
  const sw = w * 0.82;
  const sh = sw * 0.75;
  const sy = y + h / 2 - 0.04 - sh / 2;
  k.box(sw + 0.02, sh + 0.02, 0.006, m.plasticBlack, [x, sy, z + d / 2 + 0.002]);
  const screen = emissiveMaterial(0xffffff, 0.95, hmiScreenTexture(o.title ?? 'MAIN', o.variant ?? 0));
  k.plane(sw, sh, screen, [x, sy, z + d / 2 + 0.0055], { noMerge: false });
  const keyTop = sy - sh / 2 - 0.03;
  if (o.keypad !== false) {
    const rows = Math.max(1, Math.floor((keyTop - (y - h / 2) - 0.03) / 0.032));
    for (let r = 0; r < Math.min(rows, 3); r++) {
      for (let c = 0; c < 6; c++) {
        k.box(0.026, 0.02, 0.006, c === 5 ? m.machineBlueGrey : m.machineGrey, [x - w * 0.36 + c * (w * 0.1), keyTop - r * 0.032, z + d / 2 + 0.003], { shadow: false });
      }
    }
  }
  if (o.estop !== false) eStop(k, [x + w * 0.34, y - h / 2 + 0.06, z + d / 2], 0.02);
  return screen;
}

// ─────────────────────────── drives & services ───────────────────────────

/** TEFC electric motor: finned frame, fan cowl, shaft, terminal box, feet. Axis default x. */
export function motor(k: Kit, pos: V3, r = 0.11, len = 0.36, axis: 'x' | 'z' = 'x', mat?: THREE.Material): void {
  const m = k.m;
  const paint = mat ?? m.machineBlueGrey;
  const [x, y, z] = pos;
  const along = (d: number): V3 => (axis === 'x' ? [x + d, y, z] : [x, y, z + d]);
  k.cyl(r, len * 0.7, paint, along(0), { axis, seg: 24 });
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const fx = Math.cos(a) * r;
    const fy = Math.sin(a) * r;
    const p: V3 = axis === 'x' ? [x, y + fy, z + fx] : [x + fx, y + fy, z];
    const size: [number, number, number] = axis === 'x' ? [len * 0.66, 0.012, 0.012] : [0.012, 0.012, len * 0.66];
    k.box(size[0], size[1], size[2], paint, p, { shadow: false });
  }
  k.cyl(r * 1.02, len * 0.22, paint, along(-len * 0.44), { axis, seg: 24, r2: r * 0.95 });
  k.cyl(r * 0.92, len * 0.08, m.machineDark, along(len * 0.39), { axis, seg: 24 });
  k.cyl(r * 0.18, len * 0.16, m.brushed, along(len * 0.5), { axis, seg: 12 });
  const tb: V3 = [x, y + r + 0.04, z];
  k.box(axis === 'x' ? 0.12 : 0.1, 0.08, axis === 'x' ? 0.1 : 0.12, paint, tb, { r: 0.008 });
  k.box(axis === 'x' ? len * 0.55 : r * 1.6, 0.03, axis === 'x' ? r * 1.6 : len * 0.55, paint, [x, y - r - 0.015, z]);
}

/** Wall/floor electrical enclosure with door seam, handle, hinges and louvres. Faces +Z. */
export function cabinet(k: Kit, pos: V3, w: number, h: number, d: number, mat?: THREE.Material, label?: string): void {
  const m = k.m;
  const paint = mat ?? m.machineGrey;
  const [x, y, z] = pos; // y = bottom
  k.box(w, h, d, paint, [x, y + h / 2, z], { r: 0.008 });
  const fz = z + d / 2;
  const doors = w > 0.9 ? 2 : 1;
  for (let i = 0; i < doors; i++) {
    const dw = (w - 0.04) / doors;
    const dx = x - w / 2 + 0.02 + dw * (i + 0.5);
    k.box(dw - 0.012, h - 0.06, 0.012, paint, [dx, y + h / 2, fz + 0.004], { r: 0.004 });
    const hx = i === doors - 1 ? dx + dw / 2 - 0.06 : dx - dw / 2 + 0.06;
    k.box(0.025, 0.12, 0.03, m.plasticBlack, [hx, y + h * 0.55, fz + 0.02], { r: 0.006 });
    for (const hy of [y + 0.15, y + h - 0.15]) {
      const hingeX = i === doors - 1 ? dx - dw / 2 + 0.015 : dx + dw / 2 - 0.015;
      k.cyl(0.008, 0.06, m.brushed, [hingeX, hy, fz + 0.012], { seg: 8 });
    }
    for (let j = 0; j < 4; j++) k.box(dw * 0.5, 0.01, 0.012, m.machineDark, [dx, y + 0.12 + j * 0.035, fz + 0.012], { shadow: false });
  }
  if (label) k.plane(Math.min(0.3, w * 0.5), Math.min(0.075, w * 0.125), new THREE.MeshStandardMaterial({ map: plateTexture(label), roughness: 0.5 }), [x, y + h - 0.12, fz + 0.012]);
}

/** Vertical pressure vessel with dished heads on three legs. pos = floor centre. */
export function verticalTank(k: Kit, pos: V3, r: number, h: number, mat?: THREE.Material): void {
  const paint = mat ?? k.m.machineGrey;
  const [x, y, z] = pos;
  const legH = 0.25;
  const head = r * 0.35;
  const prof: [number, number][] = [];
  const seg = 8;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * (Math.PI / 2);
    prof.push([Math.sin(a) * r * 0.999 + 0.0005, legH + head - Math.cos(a) * head]);
  }
  prof.push([r, legH + h - head]);
  for (let i = 1; i <= seg; i++) {
    const a = (i / seg) * (Math.PI / 2);
    prof.push([Math.cos(a) * r + 0.0005, legH + h - head + Math.sin(a) * head]);
  }
  k.lathe(prof, paint, [x, y, z], { seg: 32 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
    k.box(0.05, legH + head * 0.8, 0.05, paint, [x + Math.cos(a) * r * 0.75, y + (legH + head * 0.8) / 2, z + Math.sin(a) * r * 0.75]);
    k.box(0.12, 0.01, 0.12, paint, [x + Math.cos(a) * r * 0.75, y + 0.005, z + Math.sin(a) * r * 0.75]);
  }
  // girth weld seams
  k.torus(r + 0.002, 0.004, paint, [x, y + legH + h * 0.5, z], { rot: [Math.PI / 2, 0, 0], seg: 40 });
}

/** Pressure gauge facing +Z. */
export function gauge(k: Kit, pos: V3, r = 0.05): void {
  const m = k.m;
  k.cyl(r, 0.03, m.brushed, [pos[0], pos[1], pos[2] + 0.015], { axis: 'z', seg: 20 });
  k.cyl(r * 0.88, 0.004, m.machineWhite, [pos[0], pos[1], pos[2] + 0.031], { axis: 'z', seg: 20, shadow: false });
  k.box(0.004, r * 0.7, 0.003, m.signalRed, [pos[0] + r * 0.15, pos[1] + r * 0.2, pos[2] + 0.034], { rot: [0, 0, -0.7], shadow: false });
  k.cyl(r * 0.25, 0.06, m.brass, [pos[0], pos[1] - r - 0.03, pos[2] + 0.015], { seg: 8 });
}

/** Quarter-turn ball valve on a horizontal pipe along x at pos. */
export function ballValve(k: Kit, pos: V3, r = 0.03, handle?: THREE.Material): void {
  const m = k.m;
  k.box(r * 2.6, r * 2.2, r * 2.2, m.brass, pos, { r: r * 0.3 });
  k.cyl(r * 0.3, r * 1.2, m.brushed, [pos[0], pos[1] + r * 1.6, pos[2]], { seg: 8 });
  k.box(r * 4, r * 0.4, r * 0.8, handle ?? m.signalRed, [pos[0] + r * 1.6, pos[1] + r * 2.2, pos[2]], { r: r * 0.15 });
}

/** Ventilation louvre block facing +Z (angled blades). */
export function louvre(k: Kit, pos: V3, w: number, h: number, mat?: THREE.Material): void {
  const m = k.m;
  const blade = mat ?? m.machineDark;
  k.box(w, h, 0.01, m.plasticBlack, [pos[0], pos[1], pos[2]], { shadow: false });
  const n = Math.max(3, Math.round(h / 0.04));
  for (let i = 0; i < n; i++) {
    const y = pos[1] - h / 2 + (i + 0.5) * (h / n);
    k.box(w * 0.96, 0.006, (h / n) * 1.2, blade, [pos[0], y, pos[2] + 0.012], { rot: [-0.7, 0, 0], shadow: false });
  }
}

/** Levelling feet under a machine base (threaded pad). */
export function levelFeet(k: Kit, pts: [number, number][], h = 0.06): void {
  const m = k.m;
  for (const [x, z] of pts) {
    k.cyl(0.05, 0.02, m.plasticBlack, [x, 0.01, z], { seg: 12 });
    k.cyl(0.014, h, m.brushed, [x, 0.02 + h / 2, z], { seg: 8 });
    k.cyl(0.025, 0.018, m.brushed, [x, 0.03, z], { seg: 6 });
  }
}

/** Machine nameplate facing +Z. */
const stickerMats = new Map<StickerKind, THREE.MeshStandardMaterial>();
/** Safety / compliance sticker (shared material per kind, decal offset). `rotY` turns the plane to face ±x/−z. */
export function sticker(k: Kit, kind: StickerKind, pos: V3, size = 0.12, rotY = 0): void {
  let mat = stickerMats.get(kind);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ map: stickerTexture(kind), roughness: 0.4, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    mat.userData = { shared: true };
    stickerMats.set(kind, mat);
  }
  k.plane(size, size, mat, pos, { rot: [0, rotY, 0] });
}

export function nameplate(k: Kit, text: string, pos: V3, w = 0.32): void {
  const mat = new THREE.MeshStandardMaterial({ map: plateTexture(text), roughness: 0.45, metalness: 0.2 });
  mat.userData = { shared: false };
  k.plane(w, w / 4, mat, pos);
}

// ─────────────────────────── logistics props ───────────────────────────

/** EUR pallet 1.2 × 0.8 × 0.144 m, long side along x. pos = floor centre. */
export function euroPallet(k: Kit, pos: V3, rotY = 0): void {
  const m = k.m;
  const p = k.plain('pallet', pos, [0, rotY, 0]);
  const L = 1.2;
  const W = 0.8;
  for (const zz of [-0.35, 0, 0.35]) {
    p.box(L, 0.022, 0.1, m.wood, [0, 0.011, zz], { shadow: true });
    for (const xx of [-0.525, 0, 0.525]) p.box(0.15, 0.078, zz === 0 ? 0.145 : 0.1, m.wood, [xx, 0.061, zz]);
  }
  for (const xx of [-0.525, 0, 0.525]) p.box(0.15, 0.022, W, m.wood, [xx, 0.111, 0]);
  const boards = [-0.355, -0.24, -0.12, 0, 0.12, 0.24, 0.355];
  boards.forEach((zz, i) => p.box(L, 0.022, i === 0 || i === 6 ? 0.145 : 0.1, m.wood, [0, 0.133, zz]));
}

/** Corrugated carton (with a tape strip). pos = bottom centre. */
export function carton(k: Kit, pos: V3, size: V3): void {
  const m = k.m;
  const [w, h, d] = size;
  k.box(w, h, d, m.cardboard, [pos[0], pos[1] + h / 2, pos[2]], { r: 0.006 });
  k.box(0.05, 0.002, d + 0.002, m.toteGrey, [pos[0], pos[1] + h + 0.001, pos[2]], { shadow: false });
}

// ─────────────────────────── guarding ───────────────────────────

export interface FenceOpts {
  height?: number;
  postSpacing?: number;
  /** solid sheet height at the bottom (welding cells use ~1.2 m blackout sheet) */
  solid?: number;
  /** gap list along the run: [from, to] distances (m) left open */
  gaps?: [number, number][];
}

/** Machine-guard fence run from a → b (plan coordinates, local frame). Yellow posts, black mesh. */
export function fenceRun(k: Kit, a: [number, number], b: [number, number], o: FenceOpts = {}): void {
  const m = k.m;
  const H = o.height ?? 2.2;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ux = (b[0] - a[0]) / len;
  const uz = (b[1] - a[1]) / len;
  const yaw = Math.atan2(-uz, ux);
  const spacing = o.postSpacing ?? 1.4;
  const n = Math.max(1, Math.round(len / spacing));
  const step = len / n;
  const solid = o.solid ?? 0.2;
  const inGap = (d: number) => (o.gaps ?? []).some(([g0, g1]) => d > g0 && d < g1);
  for (let i = 0; i <= n; i++) {
    const d = i * step;
    const px = a[0] + ux * d;
    const pz = a[1] + uz * d;
    k.box(0.06, H, 0.06, m.safetyYellow, [px, H / 2, pz], { rot: [0, yaw, 0], r: 0.006 });
    k.box(0.14, 0.008, 0.14, m.safetyYellow, [px, 0.004, pz], { rot: [0, yaw, 0] });
    if (i === n) break;
    const mid = d + step / 2;
    if (inGap(mid)) continue;
    const cx = a[0] + ux * mid;
    const cz = a[1] + uz * mid;
    const pw = step - 0.08;
    k.box(pw, solid, 0.004, m.machineDark, [cx, 0.08 + solid / 2, cz], { rot: [0, yaw, 0] });
    const meshH = H - 0.16 - solid - 0.06;
    k.box(pw, meshH, 0.003, m.meshGuard, [cx, 0.08 + solid + meshH / 2 + 0.03, cz], { rot: [0, yaw, 0], shadow: false });
    // panel frame
    for (const fy of [0.08 + solid + 0.015, H - 0.07]) k.box(pw, 0.025, 0.025, m.machineDark, [cx, fy, cz], { rot: [0, yaw, 0] });
  }
}
