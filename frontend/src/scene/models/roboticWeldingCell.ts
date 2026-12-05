/**
 * Fenced 6-axis MIG welding cell with two-station turntable positioner and fume extraction.
 * Nominal 6 × 6 × 3. Robot at z −0.9 facing +Z; turntable centre z 1.45 (robot station z 0.65,
 * operator station z 2.25); controller, power source and fume extractor outside the back fence.
 */
import * as THREE from 'three';
import { emissiveMaterial } from '../materials/library';
import { Kit } from './kit';
import { buttons, cabinet, eStop, fenceRun, hmiPanel, louvre, nameplate, stackLight, sticker } from './parts';
import { finalize, osc, type ModelDefinition } from './types';

const NOMINAL = { width: 6, depth: 6, height: 3 };

export const roboticWeldingCell: ModelDefinition = {
  modelKey: 'robotic_welding_cell',
  label: 'Robotic welding cell',
  nominal: NOMINAL,
  build(ctx, m) {
    const k = Kit.create(m, 'weldcell');
    const F = 2.95;
    const back = -2.2;
    const o = m.robotOrange;

    // ── fencing (blackout sheet 1.2 m + mesh)
    fenceRun(k, [-F, F], [F, F], { solid: 1.0, gaps: [[1.5, 4.4]], postSpacing: 1.45 });
    fenceRun(k, [-F, back], [-F, F], { solid: 1.0 });
    fenceRun(k, [F, back], [F, F], { solid: 1.0 });
    fenceRun(k, [-F, back], [F, back], { solid: 1.0, postSpacing: 1.5 });
    // access gate hardware on the +X side
    k.box(0.04, 0.3, 0.04, m.brushed, [F + 0.04, 1.05, 0.95], { r: 0.008 });
    k.box(0.06, 0.12, 0.08, m.safetyYellow, [F + 0.05, 1.3, 1.1], { r: 0.008 });
    k.box(0.02, 0.06, 0.04, m.signalRed, [F + 0.085, 1.3, 1.1], { shadow: false });
    // floor plate inside the cell
    k.boxMM([-F + 0.05, 0, back + 0.05], [F - 0.05, 0.012, F - 0.05], m.treadPlate, { shadow: false });

    // ── robot pedestal
    const rz = -0.9;
    k.boxMM([-0.4, 0.012, rz - 0.4], [0.4, 0.05, rz + 0.4], m.machineDark);
    for (const [x, z] of [[-0.33, -0.33], [0.33, -0.33], [-0.33, 0.33], [0.33, 0.33]] as [number, number][]) {
      k.cyl(0.025, 0.04, m.brushed, [x, 0.07, rz + z], { seg: 6 });
    }
    k.boxMM([-0.3, 0.05, rz - 0.3], [0.3, 0.48, rz + 0.3], m.machineDark, { r: 0.01 });
    k.boxMM([-0.34, 0.48, rz - 0.34], [0.34, 0.52, rz + 0.34], m.machineDark);
    // J1 fixed base
    k.cyl(0.27, 0.16, o, [0, 0.6, rz], { seg: 32, r2: 0.3 });
    k.cyl(0.24, 0.04, m.machineDark, [0, 0.69, rz], { seg: 32 });

    // ── 6-axis arm (nested joints)
    const j1 = k.sub('j1', [0, 0.71, rz], [0, -Math.PI / 2, 0]);
    j1.box(0.46, 0.26, 0.44, o, [0.05, 0.13, 0], { r: 0.06 });
    j1.cyl(0.1, 0.14, m.machineDark, [-0.2, 0.18, 0.15], { seg: 16 });
    j1.cyl(0.17, 0.36, o, [0.12, 0.3, 0], { axis: 'z', seg: 28 });
    j1.tube([[-0.2, 0.05, -0.18], [-0.25, 0.25, -0.2], [0.05, 0.42, -0.22], [0.12, 0.38, -0.2]], 0.03, m.plasticBlack);

    const j2 = j1.sub('j2', [0.12, 0.3, 0]);
    j2.cyl(0.13, 0.2, m.machineDark, [0, 0, 0.26], { axis: 'z', seg: 20 });
    j2.box(0.2, 0.86, 0.17, o, [0, 0.43, 0], { r: 0.05 });
    j2.box(0.16, 0.5, 0.2, o, [0, 0.3, 0], { r: 0.04 });
    j2.tube([[-0.08, 0.05, -0.12], [-0.12, 0.45, -0.13], [-0.06, 0.82, -0.14]], 0.025, m.plasticBlack);

    const j3 = j2.sub('j3', [0, 0.86, 0]);
    j3.cyl(0.12, 0.3, o, [0, 0, 0], { axis: 'z', seg: 24 });
    j3.cyl(0.08, 0.12, m.machineDark, [-0.2, 0.04, 0.0], { axis: 'x', seg: 16 });
    j3.box(0.86, 0.15, 0.15, o, [0.4, 0.05, 0], { r: 0.045 });
    // wire feeder on the forearm
    j3.box(0.24, 0.16, 0.16, m.machineBlueGrey, [0.05, 0.22, 0], { r: 0.015 });
    j3.cyl(0.06, 0.05, m.brushed, [0.05, 0.22, 0.1], { axis: 'z', seg: 16 });
    j3.tube([[0.15, 0.25, 0], [0.45, 0.24, 0.05], [0.8, 0.16, 0.06], [0.92, 0.06, 0.04]], 0.022, m.plasticBlack, { seg: 30 });

    const j4 = j3.sub('j4', [0.83, 0.05, 0]);
    j4.cyl(0.07, 0.14, o, [0.0, 0, 0], { axis: 'x', seg: 20 });
    const j5 = j4.sub('j5', [0.12, 0, 0]);
    j5.cyl(0.065, 0.13, m.machineDark, [0, 0, 0], { axis: 'z', seg: 18 });
    j5.box(0.1, 0.09, 0.1, o, [0.04, 0, 0], { r: 0.03 });
    const j6 = j5.sub('j6', [0.1, 0, 0]);
    j6.cyl(0.045, 0.03, m.brushed, [0.01, 0, 0], { axis: 'x', seg: 16 });
    // swan-neck MIG torch with copper nozzle
    j6.cyl(0.03, 0.12, m.machineDark, [0.08, 0, 0], { axis: 'x', seg: 12 });
    j6.tube([[0.13, 0, 0], [0.2, -0.01, 0], [0.27, -0.06, 0], [0.31, -0.14, 0]], 0.018, m.machineDark, { seg: 20 });
    j6.cyl(0.02, 0.06, m.copper, [0.322, -0.18, 0], { seg: 12, r2: 0.016, rot: [0, 0, 0.35] });
    const arcMat = emissiveMaterial(0xbfd8ff, 0, undefined);
    const arc = j6.sphere(0.018, arcMat, [0.335, -0.215, 0], { seg: 8, noMerge: true, shadow: false });

    // ── turntable positioner (two stations, divider screen)
    const tz = 1.45;
    k.cyl(0.45, 0.45, m.machineBlueGrey, [0, 0.225, tz], { seg: 32 });
    k.boxMM([-1.3, 0.0, tz - 0.25], [1.3, 0.12, tz + 0.25], m.machineDark);
    const tt = k.sub('turntable', [0, 0.45, tz]);
    tt.cyl(1.25, 0.06, m.treadPlate, [0, 0.03, 0], { seg: 48 });
    tt.torus(1.25, 0.02, m.safetyYellow, [0, 0.06, 0], { rot: [Math.PI / 2, 0, 0], seg: 48 });
    tt.box(2.4, 1.6, 0.04, m.machineDark, [0, 0.86, 0]);
    tt.box(2.44, 0.06, 0.08, m.safetyYellow, [0, 1.68, 0]);
    for (const sz of [-1, 1]) {
      const fz = sz * 0.75;
      tt.box(1.6, 0.3, 0.5, m.machineGrey, [0, 0.21, fz], { r: 0.01 });
      tt.box(1.62, 0.03, 0.52, m.brushed, [0, 0.375, fz]);
      // welded workpiece: rectangular tube frame
      tt.box(1.2, 0.06, 0.06, m.structuralSteel, [0, 0.45, fz - 0.15]);
      tt.box(1.2, 0.06, 0.06, m.structuralSteel, [0, 0.45, fz + 0.15]);
      for (const x of [-0.55, 0, 0.55]) tt.box(0.06, 0.06, 0.3, m.structuralSteel, [x, 0.45, fz]);
      for (const x of [-0.7, 0.7]) {
        tt.box(0.08, 0.14, 0.08, m.safetyYellow, [x, 0.46, fz - 0.2]);
        tt.box(0.08, 0.14, 0.08, m.safetyYellow, [x, 0.46, fz + 0.2]);
      }
    }
    // light curtain at the loading opening
    for (const x of [-1.47, 1.47]) {
      k.boxMM([x - 0.035, 0.1, F - 0.06], [x + 0.035, 1.9, F + 0.02], m.safetyYellow, { r: 0.006 });
      k.boxMM([x - Math.sign(x) * 0.037, 0.2, F - 0.045], [x - Math.sign(x) * 0.033, 1.8, F + 0.005], m.plasticBlack, { shadow: false });
    }

    // ── fume extraction hood + duct to extractor
    const hood = k.plain('hood', [0, 2.62, 0.15]);
    hood.lathe(
      [
        [1.2, 0],
        [0.32, 0.3],
        [0.28, 0.32],
      ],
      m.galvanised,
      [0, 0, 0],
      { seg: 4 },
    );
    hood.lathe(
      [
        [0.28, 0.31],
        [0.32, 0.29],
        [1.19, 0.0],
      ],
      m.galvanised,
      [0, -0.004, 0],
      { seg: 4 },
    );
    hood.group.rotation.y = Math.PI / 4;
    k.cyl(0.26, 0.12, m.galvanised, [0, 2.98, 0.15], { seg: 24, open: true });
    k.tube([[0, 2.96, 0.15], [0, 3.0, -0.6], [-1.2, 3.0, -1.8], [-1.85, 2.4, -2.55]], 0.2, m.galvanised, { seg: 40, radial: 16 });
    for (const [x, z] of [[-0.85, -0.7], [0.85, -0.7], [-0.85, 1.0], [0.85, 1.0]] as [number, number][]) {
      k.cyl(0.008, 0.4, m.brushed, [x, 2.8, z], { seg: 5, shadow: false });
    }

    // ── outside the back fence: extractor, robot controller, welding power source
    k.boxMM([-2.35, 0.0, -2.95], [-1.4, 1.9, -2.3], m.machineGrey, { r: 0.012 });
    const fx = k.plain('fx', [-1.875, 1.2, -2.29]);
    louvre(fx, [0, 0, 0], 0.7, 0.5);
    nameplate(k, 'FUME EXTRACTION', [-1.875, 1.65, -2.285], 0.36);
    sticker(k, 'CAUTION', [-1.55, 1.65, -2.284], 0.16);
    sticker(k, 'CE', [-2.2, 1.65, -2.284], 0.14);
    const ctrl = k.plain('ctrl', [0.6, 0, -2.6], [0, 0, 0]);
    cabinet(ctrl, [0, 0, 0], 0.7, 1.15, 0.55, m.machineGrey, 'ROBOT CONTROLLER');
    k.box(0.22, 0.3, 0.08, m.machineDark, [0.98, 0.95, -2.5], { r: 0.02 });
    k.box(0.16, 0.12, 0.005, m.screenOff, [0.98, 1.0, -2.458], { shadow: false });
    const ps = k.plain('ps', [1.75, 0, -2.6]);
    ps.boxMM([-0.25, 0.0, -0.33], [0.25, 0.12, 0.33], m.machineDark);
    for (const [x, z] of [[-0.2, -0.28], [0.2, -0.28], [-0.2, 0.28], [0.2, 0.28]] as [number, number][]) ps.cyl(0.05, 0.03, m.plasticBlack, [x, 0.05, z], { axis: 'x', seg: 12 });
    ps.boxMM([-0.22, 0.12, -0.3], [0.22, 0.75, 0.3], m.machineBlueGrey, { r: 0.015 });
    ps.box(0.18, 0.08, 0.005, emissiveMaterial(0x6fd0ff, 0.9), [0, 0.62, 0.303], { shadow: false });
    ps.cyl(0.025, 0.02, m.plasticBlack, [-0.08, 0.45, 0.31], { axis: 'z', seg: 12 });
    ps.cyl(0.025, 0.02, m.plasticBlack, [0.08, 0.45, 0.31], { axis: 'z', seg: 12 });
    // gas cylinder on the power-source trolley
    ps.cyl(0.11, 1.25, m.machineGreen, [0.0, 0.75 + 0.625, -0.42], { seg: 18 });
    ps.sphere(0.11, m.machineGreen, [0, 2.0, -0.42], { seg: 14, thetaLength: Math.PI / 2 });
    ps.cyl(0.03, 0.1, m.brass, [0, 2.12, -0.42], { seg: 10 });
    // cable runs (controller → robot base, power source → feeder)
    k.tube([[0.6, 0.1, -2.3], [0.5, 0.08, -1.8], [0.2, 0.08, -1.4], [0.0, 0.1, -1.2]], 0.035, m.plasticBlack);
    k.tube([[1.7, 0.6, -2.3], [1.6, 0.12, -1.9], [0.4, 0.1, -1.25], [0.25, 0.3, -1.0]], 0.025, m.plasticBlack);

    // wire drum inside the cell (back-left)
    k.cyl(0.3, 0.8, m.pipeBlue, [-2.2, 0.4, -1.3], { seg: 28 });
    k.cyl(0.31, 0.03, m.machineDark, [-2.2, 0.815, -1.3], { seg: 28 });
    k.cyl(0.08, 0.12, m.machineDark, [-2.2, 0.9, -1.3], { seg: 14 });
    k.tube([[-2.2, 0.95, -1.3], [-1.7, 1.6, -1.2], [-0.6, 1.8, -1.0], [-0.2, 1.2, -0.95]], 0.02, m.plasticBlack, { seg: 40 });

    // operator station on the front-right, with stack light on the corner post
    k.box(0.06, 1.15, 0.06, m.machineDark, [2.3, 0.575, F + 0.05]);
    const op = k.plain('op', [2.3, 1.25, F + 0.1]);
    hmiPanel(op, [0, 0.05, 0], { w: 0.36, h: 0.36, d: 0.1, title: 'ROB-W01  CELL', variant: 3, keypad: false });
    buttons(op, [-0.04, -0.2, 0.05], 3, 0.06);
    const es = op.plain('es', [0.12, -0.2, 0.05]);
    eStop(es, [0, 0, 0], 0.02);
    const indicator = stackLight(k, [F, 2.2, F], 0.12);

    // ── animation: slow welding path + turntable indexing
    let clock = 0;
    const j1o = j1.group;
    const j2o = j2.group;
    const j3o = j3.group;
    const j4o = j4.group;
    const j5o = j5.group;
    const j6o = j6.group;
    const tto = tt.group;
    const base = { j1: -Math.PI / 2, j2: -0.5, j3: 0.18, j4: 0, j5: -0.95, j6: 0 };
    const arcColor = new THREE.Color();
    return finalize(k, ctx, NOMINAL, {
      indicator,
      labelHeight: 3.2,
      update(dt, t, running) {
        if (!running) {
          arcMat.emissiveIntensity = 0;
          return;
        }
        clock += dt;
        const cycle = clock % 32; // 26 s welding, 6 s index
        const welding = cycle < 26;
        const s = welding ? cycle / 26 : 1 - (cycle - 26) / 6;
        // seam path along x on the robot-side station
        j1o.rotation.y = base.j1 + (s - 0.5) * 0.62 + osc(clock, 2.3) * 0.015;
        j2o.rotation.z = base.j2 + Math.sin(s * Math.PI * 3) * 0.05;
        j3o.rotation.z = base.j3 + Math.cos(s * Math.PI * 2) * 0.06;
        j4o.rotation.x = base.j4 + osc(clock, 5) * 0.12;
        j5o.rotation.z = base.j5 + osc(clock, 3.1) * 0.06;
        j6o.rotation.x = base.j6 + osc(clock, 4) * 0.2;
        const turnPhase = welding ? 0 : Math.min(1, (cycle - 26) / 5);
        const idx = Math.floor(clock / 32);
        const eased = turnPhase < 0.5 ? 2 * turnPhase * turnPhase : 1 - Math.pow(-2 * turnPhase + 2, 2) / 2;
        tto.rotation.y = (idx + eased) * Math.PI;
        const flicker = welding && cycle > 1 && cycle < 25 ? 0.6 + Math.abs(Math.sin(t * 53) * Math.sin(t * 17)) * 2.4 : 0;
        arcMat.emissiveIntensity = flicker * 3;
        arcMat.emissive.copy(arcColor.setRGB(0.75, 0.85, 1));
        arc.scale.setScalar(flicker > 0 ? 1 + Math.sin(t * 31) * 0.3 : 0.001);
      },
    });
  },
};
