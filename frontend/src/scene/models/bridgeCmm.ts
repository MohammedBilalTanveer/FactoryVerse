/**
 * Bridge-type coordinate measuring machine on a granite table with controller desk.
 * Nominal 3 W × 2.2 D × 2.8 H. Table x −1.45…0.55; desk x 0.75…1.5.
 */
import { emissiveMaterial } from '../materials/library';
import { cmmScreenTexture } from '../materials/canvasText';
import { Kit } from './kit';
import { gauge, nameplate, stackLight } from './parts';
import { finalize, osc, type ModelDefinition } from './types';

const NOMINAL = { width: 3.0, depth: 2.2, height: 2.8 };

export const bridgeCmm: ModelDefinition = {
  modelKey: 'bridge_cmm',
  label: 'Bridge CMM',
  nominal: NOMINAL,
  build(ctx, m) {
    const k = Kit.create(m, 'cmm');
    const tx0 = -1.45;
    const tx1 = 0.55;
    const tz = 0.8;
    const top = 0.86;

    // stand with isolators
    for (const x of [tx0 + 0.15, tx1 - 0.15]) {
      for (const z of [-tz + 0.15, tz - 0.15]) {
        k.cyl(0.08, 0.08, m.plasticBlack, [x, 0.04, z], { seg: 16 });
        k.box(0.1, 0.42, 0.1, m.machineDark, [x, 0.29, z]);
        k.cyl(0.07, 0.06, m.plasticBlack, [x, 0.53, z], { seg: 16 });
      }
    }
    k.boxMM([tx0 + 0.1, 0.2, -tz + 0.12], [tx1 - 0.1, 0.26, tz - 0.12], m.machineDark);
    // granite table + raised Y guide on the left
    k.boxMM([tx0, 0.56, -tz], [tx1, top, tz], m.granite, { r: 0.01 });
    k.boxMM([tx0 + 0.02, top, -tz], [tx0 + 0.16, top + 0.1, tz], m.granite, { r: 0.006 });
    k.boxMM([tx0 + 0.04, top + 0.1, -tz + 0.02], [tx0 + 0.14, top + 0.102, tz - 0.02], m.brushed, { shadow: false });
    // threaded inserts grid
    for (let x = tx0 + 0.35; x < tx1 - 0.1; x += 0.2) {
      for (let z = -tz + 0.15; z < tz - 0.1; z += 0.2) k.cyl(0.008, 0.002, m.brushed, [x, top + 0.001, z], { seg: 8, shadow: false });
    }
    // workpiece + fixture
    k.box(0.5, 0.025, 0.4, m.aluminium, [-0.5, top + 0.0125, 0.05]);
    k.box(0.3, 0.12, 0.22, m.aluminium, [-0.5, top + 0.085, 0.05], { r: 0.01 });
    k.cyl(0.05, 0.04, m.aluminium, [-0.5, top + 0.165, 0.05], { seg: 24 });
    for (const dx of [-0.22, 0.22]) k.box(0.04, 0.06, 0.04, m.machineDark, [-0.5 + dx, top + 0.055, 0.05]);
    nameplate(k, 'CMM-7106', [-0.45, 0.72, tz + 0.002], 0.3);

    // bridge (Y travel)
    const bx0 = tx0 + 0.09;
    const bx1 = tx1 - 0.08;
    const bridge = k.sub('bridge', [0, 0, 0]);
    bridge.box(0.14, 1.2, 0.24, m.machineWhite, [bx0, top + 0.1 + 0.6, 0], { r: 0.02 });
    bridge.box(0.12, 1.3, 0.2, m.machineWhite, [bx1, top + 0.65, 0], { r: 0.02 });
    bridge.box(0.2, 0.06, 0.3, m.machineGrey, [bx0, top + 0.13, 0], { r: 0.01 });
    bridge.box(0.18, 0.06, 0.26, m.machineGrey, [bx1, top + 0.03, 0], { r: 0.01 });
    const beamY = top + 1.36;
    bridge.box(bx1 - bx0 + 0.16, 0.2, 0.2, m.machineWhite, [(bx0 + bx1) / 2, beamY, 0], { r: 0.025 });
    bridge.box(bx1 - bx0 - 0.1, 0.012, 0.004, m.brushed, [(bx0 + bx1) / 2, beamY + 0.04, 0.101], { shadow: false });
    // carriage (X travel)
    const carriage = bridge.sub('carriage', [-0.5, beamY, 0]);
    carriage.box(0.3, 0.34, 0.32, m.machineGrey, [0, 0.0, 0], { r: 0.03 });
    carriage.box(0.22, 0.08, 0.26, m.machineWhite, [0, 0.21, 0], { r: 0.02 });
    // Z ram (Z travel) + probe
    const ram = carriage.sub('ram', [0, 0, 0]);
    ram.box(0.09, 1.05, 0.09, m.aluminium, [0, -0.25, 0], { r: 0.008 });
    ram.cyl(0.03, 0.08, m.machineDark, [0, -0.82, 0], { seg: 16 });
    ram.sphere(0.032, m.machineDark, [0, -0.88, 0], { seg: 14 });
    ram.cyl(0.018, 0.08, m.machineGrey, [0, -0.94, 0], { seg: 12 });
    ram.cyl(0.003, 0.06, m.brushed, [0, -1.0, 0], { seg: 6, shadow: false });
    ram.sphere(0.006, m.signalRed, [0, -1.032, 0], { seg: 8, shadow: false });

    // controller desk + monitor + PC
    const dx = 1.12;
    k.boxMM([dx - 0.38, 0.72, -0.4], [dx + 0.38, 0.75, 0.4], m.machineGrey, { r: 0.008 });
    for (const x of [dx - 0.34, dx + 0.34]) for (const z of [-0.36, 0.36]) k.box(0.04, 0.72, 0.04, m.machineDark, [x, 0.36, z]);
    k.boxMM([dx - 0.3, 0.05, -0.36], [dx - 0.1, 0.5, 0.1], m.machineDark, { r: 0.01 });
    k.box(0.05, 0.3, 0.05, m.machineDark, [dx, 0.9, -0.2]);
    k.box(0.22, 0.012, 0.16, m.machineDark, [dx, 0.756, -0.2]);
    const mon = k.plain('monitor', [dx, 1.2, -0.17], [0, -0.0, 0]);
    mon.box(0.62, 0.38, 0.04, m.plasticBlack, [0, 0, 0], { r: 0.01 });
    mon.plane(0.58, 0.345, emissiveMaterial(0xffffff, 0.75, cmmScreenTexture()), [0, 0.005, 0.021]);
    k.box(0.44, 0.015, 0.14, m.plasticBlack, [dx, 0.758, 0.1], { r: 0.004 });
    k.box(0.16, 0.05, 0.14, m.machineDark, [dx + 0.26, 0.775, 0.12], { r: 0.012 });
    k.cyl(0.008, 0.06, m.plasticBlack, [dx + 0.26, 0.83, 0.12], { seg: 8 });
    k.sphere(0.014, m.signalRed, [dx + 0.26, 0.865, 0.12], { seg: 10 });
    // air filter-regulator on the stand
    const fr = k.plain('fr', [tx1 + 0.02, 0.4, 0.4], [0, Math.PI / 2, 0]);
    gauge(fr, [0, 0.08, 0], 0.03);
    fr.cyl(0.03, 0.12, m.polycarbonate, [0, -0.06, 0.03], { seg: 12 });
    k.tube([[tx1 + 0.04, 0.3, 0.4], [tx1 + 0.3, 0.05, 0.6], [1.4, 0.03, 0.8]], 0.008, m.pipeBlue);

    const indicator = stackLight(k, [bx1, beamY + 0.1, 0.0], 0.05);

    let clock = 0;
    const bo = bridge.group;
    const co = carriage.group;
    const ro = ram.group;
    return finalize(k, ctx, NOMINAL, {
      indicator,
      labelHeight: 2.6,
      update(dt, _t, running) {
        if (!running) return;
        clock += dt;
        bo.position.z = osc(clock, 17) * 0.35;
        co.position.x = -0.5 + osc(clock, 11, 0.2) * 0.32;
        ro.position.y = Math.max(-0.12, osc(clock, 5) * 0.12);
      },
    });
  },
};
