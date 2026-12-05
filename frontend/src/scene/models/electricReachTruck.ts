/**
 * Electric reach truck (parked on charge). Nominal 1.3 W × 2.6 D × 2.4 H.
 * Forks/outriggers point to local −Z, operator compartment at local +Z; charger on the +X side.
 */
import { emissiveMaterial } from '../materials/library';
import { Kit } from './kit';
import { nameplate, statusBeacon } from './parts';
import { finalize, osc, type ModelDefinition } from './types';

const NOMINAL = { width: 1.3, depth: 2.6, height: 2.4 };

export const electricReachTruck: ModelDefinition = {
  modelKey: 'electric_reach_truck',
  label: 'Electric reach truck',
  nominal: NOMINAL,
  build(ctx, m) {
    const k = Kit.create(m, 'reachtruck');
    const body = m.safetyYellow;

    // chassis & body
    k.boxMM([-0.6, 0.08, 0.05], [0.6, 0.3, 1.28], m.machineDark, { r: 0.03 });
    k.boxMM([-0.6, 0.3, 0.05], [0.6, 1.05, 0.62], body, { r: 0.04 }); // battery compartment
    k.boxMM([-0.56, 1.05, 0.1], [0.56, 1.08, 0.58], m.plasticBlack, { r: 0.01 }); // battery lid
    k.boxMM([-0.6, 0.3, 0.62], [-0.12, 1.1, 1.28], body, { r: 0.05 }); // side console / drive cover
    k.boxMM([0.48, 0.3, 0.62], [0.6, 0.6, 1.28], body, { r: 0.03 }); // step-side wall
    k.boxMM([-0.12, 0.3, 1.2], [0.48, 0.9, 1.3], body, { r: 0.03 }); // rear wall
    k.boxMM([-0.11, 0.31, 0.63], [0.47, 0.34, 1.19], m.rubber); // floor mat
    nameplate(k, 'MAT-H01', [-0.36, 0.85, 1.285], 0.22);
    k.boxMM([-0.61, 0.12, 0.05], [0.61, 0.2, 1.29], m.plasticBlack); // bumper strip
    // drive wheel + castor
    k.cyl(0.17, 0.14, m.rubber, [-0.3, 0.17, 0.95], { axis: 'x', seg: 24 });
    k.cyl(0.1, 0.08, m.rubber, [0.35, 0.1, 0.95], { axis: 'x', seg: 18 });

    // operator compartment: side-seat, armrest joystick, steering, display
    k.box(0.4, 0.08, 0.36, m.plasticBlack, [0.2, 0.75, 0.95], { r: 0.03 });
    k.box(0.06, 0.45, 0.36, m.plasticBlack, [0.43, 1.0, 0.95], { r: 0.03 });
    k.box(0.06, 0.5, 0.06, m.machineDark, [0.2, 0.47, 0.95]);
    k.box(0.12, 0.1, 0.32, m.machineDark, [-0.2, 1.12, 0.9], { r: 0.02 });
    k.cyl(0.015, 0.1, m.plasticBlack, [-0.2, 1.21, 0.82], { seg: 8 });
    k.sphere(0.03, m.plasticBlack, [-0.2, 1.27, 0.82], { seg: 10 });
    k.cyl(0.025, 0.25, m.machineDark, [-0.3, 1.2, 1.1], { seg: 10, rot: [0.4, 0, 0] });
    k.torus(0.11, 0.015, m.plasticBlack, [-0.3, 1.33, 1.15], { rot: [Math.PI / 2 - 0.4, 0, 0], seg: 24 });
    k.box(0.16, 0.1, 0.03, m.plasticBlack, [-0.35, 1.25, 0.66], { r: 0.008 });
    k.box(0.13, 0.075, 0.005, emissiveMaterial(0x7ad1ff, 0.8), [-0.35, 1.255, 0.677], { shadow: false });

    // overhead guard
    for (const [x, z] of [[-0.56, 1.22], [0.54, 1.22], [-0.56, 0.12], [0.54, 0.12]] as [number, number][]) {
      k.box(0.06, 2.2 - 0.3, 0.06, m.machineDark, [x, 0.3 + (2.2 - 0.3) / 2, z], { r: 0.008 });
    }
    k.boxMM([-0.6, 2.17, 0.08], [0.58, 2.23, 1.26], m.machineDark, { r: 0.012 });
    for (let x = -0.45; x <= 0.45; x += 0.15) k.box(0.03, 0.03, 1.1, m.machineDark, [x, 2.24, 0.67]);

    // outriggers + load wheels
    for (const sx of [-1, 1]) {
      k.boxMM([sx * 0.42 - 0.07, 0.06, -1.22], [sx * 0.42 + 0.07, 0.28, 0.08], body, { r: 0.02 });
      k.boxMM([sx * 0.42 - 0.075, 0.06, -1.24], [sx * 0.42 + 0.075, 0.1, -1.0], m.machineDark);
      k.cyl(0.07, 0.1, m.plasticBlack, [sx * 0.42, 0.07, -1.1], { axis: 'x', seg: 16 });
    }

    // reach carriage + two-stage mast
    const mz = -0.28;
    k.boxMM([-0.42, 0.12, mz - 0.08], [0.42, 0.32, mz + 0.18], m.machineDark, { r: 0.015 });
    for (const sx of [-1, 1]) {
      k.ibeam(2.25, 0.14, 0.08, 0.012, 0.016, m.machineDark, [sx * 0.37, 0.3 + 1.125, mz], { axis: 'y', rot: [0, Math.PI / 2, 0] });
      k.ibeam(2.15, 0.12, 0.07, 0.012, 0.014, m.machineDark, [sx * 0.29, 0.32 + 1.075, mz - 0.06], { axis: 'y', rot: [0, Math.PI / 2, 0] });
    }
    k.box(0.82, 0.08, 0.1, m.machineDark, [0, 2.52, mz]);
    k.box(0.66, 0.06, 0.08, m.machineDark, [0, 2.4, mz - 0.06]);
    k.cyl(0.05, 1.4, m.machineDark, [0, 1.0, mz + 0.03], { seg: 16 });
    k.cyl(0.03, 0.8, m.chrome, [0, 2.0, mz + 0.03], { seg: 14 });
    for (const x of [-0.12, 0.12]) k.box(0.03, 1.7, 0.012, m.castIron, [x, 1.4, mz + 0.06], { shadow: false });
    // hydraulic hoses down the mast
    k.tube([[0.15, 0.35, mz + 0.1], [0.18, 1.2, mz + 0.08], [0.16, 2.2, mz + 0.06]], 0.01, m.rubber);

    // fork carriage + backrest + forks (animated lift)
    const carriage = k.sub('carriage', [0, 0.06, mz - 0.14]);
    carriage.box(0.86, 0.38, 0.06, m.machineDark, [0, 0.3, 0], { r: 0.01 });
    carriage.box(0.86, 0.04, 0.04, m.machineDark, [0, 1.1, -0.01]);
    for (let x = -0.4; x <= 0.401; x += 0.1) carriage.box(0.025, 0.62, 0.025, m.machineDark, [x, 0.8, -0.01]);
    for (const x of [-0.25, 0.25]) {
      carriage.box(0.1, 0.5, 0.045, m.machineDark, [x, 0.27, -0.05]);
      carriage.box(0.1, 0.04, 1.0, m.machineDark, [x, 0.02, -0.55], { r: 0.008 });
      carriage.box(0.1, 0.02, 0.06, m.machineDark, [x, 0.012, -1.07]);
    }

    // charger beside the truck (+X) with cable to the battery connector
    k.box(0.08, 1.0, 0.08, m.machineGrey, [0.92, 0.5, 0.55]);
    k.box(0.3, 0.02, 0.3, m.machineGrey, [0.92, 0.01, 0.55]);
    k.box(0.34, 0.5, 0.24, m.machineWhite, [0.92, 1.2, 0.55], { r: 0.02 });
    k.box(0.12, 0.05, 0.005, emissiveMaterial(0x5fe08a, 1.0), [0.92, 1.34, 0.672], { shadow: false });
    for (const x of [0.86, 0.92, 0.98]) k.box(0.02, 0.02, 0.005, emissiveMaterial(x < 0.9 ? 0x5fe08a : 0x333333, 1.0), [x, 1.26, 0.672], { shadow: false });
    k.tube([[0.92, 0.95, 0.67], [0.85, 0.55, 0.75], [0.72, 0.62, 0.55], [0.61, 0.66, 0.4]], 0.014, m.plasticBlack);
    k.box(0.06, 0.08, 0.1, m.signalRed, [0.62, 0.66, 0.38], { r: 0.01 });

    const indicator = statusBeacon(k, [0.4, 2.25, 1.1]);

    let clock = 0;
    const co = carriage.group;
    return finalize(k, ctx, NOMINAL, {
      indicator,
      labelHeight: 2.5,
      update(dt, _t, running) {
        if (!running) return;
        clock += dt;
        co.position.y = 0.06 + Math.max(0, osc(clock, 16)) * 0.04;
      },
    });
  },
};
