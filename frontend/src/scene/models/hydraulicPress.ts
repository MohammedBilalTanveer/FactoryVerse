/**
 * 200-tonne H-frame hydraulic press with light curtains, two-hand control and power pack.
 * Nominal 2.6 W × 2.2 D × 4.2 H. Frame centred on x; power pack + cabinet behind (−Z).
 */
import { Kit } from './kit';
import { ballValve, cabinet, eStop, gauge, hmiPanel, motor, nameplate, stackLight, sticker } from './parts';
import { finalize, type ModelDefinition } from './types';

const NOMINAL = { width: 2.6, depth: 2.2, height: 4.2 };

export const hydraulicPress: ModelDefinition = {
  modelKey: 'hydraulic_press_h_frame',
  label: 'H-frame hydraulic press',
  nominal: NOMINAL,
  build(ctx, m) {
    const k = Kit.create(m, 'press');
    const frame = m.machineBlueGrey;
    const zf = 0.42;

    // bed + bolster
    k.boxMM([-1.02, 0, -0.46], [1.02, 0.12, 0.46], m.machineDark);
    k.boxMM([-0.98, 0.12, -0.44], [0.98, 0.76, 0.44], frame, { r: 0.015 });
    for (const x of [-0.5, 0, 0.5]) k.boxMM([x - 0.02, 0.15, 0.44], [x + 0.02, 0.72, 0.48], frame);
    k.boxMM([-0.78, 0.76, -0.4], [0.78, 0.86, 0.4], m.brushed, { r: 0.004 });
    for (const z of [-0.2, 0, 0.2]) k.boxMM([-0.77, 0.85, z - 0.012], [0.77, 0.862, z + 0.012], m.plasticBlack, { shadow: false });
    // lower die
    k.boxMM([-0.4, 0.86, -0.25], [0.4, 0.98, 0.25], m.castIron, { r: 0.008 });

    // uprights (fabricated box columns with gussets)
    for (const sx of [-1, 1]) {
      const xi = sx * 0.8;
      const xo = sx * 1.04;
      k.boxMM([Math.min(xi, xo), 0.12, -0.44], [Math.max(xi, xo), 3.3, 0.44], frame, { r: 0.015 });
      for (let i = 0; i < 6; i++) {
        const y = 0.5 + i * 0.5;
        k.boxMM([Math.min(xi, xo) - 0.002, y, zf], [Math.max(xi, xo) + 0.002, y + 0.03, zf + 0.04], frame);
        k.boxMM([Math.min(xi, xo) - 0.002, y, -zf - 0.04], [Math.max(xi, xo) + 0.002, y + 0.03, -zf], frame);
      }
      // gib guides on the inner face
      k.boxMM([xi - sx * 0.04, 1.0, -0.3], [xi, 3.2, 0.3], m.brushed);
      // tie-rod nuts top/bottom
      for (const z of [-0.3, 0.3]) {
        k.cyl(0.07, 0.08, m.machineDark, [sx * 0.92, 3.9, z], { seg: 6 });
        k.cyl(0.045, 0.06, m.brushed, [sx * 0.92, 3.97, z], { seg: 12 });
      }
      // side guard (mesh)
      k.boxMM([sx * 1.04, 0.9, -0.38], [sx * 1.045, 2.6, 0.38], m.meshGuard, { shadow: false });
      for (const y of [0.9, 2.6]) k.boxMM([sx * 1.04, y - 0.015, -0.4], [sx * 1.07, y + 0.015, 0.4], m.safetyYellow);
    }

    // crown + main cylinder + manifold
    k.boxMM([-1.12, 3.3, -0.47], [1.12, 3.9, 0.47], frame, { r: 0.02 });
    k.boxMM([-1.1, 3.55, zf + 0.05], [1.1, 3.62, zf + 0.06], m.machineDark, { shadow: false });
    nameplate(k, 'HP-200  200 t', [0, 3.74, 0.475], 0.5);
    sticker(k, 'DANGER', [0.85, 3.62, 0.478], 0.2);
    sticker(k, 'CE', [-0.85, 3.62, 0.478], 0.2);
    sticker(k, 'LOTO', [-0.5, 3.62, 0.478], 0.2);
    k.cyl(0.27, 0.32, frame, [0, 4.06, 0], { seg: 32 });
    k.cyl(0.31, 0.06, frame, [0, 3.93, 0], { seg: 32 });
    k.cyl(0.3, 0.05, frame, [0, 4.245, 0], { seg: 32 });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      k.cyl(0.018, 0.03, m.brushed, [Math.cos(a) * 0.26, 4.285, Math.sin(a) * 0.26], { seg: 6, shadow: false });
    }
    k.boxMM([0.4, 3.9, -0.35], [0.85, 4.12, 0.0], m.machineDark, { r: 0.01 });
    for (const x of [0.48, 0.6, 0.72]) {
      k.cyl(0.03, 0.1, m.brass, [x, 4.17, -0.18], { seg: 10 });
      k.box(0.05, 0.08, 0.06, m.machineDark, [x, 4.25, -0.18]);
    }
    gauge(k, [0.62, 4.0, 0.0], 0.045);

    // ram / slide (animated)
    const ram = k.sub('ram', [0, 2.4, 0]);
    ram.boxMM([-0.78, 0, -0.38], [0.78, 0.45, 0.38], frame, { r: 0.015 });
    ram.boxMM([-0.76, 0.12, 0.38], [0.76, 0.3, 0.39], m.hazard, { shadow: false });
    ram.boxMM([-0.4, -0.14, -0.24], [0.4, 0, 0.24], m.castIron, { r: 0.008 });
    ram.cyl(0.13, 0.9, m.chrome, [0, 0.9, 0], { seg: 28 });
    ram.cyl(0.18, 0.05, m.machineDark, [0, 0.47, 0], { seg: 28 });

    // light curtain posts at the front corners
    for (const sx of [-1, 1]) {
      const x = sx * 0.9;
      k.boxMM([x - 0.03, 0.82, 0.55], [x + 0.03, 2.35, 0.61], m.safetyYellow, { r: 0.006 });
      k.boxMM([x - sx * 0.032, 0.9, 0.565], [x - sx * 0.028, 2.28, 0.595], m.plasticBlack, { shadow: false });
      k.boxMM([x - 0.02, 0.76, 0.5], [x + 0.02, 0.82, 0.62], m.machineDark);
    }

    // two-hand control pedestal (operator side)
    k.cyl(0.18, 0.02, m.machineDark, [0, 0.01, 0.92], { seg: 20 });
    k.box(0.07, 0.95, 0.07, m.machineDark, [0, 0.49, 0.92]);
    const tw = k.plain('twohand', [0, 1.02, 0.92], [-0.5, 0, 0]);
    tw.box(0.62, 0.12, 0.24, m.safetyYellow, [0, 0, 0], { r: 0.015 });
    for (const x of [-0.2, 0.2]) {
      tw.cyl(0.04, 0.02, m.plasticBlack, [x, 0.07, 0], { seg: 16 });
      tw.sphere(0.035, m.machineGreen, [x, 0.08, 0], { seg: 16, thetaLength: Math.PI / 2 });
    }
    const es = tw.plain('es', [0, 0.06, 0], [Math.PI / 2 * -1, 0, 0]);
    eStop(es, [0, 0, 0], 0.024);

    // HMI on the right upright
    const hmi = k.plain('hmi', [1.12, 1.55, 0.25], [0, Math.PI / 2, 0]);
    hmiPanel(hmi, [0, 0, 0], { w: 0.34, h: 0.42, d: 0.08, title: ctx.assetId, variant: 2, keypad: false });

    // power pack (behind)
    k.boxMM([-1.25, 0.1, -1.1], [0.1, 0.68, -0.6], m.machineBlueGrey, { r: 0.015 });
    k.boxMM([-1.25, 0, -1.1], [0.1, 0.1, -0.6], m.machineDark);
    k.boxMM([-1.2, 0.68, -1.06], [0.05, 0.7, -0.64], m.treadPlate);
    motor(k, [-0.7, 0.86, -0.85], 0.14, 0.5, 'x', m.machineBlueGrey);
    k.cyl(0.12, 0.18, m.machineDark, [-0.33, 0.86, -0.85], { axis: 'x', seg: 20, r2: 0.15 });
    k.box(0.2, 0.18, 0.2, m.castIron, [-0.14, 0.86, -0.85], { r: 0.015 });
    k.cyl(0.06, 0.3, m.machineDark, [-1.05, 0.86, -0.7], { seg: 16 });
    k.cyl(0.09, 0.55, m.signalRed, [-1.12, 0.98, -0.98], { seg: 20 });
    k.sphere(0.09, m.signalRed, [-1.12, 1.255, -0.98], { seg: 16, thetaLength: Math.PI / 2 });
    const pg = k.plain('ppg', [-0.2, 1.05, -0.62]);
    gauge(pg, [0, 0, 0], 0.045);
    ballValve(k, [-0.55, 0.78, -0.6], 0.025);
    // hydraulic hoses: power pack → crown manifold (bundled, with bends)
    const hose = (x0: number, z0: number, xm: number, off: number) =>
      k.tube(
        [
          [x0, 0.95, z0],
          [x0 + 0.1, 1.4, -0.95],
          [xm, 2.6, -0.75 - off],
          [xm + 0.1, 3.6, -0.6 - off],
          [0.62, 4.15, -0.3 + off],
          [0.62, 4.15, -0.24 + off],
        ],
        0.022,
        m.rubber,
        { seg: 60 },
      );
    hose(-0.14, -0.78, 0.95, 0);
    hose(-0.1, -0.92, 1.0, 0.06);
    k.tube([[0.4, 3.0, -0.6], [0.45, 3.5, -0.5], [0.5, 3.92, -0.3]], 0.03, m.plasticBlack);

    // electrical cabinet (behind right)
    const cab = k.plain('cab', [0.78, 0, -0.85], [0, Math.PI, 0]);
    cabinet(cab, [0, 0, 0], 0.8, 1.9, 0.45, m.machineGrey, 'PRESS CONTROL');

    const indicator = stackLight(k, [0.95, 3.9, 0.35], 0.12);

    let clock = 0;
    const ramObj = ram.group;
    return finalize(k, ctx, NOMINAL, {
      indicator,
      labelHeight: 4.3,
      update(dt, _t, running) {
        if (!running) return;
        clock += dt;
        // 9 s cycle: approach, slow press, dwell, return, idle
        const p = (clock % 9) / 9;
        let y: number;
        if (p < 0.25) y = 2.4 - (p / 0.25) * 0.9;
        else if (p < 0.4) y = 1.5 - ((p - 0.25) / 0.15) * 0.32;
        else if (p < 0.5) y = 1.18;
        else if (p < 0.75) y = 1.18 + ((p - 0.5) / 0.25) * 1.22;
        else y = 2.4;
        ramObj.position.y += (y - ramObj.position.y) * Math.min(1, dt * 8);
      },
    });
  },
};
