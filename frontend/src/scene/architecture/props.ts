/**
 * Zone props (benches, racking, pallets, cabinets, overhead services…). Placement is expressed
 * relative to zone bounds and filtered against asset footprints and the navigation corridor, so
 * nothing blocks a route or intersects a machine. Props are not machines (ASSET_REGISTRY §3).
 */
import * as THREE from 'three';
import type { Asset, FactoryLayout, Rect, Zone } from '@/types/contracts';
import type { MaterialLibrary } from '../materials/library';
import { rackLabelTexture } from '../materials/canvasText';
import { seededRandom } from '../materials/textures';
import { Kit, type V3 } from '../models/kit';
import { cabinet, carton, euroPallet, gauge } from '../models/parts';
import { mergeStatic } from '../models/merge';
import { assetFootprintRect, pointInRect } from '../utils/coords';

interface Ctx {
  k: Kit;
  m: MaterialLibrary;
  layout: FactoryLayout;
  assets: Asset[];
  blocked: Rect[];
  nav: [number, number, number, number][];
  rnd: () => number;
}

function segDist(px: number, pz: number, s: [number, number, number, number]): number {
  const [ax, az, bx, bz] = s;
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Is the plan rectangle centred at (x,z) with half sizes (hw,hd) clear of machines and routes? */
function free(c: Ctx, x: number, z: number, hw: number, hd: number, navClear = 1.3): boolean {
  const r: Rect = [x - hw, z - hd, x + hw, z + hd];
  if (c.blocked.some((b) => !(r[2] < b[0] || r[0] > b[2] || r[3] < b[1] || r[1] > b[3]))) return false;
  const pts: [number, number][] = [];
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) pts.push([r[0] + ((r[2] - r[0]) * i) / 4, r[1] + ((r[3] - r[1]) * j) / 4]);
  return !c.nav.some((s) => pts.some(([px, pz]) => segDist(px, pz, s) < navClear));
}

function place(c: Ctx, x: number, z: number, yaw: number, hw: number, hd: number, fn: (k: Kit) => void, navClear?: number): boolean {
  const swap = Math.abs(Math.sin(yaw)) > 0.7;
  if (!free(c, x, z, swap ? hd : hw, swap ? hw : hd, navClear)) return false;
  fn(c.k.plain('prop', [x, 0, z], [0, yaw, 0]));
  return true;
}

// ─────────────────────────── prop builders (local frame, front = +Z) ───────────────────────────

function workbench(k: Kit, vise = true, pegboard = false): void {
  const m = k.m;
  k.box(2.0, 0.05, 0.8, m.wood, [0, 0.9, 0], { r: 0.008 });
  for (const x of [-0.95, 0.95]) for (const z of [-0.35, 0.35]) k.box(0.05, 0.875, 0.05, m.machineBlueGrey, [x, 0.4375, z]);
  k.box(1.9, 0.04, 0.04, m.machineBlueGrey, [0, 0.15, -0.35]);
  k.box(1.9, 0.02, 0.7, m.machineBlueGrey, [0, 0.15, 0]);
  k.box(0.55, 0.65, 0.7, m.machineBlueGrey, [0.65, 0.5, 0], { r: 0.008 });
  for (let i = 0; i < 4; i++) {
    k.box(0.5, 0.005, 0.01, m.machineDark, [0.65, 0.3 + i * 0.15, 0.355], { shadow: false });
    k.box(0.12, 0.015, 0.02, m.brushed, [0.65, 0.36 + i * 0.15, 0.36]);
  }
  if (vise) {
    k.box(0.22, 0.12, 0.14, m.machineBlueGrey, [-0.7, 0.985, 0.3], { r: 0.01 });
    k.box(0.04, 0.07, 0.16, m.brushed, [-0.78, 1.07, 0.3]);
    k.box(0.04, 0.07, 0.16, m.brushed, [-0.62, 1.07, 0.3]);
    k.cyl(0.008, 0.25, m.brushed, [-0.7, 0.98, 0.43], { axis: 'x', seg: 6 });
  }
  k.box(0.3, 0.1, 0.2, m.signalRed, [-0.1, 0.975, -0.1], { r: 0.01 });
  k.cyl(0.04, 0.3, m.aluminium, [0.2, 0.96, 0.05], { axis: 'x', seg: 12 });
  if (pegboard) {
    k.box(1.9, 0.9, 0.02, m.machineGrey, [0, 1.55, -0.39]);
    for (const x of [-0.75, -0.45, -0.15, 0.2, 0.5, 0.8]) {
      k.box(0.03, 0.22 + ((x * 10) % 3) * 0.04, 0.02, x > 0.3 ? m.signalRed : m.brushed, [x, 1.6, -0.36], { shadow: false });
    }
    k.box(1.9, 0.04, 0.03, m.machineDark, [0, 2.0, -0.37]);
  }
}

function toolCabinet(k: Kit): void {
  const m = k.m;
  k.box(1.05, 0.95, 0.5, m.cabinetRed, [0, 0.55, 0], { r: 0.012 });
  for (let i = 0; i < 7; i++) {
    const y = 0.15 + i * 0.12 + 0.06;
    k.box(1.0, 0.006, 0.01, m.machineDark, [0, y + 0.05, 0.252], { shadow: false });
    k.box(0.7, 0.012, 0.02, m.brushed, [0, y, 0.26], { shadow: false });
  }
  k.box(1.07, 0.03, 0.52, m.plasticBlack, [0, 1.035, 0]);
  for (const x of [-0.45, 0.45]) for (const z of [-0.18, 0.18]) k.cyl(0.04, 0.04, m.plasticBlack, [x, 0.04, z], { axis: 'x', seg: 10 });
  k.box(0.04, 0.04, 0.4, m.brushed, [0.56, 0.95, 0]);
}

function shelving(k: Kit, len = 2.0, h = 2.1, d = 0.5): void {
  const m = k.m;
  const n = Math.max(1, Math.round(len / 1.0));
  for (let i = 0; i <= n; i++) for (const z of [-d / 2, d / 2]) k.box(0.04, h, 0.04, m.galvanised, [-len / 2 + (len * i) / n, h / 2, z]);
  for (let s = 0; s < 5; s++) {
    const y = 0.12 + s * ((h - 0.2) / 4);
    k.box(len, 0.025, d, m.galvanised, [0, y, 0]);
    if (s < 4) {
      for (let b = 0; b < n * 3; b++) {
        const x = -len / 2 + 0.17 + b * ((len - 0.2) / (n * 3));
        k.box(0.28, 0.16, 0.4, b % 4 === 0 ? m.toteGrey : m.toteBlue, [x, y + 0.093, 0], { r: 0.006 });
      }
    }
  }
}

function drum(k: Kit, x: number, z: number, mat: THREE.Material): void {
  k.cyl(0.29, 0.88, mat, [x, 0.44, z], { seg: 20 });
  for (const y of [0.3, 0.6]) k.torus(0.292, 0.012, mat, [x, y, z], { rot: [Math.PI / 2, 0, 0], seg: 20 });
  k.cyl(0.04, 0.02, k.m.machineDark, [x + 0.15, 0.89, z], { seg: 8 });
}

function fireExtinguisher(k: Kit): void {
  const m = k.m;
  k.box(0.3, 0.02, 0.3, m.fireRed, [0, 0.01, 0]);
  k.box(0.05, 1.4, 0.05, m.fireRed, [0, 0.7, -0.1]);
  k.cyl(0.08, 0.5, m.fireRed, [0, 0.35, 0.02], { seg: 16 });
  k.sphere(0.08, m.fireRed, [0, 0.6, 0.02], { seg: 12, thetaLength: Math.PI / 2 });
  k.box(0.04, 0.08, 0.05, m.plasticBlack, [0, 0.68, 0.02]);
  k.tube([[0.03, 0.68, 0.06], [0.08, 0.55, 0.1], [0.07, 0.35, 0.1]], 0.01, m.plasticBlack);
  k.box(0.28, 0.28, 0.01, m.fireRed, [0, 1.25, -0.07]);
  k.box(0.2, 0.2, 0.012, m.machineWhite, [0, 1.25, -0.065], { shadow: false });
}

function stretchLoad(k: Kit, h: number): void {
  euroPallet(k, [0, 0, 0]);
  k.box(1.18, h, 0.78, k.m.cardboard, [0, 0.144 + h / 2, 0], { r: 0.01 });
  k.box(1.22, h * 0.92, 0.82, k.m.stretchWrap, [0, 0.144 + h * 0.46 + 0.02, 0], { r: 0.03, shadow: false });
}

function graniteTable(k: Kit, w = 1.2, d = 0.8): void {
  const m = k.m;
  for (const x of [-w / 2 + 0.1, w / 2 - 0.1]) for (const z of [-d / 2 + 0.1, d / 2 - 0.1]) k.box(0.06, 0.7, 0.06, m.machineDark, [x, 0.35, z]);
  k.box(w - 0.1, 0.05, d - 0.1, m.machineDark, [0, 0.25, 0]);
  k.box(w, 0.18, d, m.granite, [0, 0.79, 0], { r: 0.006 });
  k.box(0.12, 0.35, 0.1, m.machineGrey, [w / 2 - 0.25, 1.06, 0], { r: 0.01 });
  k.cyl(0.015, 0.35, m.chrome, [w / 2 - 0.25, 1.1, 0.07], { seg: 8 });
  k.box(0.15, 0.06, 0.08, m.aluminium, [-0.2, 0.91, 0.05]);
}

function desk(k: Kit, monitors = 2): void {
  const m = k.m;
  k.box(1.6, 0.03, 0.75, m.machineWhite, [0, 0.74, 0]);
  for (const x of [-0.75, 0.75]) k.box(0.05, 0.72, 0.65, m.machineGrey, [x, 0.36, 0]);
  for (let i = 0; i < monitors; i++) {
    const x = (i - (monitors - 1) / 2) * 0.6;
    k.box(0.04, 0.3, 0.04, m.plasticBlack, [x, 0.9, -0.22]);
    k.box(0.56, 0.34, 0.03, m.plasticBlack, [x, 1.12, -0.2], { r: 0.008 });
    k.box(0.52, 0.3, 0.005, m.screenOff, [x, 1.12, -0.183], { shadow: false });
  }
  k.box(0.45, 0.015, 0.15, m.plasticBlack, [0, 0.76, 0.1]);
  k.box(0.5, 0.45, 0.5, m.plasticBlack, [0.2, 0.5, 0.75], { r: 0.04 });
}

function trolley(k: Kit): void {
  const m = k.m;
  for (const y of [0.25, 0.85]) k.box(1.0, 0.03, 0.6, m.machineBlueGrey, [0, y, 0], { r: 0.006 });
  for (const x of [-0.47, 0.47]) for (const z of [-0.27, 0.27]) {
    k.box(0.03, 0.85, 0.03, m.machineBlueGrey, [x, 0.5, z]);
    k.cyl(0.06, 0.04, m.plasticBlack, [x, 0.07, z], { axis: 'x', seg: 12 });
  }
  k.cyl(0.015, 0.6, m.brushed, [0.55, 1.0, 0], { axis: 'z', seg: 8 });
  for (const x of [-0.25, 0.0, 0.25]) k.box(0.2, 0.12, 0.2, m.aluminium, [x, 0.93, 0], { r: 0.01 });
}

function gasCage(k: Kit): void {
  const m = k.m;
  k.box(1.6, 0.05, 0.7, m.galvanised, [0, 0.025, 0]);
  for (const x of [-0.78, 0.78]) for (const z of [-0.33, 0.33]) k.box(0.04, 1.8, 0.04, m.galvanised, [x, 0.9, z]);
  k.box(1.6, 1.6, 0.003, m.meshGuard, [0, 0.95, -0.34], { shadow: false });
  for (let i = 0; i < 6; i++) {
    const x = -0.62 + i * 0.25;
    const mat = i % 2 ? m.machineGreen : m.machineDark;
    k.cyl(0.11, 1.35, mat, [x, 0.725, 0.0], { seg: 14 });
    k.sphere(0.11, mat, [x, 1.4, 0], { seg: 10, thetaLength: Math.PI / 2 });
    k.cyl(0.03, 0.1, m.brass, [x, 1.53, 0], { seg: 8 });
  }
  k.box(1.6, 0.04, 0.04, m.safetyYellow, [0, 1.2, 0.33]);
}

function weldTable(k: Kit): void {
  const m = k.m;
  k.box(2.0, 0.12, 1.0, m.castIron, [0, 0.85, 0]);
  for (let x = -0.9; x <= 0.91; x += 0.1) k.cyl(0.014, 0.005, m.plasticBlack, [x, 0.913, 0.25], { seg: 6, shadow: false });
  for (const x of [-0.9, 0.9]) for (const z of [-0.4, 0.4]) k.box(0.1, 0.8, 0.1, m.castIron, [x, 0.4, z]);
  k.box(0.6, 0.05, 0.3, m.structuralSteel, [0.2, 0.94, -0.1]);
  for (const x of [-0.6, 0.6]) k.box(0.12, 0.12, 0.08, m.safetyYellow, [x, 0.97, 0.2]);
}

function mat(k: Kit, w: number, d: number): void {
  k.box(w, 0.015, d, k.m.rubber, [0, 0.0075, 0], { shadow: false });
}

/** Pallet racking run along local X: `bays` bays of 2.7 m, depth per side 1.1 m (double = back-to-back). */
function palletRack(k: Kit, bays: number, double: boolean, label: string, rnd: () => number): number {
  const m = k.m;
  const bayW = 2.7;
  const len = bays * bayW;
  const depth = 1.1;
  const sides = double ? [-1, 1] : [0];
  const levels = [0.0, 1.7, 3.4, 5.1];
  const H = 6.0;
  for (const s of sides) {
    const zc = s * (depth / 2 + 0.1);
    for (let i = 0; i <= bays; i++) {
      const x = -len / 2 + i * bayW;
      for (const dz of [-depth / 2, depth / 2]) k.box(0.09, H, 0.07, m.rackBlue, [x, H / 2, zc + dz]);
      for (let y = 0.4; y < H; y += 0.6) k.box(0.04, 0.03, depth, m.rackBlue, [x, y, zc], { shadow: false });
      k.box(0.14, 0.4, depth + 0.2, m.safetyYellow, [x, 0.2, zc], { shadow: false });
    }
    for (let b = 0; b < bays; b++) {
      const x = -len / 2 + (b + 0.5) * bayW;
      for (const ly of levels) {
        if (ly > 0) for (const dz of [-depth / 2, depth / 2]) k.box(bayW - 0.1, 0.12, 0.05, m.rackOrange, [x, ly, zc + dz]);
        if (ly > 0) k.box(bayW - 0.1, 0.03, depth - 0.05, m.galvanised, [x, ly + 0.075, zc], { shadow: false });
        const base = ly > 0 ? ly + 0.09 : 0.0;
        for (const px of [-0.68, 0.68]) {
          const r = rnd();
          if (r < 0.18) continue;
          const pk = k.plain('load', [x + px, base, zc], [0, Math.PI / 2, 0]);
          euroPallet(pk, [0, 0, 0]);
          const h = 0.5 + rnd() * 0.75;
          if (r < 0.55) {
            pk.box(0.78, h, 1.18, m.cardboard, [0, 0.144 + h / 2, 0], { r: 0.008 });
            pk.box(0.82, h * 0.9, 1.22, m.stretchWrap, [0, 0.144 + h * 0.45 + 0.02, 0], { shadow: false });
          } else {
            for (const cx of [-0.2, 0.2]) for (const cz of [-0.3, 0.3]) carton(pk, [cx, 0.144, cz], [0.38, h * 0.5, 0.56]);
            if (r > 0.8) for (const cz of [-0.3, 0.3]) carton(pk, [0, 0.144 + h * 0.5, cz], [0.78, h * 0.4, 0.56]);
          }
        }
      }
    }
  }
  // end-of-run label board + upright protector
  const lab = new THREE.MeshStandardMaterial({ map: rackLabelTexture(label, 'SPARE PARTS'), roughness: 0.5 });
  lab.userData = { shared: true };
  const span = double ? depth * 2 + 0.2 : depth;
  const ex = -len / 2 - 0.08;
  k.box(0.04, 0.62, Math.min(1.2, span), m.machineDark, [ex, 2.6, 0]);
  k.plane(1.1, 0.55, lab, [ex - 0.025, 2.6, 0], { rot: [0, -Math.PI / 2, 0] });
  k.box(0.3, 0.5, span + 0.1, m.safetyYellow, [ex - 0.15, 0.25, 0], { r: 0.02 });
  return len;
}

function mccPanels(k: Kit, n: number): void {
  for (let i = 0; i < n; i++) {
    const p = k.plain('mcc', [(i - (n - 1) / 2) * 0.82, 0, 0]);
    cabinet(p, [0, 0.1, 0], 0.8, 2.0, 0.5, k.m.machineGrey, i === 0 ? 'MCC-01 INCOMER' : `MCC-01 F${i}`);
  }
  k.box(n * 0.82, 0.1, 0.5, k.m.machineDark, [0, 0.05, 0]);
  k.box(n * 0.82 + 0.4, 0.04, 0.3, k.m.galvanised, [0, 3.2, -0.1]);
  k.box(n * 0.82, 0.8, 0.15, k.m.plasticBlack, [0, 2.5, -0.15], { shadow: false });
  k.box(1.0, 0.01, 0.8, k.m.rubber, [0, 0.005, 0.9], { shadow: false });
}

// ─────────────────────────── per-zone layouts ───────────────────────────

function zoneProps(c: Ctx, zone: Zone): void {
  const [x0, z0, x1, z1] = zone.bounds;
  const W = x1 - x0;
  const D = z1 - z0;
  const m = c.m;
  const X = (t: number) => x0 + W * t;
  const Z = (t: number) => z0 + D * t;
  switch (zone.id) {
    case 'MACHINING_HALL': {
      for (const t of [0.12, 0.3, 0.55, 0.78]) place(c, X(t), z0 + 1.1, 0, 1.0, 0.45, (k) => workbench(k, true, true));
      for (const t of [0.2, 0.65]) place(c, X(t), z0 + 2.6, 0, 0.55, 0.3, (k) => toolCabinet(k));
      // bar-stock cantilever rack along the west wall
      place(c, x0 + 1.0, Z(0.62), Math.PI / 2, 2.2, 0.6, (k) => {
        for (const x of [-1.8, 0, 1.8]) {
          k.box(0.15, 2.4, 0.15, m.rackBlue, [x, 1.2, -0.4]);
          for (const y of [0.5, 1.1, 1.7, 2.3]) k.box(0.08, 0.08, 0.8, m.rackBlue, [x, y, 0], { rot: [0.05, 0, 0] });
        }
        for (const y of [0.6, 1.2, 1.8]) for (let i = 0; i < 7; i++) k.cyl(0.03 + (i % 3) * 0.01, 4.2, i % 2 ? m.aluminium : m.castIron, [0, y + 0.03, -0.25 + i * 0.08], { axis: 'x', seg: 10 });
      });
      for (const [tx, tz] of [[0.06, 0.18], [0.09, 0.18], [0.06, 0.24]] as [number, number][]) place(c, X(tx), Z(tz), 0, 0.3, 0.3, (k) => drum(k, 0, 0, m.pipeBlue), 0.8);
      place(c, X(0.08), Z(0.3), 0, 0.3, 0.3, (k) => drum(k, 0, 0, m.machineDark), 0.8);
      // chip skips + trolleys near machines
      for (const a of c.assets.filter((as) => as.zoneId === zone.id)) {
        const sx = a.position.x + a.footprint.width / 2 + 1.4;
        place(c, sx, a.position.z + 0.6, Math.PI / 2, 0.5, 0.3, (k) => trolley(k), 0.9);
        place(c, a.position.x, a.position.z + a.footprint.depth / 2 + 0.75, 0, 0.9, 0.35, (k) => mat(k, 1.8, 0.7), 0.0);
      }
      place(c, X(0.75), Z(0.75), 0, 1.0, 0.45, (k) => workbench(k, true, false));
      place(c, X(0.9), Z(0.75), 0, 0.6, 0.6, (k) => {
        k.box(1.2, 0.9, 1.0, m.machineBlueGrey, [0, 0.55, 0], { r: 0.02 });
        k.box(1.1, 0.08, 0.9, m.machineDark, [0, 0.06, 0]);
      });
      break;
    }
    case 'ASSEMBLY_HALL': {
      for (let x = X(0.35); x < X(0.85); x += 3.2) {
        place(c, x, -11.4, 0, 1.0, 0.45, (k) => workbench(k, false, false), 1.0);
        place(c, x, -13.2, 0, 0.6, 0.35, (k) => shelving(k, 1.2, 1.6, 0.6), 1.0);
      }
      for (const t of [0.6, 0.72, 0.84]) place(c, X(t), z0 + 2.0, 0, 0.6, 0.4, (k) => stretchLoad(k, 0.9));
      for (const t of [0.3, 0.42]) place(c, X(t), z0 + 1.0, 0, 0.6, 0.4, (k) => euroPallet(k, [0, 0, 0]));
      for (const t of [0.2, 0.9]) place(c, X(t), Z(0.62), 0, 0.5, 0.3, (k) => trolley(k));
      break;
    }
    case 'WELDING_FABRICATION': {
      place(c, x1 - 1.2, Z(0.85), Math.PI / 2, 0.8, 0.35, (k) => gasCage(k));
      place(c, X(0.2), z0 + 2.0, 0, 1.0, 0.5, (k) => weldTable(k));
      place(c, X(0.8), z0 + 2.0, 0, 1.0, 0.5, (k) => weldTable(k));
      place(c, X(0.18), Z(0.8), 0, 0.55, 0.3, (k) => toolCabinet(k));
      break;
    }
    case 'QUALITY_INSPECTION': {
      place(c, X(0.78), Z(0.35), 0, 0.6, 0.4, (k) => graniteTable(k));
      place(c, X(0.78), Z(0.62), 0, 0.6, 0.4, (k) => graniteTable(k));
      place(c, X(0.18), Z(0.75), Math.PI / 2, 0.8, 0.4, (k) => desk(k, 2));
      for (const t of [0.6, 0.72, 0.84]) place(c, X(t), z1 - 0.5, Math.PI, 0.45, 0.25, (k) => cabinet(k, [0, 0, 0], 0.9, 1.9, 0.45, m.machineWhite));
      place(c, X(0.15), Z(0.35), 0, 0.5, 0.3, (k) => {
        k.box(0.9, 0.85, 0.6, m.machineWhite, [0, 0.425, 0], { r: 0.01 });
        const g = k.plain('g', [0.3, 0.95, 0.3]);
        gauge(g, [0, 0, 0], 0.04);
      });
      break;
    }
    case 'MAINTENANCE_WORKSHOP': {
      for (const t of [0.3, 0.55, 0.8]) place(c, x0 + 0.7, Z(t), Math.PI / 2, 1.0, 0.45, (k) => workbench(k, true, true), 1.0);
      for (const t of [0.6, 0.75, 0.9]) place(c, X(t), z1 - 0.6, Math.PI, 0.55, 0.3, (k) => toolCabinet(k), 1.0);
      place(c, x1 - 0.6, Z(0.55), -Math.PI / 2, 1.0, 0.3, (k) => shelving(k, 2.0, 2.1, 0.5), 1.0);
      place(c, x1 - 0.6, Z(0.75), -Math.PI / 2, 1.0, 0.3, (k) => shelving(k, 2.0, 2.1, 0.5), 1.0);
      place(c, X(0.68), Z(0.5), 0, 1.0, 0.45, (k) => workbench(k, true, false), 1.0);
      place(c, X(0.3), z1 - 1.0, 0, 0.6, 0.4, (k) => {
        euroPallet(k, [0, 0, 0]);
        k.box(0.5, 0.35, 0.4, m.machineBlueGrey, [-0.2, 0.32, 0], { r: 0.02 });
        k.cyl(0.12, 0.4, m.machineBlueGrey, [0.3, 0.3, 0], { axis: 'x', seg: 18 });
      });
      break;
    }
    case 'SPARE_PARTS_WAREHOUSE': {
      const runs: { x: number; double: boolean; label: string }[] = [
        { x: x0 + 1.4, double: false, label: 'WH-A' },
        { x: X(0.22), double: true, label: 'WH-B' },
        { x: X(0.4), double: false, label: 'WH-C' },
        { x: X(0.73), double: true, label: 'WH-D' },
      ];
      const bays = Math.max(1, Math.floor((D - 5) / 2.7));
      for (const r of runs) {
        const half = (r.double ? 1.3 : 0.65);
        const zc = z0 + 4.0 + (bays * 2.7) / 2;
        if (!free(c, r.x, zc, half, (bays * 2.7) / 2, 0.4)) continue;
        const g = c.k.plain(`rack:${r.label}`, [r.x, 0, zc], [0, -Math.PI / 2, 0]);
        palletRack(g, bays, r.double, r.label, c.rnd);
      }
      place(c, x1 - 0.6, Z(0.5), -Math.PI / 2, 1.0, 0.3, (k) => shelving(k, 2.0, 2.1, 0.5), 0.5);
      place(c, x1 - 0.6, Z(0.7), -Math.PI / 2, 1.0, 0.3, (k) => shelving(k, 2.0, 2.1, 0.5), 0.5);
      break;
    }
    case 'PACKAGING_DISPATCH': {
      for (const [tx, tz] of [[0.1, 0.78], [0.1, 0.9], [0.16, 0.9], [0.84, 0.78], [0.9, 0.9], [0.84, 0.9]] as [number, number][]) {
        place(c, X(tx), Z(tz), 0, 0.62, 0.42, (k) => stretchLoad(k, 1.0 + ((tx * 31 + tz * 7) % 0.5)), 0.6);
      }
      place(c, x1 - 1.2, Z(0.22), 0, 0.6, 0.42, (k) => {
        for (let i = 0; i < 12; i++) euroPallet(k, [0, i * 0.144, 0]);
      });
      for (const t of [0.12, 0.22]) {
        place(c, X(0.08), Z(t + 0.1), 0, 0.6, 0.42, (k) => {
          euroPallet(k, [0, 0, 0]);
          for (let l = 0; l < 3; l++) for (const cx of [-0.3, 0.3]) for (const cz of [-0.2, 0.2]) carton(k, [cx, 0.144 + l * 0.3, cz], [0.58, 0.3, 0.38]);
        });
      }
      place(c, X(0.32), Z(0.85), 0, 0.35, 0.8, (k) => {
        k.box(0.55, 0.12, 1.15, m.signalRed, [0, 0.1, -0.15], { r: 0.02 });
        k.cyl(0.08, 0.1, m.plasticBlack, [0, 0.08, 0.35], { axis: 'x', seg: 14 });
        k.cyl(0.02, 1.0, m.signalRed, [0, 0.6, 0.5], { rot: [0.25, 0, 0], seg: 8 });
        k.box(0.3, 0.05, 0.05, m.plasticBlack, [0, 1.08, 0.62]);
      });
      break;
    }
    case 'UTILITIES_BUILDING': {
      place(c, X(0.3), z0 + 0.7, 0, 2.2, 0.35, (k) => mccPanels(k, 5), 0.6);
      break;
    }
    default:
      break;
  }
}

/** Fire points along walls that border circulation zones (generic, from layout). */
function firePoints(c: Ctx): void {
  const aisles = c.layout.zones.filter((z) => z.zoneType === 'CIRCULATION');
  for (const a of aisles) {
    const [x0, z0, x1, z1] = a.bounds;
    for (let x = x0 + 4; x < x1 - 2; x += 16) {
      const ok = (z: number) => !c.layout.walls.interior.some((w) => w.openings.some((o) => {
        const along = x - w.from[0];
        return Math.abs(w.from[1] - z) < 0.3 && Math.abs(w.to[1] - z) < 0.3 && along > o.from - 1.2 && along < o.to + 1.2;
      }));
      if (ok(z0)) place(c, x, z0 + 0.3, 0, 0.15, 0.15, (k) => fireExtinguisher(k), 0.0);
      if (ok(z1)) place(c, x + 8, z1 - 0.3, Math.PI, 0.15, 0.15, (k) => fireExtinguisher(k), 0.0);
    }
  }
}

/** Overhead services: compressed-air header with drops, cable ladder, spiral ventilation duct. */
function services(c: Ctx): void {
  const m = c.m;
  const k = c.k;
  const main = c.layout.buildings.find((b) => b.eaveHeight > 8);
  if (!main) return;
  const [x0, z0, x1] = main.footprint;
  const hz = z0 + 3.5;
  const hy = 7.2;
  // air header + water main + cable ladder along the north wall
  k.cyl(0.06, x1 - x0 - 1, m.pipeBlue, [(x0 + x1) / 2, hy, hz], { axis: 'x', seg: 12 });
  k.cyl(0.075, x1 - x0 - 1, m.pipeGreen, [(x0 + x1) / 2, hy + 0.35, hz + 0.3], { axis: 'x', seg: 12 });
  for (let x = x0 + 2; x < x1 - 1; x += 3) {
    k.cyl(0.008, 11 - 1 - hy, m.galvanised, [x, (hy + 10) / 2, hz + 0.15], { seg: 4, shadow: false });
    k.box(0.05, 0.05, 0.8, m.galvanised, [x, hy - 0.08, hz + 0.15], { shadow: false });
  }
  const ty = 8.0;
  const tz = hz + 1.2;
  for (const dz of [-0.3, 0.3]) k.box(x1 - x0 - 1, 0.1, 0.02, m.galvanised, [(x0 + x1) / 2, ty, tz + dz], { shadow: false });
  for (let x = x0 + 0.8; x < x1 - 0.5; x += 0.3) k.box(0.025, 0.02, 0.6, m.galvanised, [x, ty - 0.04, tz], { shadow: false });
  k.box(x1 - x0 - 1.2, 0.08, 0.45, m.plasticBlack, [(x0 + x1) / 2, ty + 0.02, tz], { shadow: false });
  // drops to machines inside the main building
  for (const a of c.assets) {
    if (!pointInRect(a.position.x, a.position.z, main.footprint) || a.equipmentType === 'MATERIAL_HANDLING') continue;
    if (a.position.z > 2) continue;
    const bx = a.position.x + a.footprint.width * 0.25;
    const bz = a.position.z - a.footprint.depth / 2 - 0.35;
    const top = Math.max(a.footprint.height + 0.6, 3.2);
    k.tube(
      [
        [bx, hy, hz],
        [bx, hy, bz],
        [bx, top, bz],
        [bx, a.footprint.height * 0.6, bz],
      ],
      0.03,
      m.pipeBlue,
      { poly: true, seg: 40 },
    );
    const g = k.plain('frl', [bx, 1.5, bz + 0.05]);
    gauge(g, [0, 0, 0], 0.035);
    g.box(0.12, 0.2, 0.1, m.machineDark, [0, -0.18, -0.02], { r: 0.01 });
    k.tube(
      [
        [bx + 0.4, ty, tz],
        [bx + 0.4, ty, bz - 0.2],
        [bx + 0.4, a.footprint.height + 0.05, bz - 0.2],
      ],
      0.035,
      m.plasticBlack,
      { poly: true, seg: 30 },
    );
  }
  // spiral duct along the production halls
  const dz = -10;
  const dy = 9.0;
  const dx0 = x0 + 2;
  const dx1 = 28;
  k.cyl(0.45, dx1 - dx0, m.galvanised, [(dx0 + dx1) / 2, dy, dz], { axis: 'x', seg: 24 });
  for (let x = dx0; x <= dx1; x += 3) k.torus(0.455, 0.018, m.galvanised, [x, dy, dz], { rot: [0, Math.PI / 2, 0], seg: 24 });
  for (let x = dx0 + 3; x < dx1; x += 6) {
    k.cyl(0.2, 0.5, m.galvanised, [x, dy - 0.6, dz], { seg: 16 });
    k.cyl(0.32, 0.06, m.machineWhite, [x, dy - 0.87, dz], { seg: 16, r2: 0.36 });
    k.cyl(0.008, 1.2, m.galvanised, [x + 1.5, dy + 0.9, dz], { seg: 4, shadow: false });
  }
}

export function buildProps(layout: FactoryLayout, assets: Asset[], m: MaterialLibrary): THREE.Group {
  const k = Kit.create(m, 'props');
  const nav: Ctx['nav'] = [];
  const byId = new Map(layout.navNodes.map((n) => [n.id, n]));
  for (const e of layout.navEdges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (a && b) nav.push([a.position.x, a.position.z, b.position.x, b.position.z]);
  }
  const c: Ctx = { k, m, layout, assets, blocked: assets.map((a) => assetFootprintRect(a, 0.5)), nav, rnd: seededRandom(20261204) };
  for (const z of layout.zones) zoneProps(c, z);
  firePoints(c);
  services(c);
  mergeStatic(k.group);
  return k.group;
}

export type { V3 };
