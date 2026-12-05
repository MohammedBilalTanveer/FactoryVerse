/**
 * Slant-bed CNC turning centre with 12-station turret and bar feeder. Nominal 4.2 W × 2.2 D × 2.3 H.
 * Bar feeder x −2.1…−0.6, machine body x −0.6…1.7 (front z 0.75), chip conveyor x 1.7…2.1.
 */
import * as THREE from 'three';
import { Kit, polyShape } from './kit';
import { cabinet, hmiPanel, levelFeet, louvre, motor, nameplate, stackLight } from './parts';
import { finalize, osc, type ModelDefinition } from './types';

const NOMINAL = { width: 4.2, depth: 2.2, height: 2.3 };
const ALPHA = Math.atan2(0.55, 1.1); // slant of the front face from vertical

export const cncTurningCentre: ModelDefinition = {
  modelKey: 'cnc_turning_centre',
  label: 'Slant-bed turning centre',
  nominal: NOMINAL,
  build(ctx, m) {
    const k = Kit.create(m, 'lathe');
    const x0 = -0.6;
    const x1 = 1.7;
    const zf = 0.75;
    const zb = -0.85;
    const top = 2.05;
    // side profile (world z,y) → shape x = −z (extrude axis 'x' maps shape-x to −z)
    const prof = polyShape(
      [
        [zb, 0.1],
        [zf, 0.1],
        [zf, 0.95],
        [0.2, top],
        [zb, top],
      ].map(([z, y]) => [-z, y] as [number, number]),
    );
    k.extrude(prof, 0.04, m.machineWhite, [x0 + 0.02, 0, 0], { axis: 'x', bevel: 0.008 });
    k.extrude(prof, 0.04, m.machineWhite, [x1 - 0.02, 0, 0], { axis: 'x', bevel: 0.008 });
    k.boxMM([x0, 0.1, zb], [x1, top, zb + 0.03], m.machineWhite); // back
    k.boxMM([x0, top - 0.03, zb], [x1, top, 0.22], m.machineWhite, { r: 0.01 }); // roof
    k.boxMM([x0, 0.1, zf - 0.03], [x1, 0.95, zf + 0.01], m.machineDark, { r: 0.01 }); // lower front
    k.boxMM([x0 + 0.03, 0.02, zb + 0.05], [x1 - 0.03, 0.1, zf - 0.05], m.machineDark);
    levelFeet(k, [
      [x0 + 0.12, zb + 0.12],
      [x1 - 0.12, zb + 0.12],
      [x0 + 0.12, zf - 0.12],
      [x1 - 0.12, zf - 0.12],
    ]);
    louvre(k, [x0 + 0.35, 0.45, zf + 0.012], 0.4, 0.24);
    nameplate(k, 'SL-400', [x1 - 0.35, 0.8, zf + 0.012], 0.3);

    // slanted front: fixed panels + sliding door with large window (centred on the slant)
    const L = Math.hypot(0.55, 1.1);
    const sy = (0.95 + top) / 2;
    const sz = (zf + 0.2) / 2;
    const slant = (cx: number, w: number, mat: THREE.Material, dz = 0, opts: { r?: number } = {}) =>
      k.box(w, L, 0.03, mat, [cx, sy, sz + dz], { rot: [-ALPHA, 0, 0], r: opts.r });
    slant(x0 + 0.3, 0.6, m.machineWhite, 0.0, { r: 0.008 });
    slant(x1 - 0.25, 0.5, m.machineWhite, 0.0, { r: 0.008 });
    // door frame with window: build as 4 rails + polycarbonate
    const door = k.plain('door', [0.75, sy, sz + 0.04], [-ALPHA, 0, 0]);
    door.box(1.2, 0.12, 0.035, m.machineWhite, [0, L / 2 - 0.06, 0], { r: 0.008 });
    door.box(1.2, 0.18, 0.035, m.machineWhite, [0, -L / 2 + 0.09, 0], { r: 0.008 });
    door.box(0.12, L, 0.035, m.machineWhite, [-0.54, 0, 0], { r: 0.008 });
    door.box(0.12, L, 0.035, m.machineWhite, [0.54, 0, 0], { r: 0.008 });
    door.box(0.97, L - 0.29, 0.012, m.plasticBlack, [0, -0.03, -0.004]);
    door.box(0.95, L - 0.32, 0.008, m.polycarbonate, [0, -0.03, 0.006]);
    door.cyl(0.014, 0.5, m.brushed, [-0.46, -0.05, 0.07], { seg: 10 });
    for (const dy of [-0.25, 0.15]) door.cyl(0.01, 0.06, m.brushed, [-0.46, dy, 0.04], { axis: 'z', seg: 8 });

    // interior
    k.box(1.6, 0.02, 0.05, m.workLight, [0.6, top - 0.05, -0.2], { shadow: false });
    const spY = 1.42;
    const spZ = 0.0;
    k.boxMM([x0 + 0.04, 0.95, -0.7], [0.05, 1.85, 0.3], m.machineDark, { r: 0.02 }); // headstock
    // slant bed (inclined plate) + way covers
    k.box(2.2, 0.05, 1.0, m.castIron, [0.55, 1.05, -0.3], { rot: [ALPHA * 1.6, 0, 0] });
    for (let i = 0; i < 3; i++) k.box(1.3 - i * 0.2, 0.012, 0.5, m.brushed, [0.95, 1.1 + i * 0.012, -0.45 + i * 0.02], { rot: [ALPHA * 1.6, 0, 0], shadow: false });
    // chuck (rotating)
    const chuck = k.sub('chuck', [0.12, spY, spZ]);
    chuck.cyl(0.19, 0.12, m.castIron, [0, 0, 0], { axis: 'x', seg: 28 });
    chuck.cyl(0.17, 0.04, m.brushed, [0.08, 0, 0], { axis: 'x', seg: 28 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      chuck.box(0.05, 0.09, 0.045, m.brushed, [0.12, Math.cos(a) * 0.1, Math.sin(a) * 0.1], { rot: [a, 0, 0] });
    }
    chuck.cyl(0.045, 0.42, m.aluminium, [0.33, 0, 0], { axis: 'x', seg: 18 });
    // turret on cross slide (indexing)
    const slide = k.sub('slide', [0.95, spY - 0.08, -0.32]);
    slide.box(0.42, 0.3, 0.3, m.machineDark, [0.1, 0, -0.05], { r: 0.02 });
    const turret = slide.sub('turret', [-0.15, 0, 0]);
    turret.cyl(0.22, 0.16, m.machineGrey, [0, 0, 0], { axis: 'x', seg: 12 });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r = 0.24;
      turret.box(0.1, 0.07, 0.06, m.castIron, [-0.02, Math.cos(a) * r, Math.sin(a) * r], { rot: [a, 0, 0], shadow: false });
      if (i % 2 === 0) turret.cyl(0.014, 0.1, m.brushed, [-0.02, Math.cos(a) * (r + 0.06), Math.sin(a) * (r + 0.06)], { rot: [a, 0, 0], seg: 6, shadow: false });
    }
    // tailstock
    k.box(0.22, 0.34, 0.32, m.machineDark, [1.5, spY - 0.06, -0.08], { r: 0.02 });
    k.cyl(0.04, 0.18, m.brushed, [1.32, spY, spZ], { axis: 'x', seg: 14 });
    k.cyl(0.035, 0.06, m.chrome, [1.21, spY, spZ], { axis: 'x', r2: 0.0, seg: 14 });

    // HMI on the right slanted panel
    const hmi = k.plain('hmi', [x1 - 0.25, sy + 0.05, sz + 0.07], [-ALPHA, 0, 0]);
    hmiPanel(hmi, [0, 0, 0], { w: 0.42, h: 0.6, d: 0.08, title: 'CNC-B02  LATHE', variant: 1 });

    // bar feeder
    const bfy = spY;
    k.boxMM([-2.05, bfy - 0.18, -0.16], [-0.66, bfy + 0.12, 0.16], m.machineGrey, { r: 0.015 });
    k.cyl(0.16, 1.39, m.machineGrey, [-1.355, bfy + 0.12, 0], { axis: 'x', seg: 24, thetaStart: Math.PI, thetaLength: Math.PI });
    k.cyl(0.03, 0.12, m.aluminium, [-0.62, spY, spZ], { axis: 'x', seg: 12 });
    for (const x of [-1.85, -0.9]) {
      k.box(0.08, bfy - 0.2, 0.08, m.machineDark, [x, (bfy - 0.2) / 2, 0]);
      k.box(0.1, 0.03, 0.62, m.machineDark, [x, 0.03, 0]);
      for (const z of [-0.26, 0.26]) k.cyl(0.035, 0.02, m.plasticBlack, [x, 0.01, z], { seg: 10 });
    }
    k.boxMM([-1.75, bfy - 0.55, 0.16], [-1.35, bfy - 0.15, 0.36], m.machineGrey, { r: 0.01 });
    k.box(0.3, 0.2, 0.01, m.screenOff, [-1.55, bfy - 0.3, 0.365], { shadow: false });
    k.tube([[-1.55, bfy - 0.55, 0.25], [-1.5, 0.4, 0.3], [-0.9, 0.2, 0.5], [-0.6, 0.3, 0.6]], 0.015, m.plasticBlack);

    // chip conveyor + small bin, coolant tank, cabinet
    k.extrude(
      polyShape([
        [1.6, 0.08],
        [1.74, 0.08],
        [1.92, 0.78],
        [2.1, 0.78],
        [2.1, 1.04],
        [1.9, 1.08],
        [1.84, 1.08],
        [1.66, 0.44],
        [1.6, 0.44],
      ]),
      0.36,
      m.machineGrey,
      [0, 0, -0.35],
      { bevel: 0.008 },
    );
    k.boxMM([1.93, 0.02, -0.56], [2.1, 0.7, -0.14], m.machineBlueGrey, { r: 0.01 });
    motor(k, [2.0, 1.15, -0.35], 0.05, 0.16, 'z');
    k.boxMM([0.6, 0.02, -1.1], [1.6, 0.5, -0.87], m.machineGrey, { r: 0.012 });
    motor(k, [1.2, 0.6, -0.98], 0.055, 0.18, 'x');
    const cab = k.plain('cab', [-0.1, 0.0, -0.98], [0, Math.PI, 0]);
    cabinet(cab, [0, 0, 0], 0.8, 1.8, 0.24, m.machineGrey, 'CNC-B CONTROL');

    const indicator = stackLight(k, [x1 - 0.2, top, 0.05], 0.1);

    let clock = 0;
    const chuckObj = chuck.group;
    const slideObj = slide.group;
    const turretObj = turret.group;
    let index = 0;
    return finalize(k, ctx, NOMINAL, {
      indicator,
      labelHeight: 2.35,
      update(dt, _t, running) {
        if (!running) return;
        clock += dt;
        chuckObj.rotation.x += dt * 40;
        slideObj.position.x = 0.95 + osc(clock, 7) * 0.18;
        slideObj.position.z = -0.32 + Math.max(0, osc(clock, 3.5)) * 0.06;
        const target = Math.floor(clock / 6) * ((Math.PI * 2) / 12);
        index += (target - index) * Math.min(1, dt * 4);
        turretObj.rotation.x = index;
      },
    });
  },
};
