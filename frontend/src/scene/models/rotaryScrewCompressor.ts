/**
 * 37 kW rotary screw compressor package with vertical air receiver and refrigerated dryer.
 * Nominal 3 W × 1.8 D × 2 H. Package x −1.5…0.3; dryer front-right; receiver back-right.
 */
import { emissiveMaterial } from '../materials/library';
import { hmiScreenTexture } from '../materials/canvasText';
import { Kit } from './kit';
import { ballValve, eStop, gauge, louvre, nameplate, stackLight, verticalTank } from './parts';
import { finalize, type ModelDefinition } from './types';

const NOMINAL = { width: 3.0, depth: 1.8, height: 2.0 };

export const rotaryScrewCompressor: ModelDefinition = {
  modelKey: 'rotary_screw_compressor',
  label: 'Rotary screw compressor',
  nominal: NOMINAL,
  build(ctx, m) {
    const k = Kit.create(m, 'compressor');
    const x0 = -1.5;
    const x1 = 0.3;
    const z0 = -0.55;
    const z1 = 0.55;
    const H = 1.72;

    // skid + acoustic enclosure
    k.boxMM([x0, 0, z0], [x1, 0.1, z1], m.machineBlueGrey);
    for (const x of [x0 + 0.25, x1 - 0.25]) k.boxMM([x - 0.1, 0.02, z1], [x + 0.1, 0.08, z1 + 0.01], m.plasticBlack, { shadow: false });
    k.boxMM([x0, 0.1, z0], [x1, H, z1], m.machineGrey, { r: 0.02 });
    k.boxMM([x0 - 0.005, H - 0.08, z0 - 0.005], [x1 + 0.005, H, z1 + 0.005], m.machineBlueGrey, { r: 0.015 });
    // door seams + latches on the front
    for (const x of [-0.9, -0.3]) k.box(0.008, H - 0.3, 0.01, m.machineDark, [x, H / 2 + 0.03, z1 + 0.002], { shadow: false });
    for (const x of [-1.38, -0.82, -0.38]) {
      k.box(0.03, 0.08, 0.025, m.plasticBlack, [x, 1.1, z1 + 0.012], { r: 0.006 });
    }
    // intake louvres on the west end and front, exhaust grille on top
    const west = k.plain('west', [x0 - 0.002, 0.9, 0], [0, -Math.PI / 2, 0]);
    louvre(west, [0, 0, 0], 0.85, 0.9);
    louvre(k, [-1.2, 0.55, z1 + 0.004], 0.45, 0.6);
    const topG = k.plain('top', [-0.9, H + 0.002, 0], [-Math.PI / 2, 0, 0]);
    louvre(topG, [0, 0, 0], 0.9, 0.7);
    nameplate(k, 'RS-37  37 kW', [-0.6, 1.5, z1 + 0.012], 0.4);
    // control panel (recessed display, keys, e-stop)
    k.boxMM([-0.25, 1.05, z1], [0.22, 1.5, z1 + 0.03], m.machineDark, { r: 0.008 });
    const screen = emissiveMaterial(0xffffff, 0.9, hmiScreenTexture('RS-37  7.4 bar', 2));
    k.plane(0.26, 0.195, screen, [-0.05, 1.33, z1 + 0.032]);
    for (let i = 0; i < 4; i++) k.box(0.03, 0.025, 0.008, m.machineGrey, [-0.17 + i * 0.05, 1.15, z1 + 0.032], { shadow: false });
    eStop(k, [0.14, 1.15, z1 + 0.03], 0.022);
    // cooling-air exhaust duct stub on the top (to building louvre)
    k.boxMM([-1.3, H, -0.4], [-0.5, H + 0.12, 0.4], m.galvanised);

    // receiver (back-right) with gauge, safety valve, drain
    verticalTank(k, [1.05, 0, -0.45], 0.38, 1.75, m.machineGrey);
    const tg = k.plain('tg', [1.05, 1.25, -0.06]);
    gauge(tg, [0, 0, 0], 0.05);
    k.cyl(0.02, 0.12, m.brass, [1.05, 2.05, -0.45], { seg: 10 });
    k.cyl(0.035, 0.06, m.brass, [1.05, 2.13, -0.45], { seg: 12 });
    ballValve(k, [1.05, 0.2, -0.04], 0.02, m.safetyYellow);
    nameplate(k, 'AIR RECEIVER 1000 L', [1.05, 0.95, -0.065], 0.24);

    // refrigerated dryer (front-right)
    k.boxMM([0.45, 0.0, 0.05], [1.05, 1.0, 0.72], m.machineWhite, { r: 0.015 });
    const dl = k.plain('dl', [1.052, 0.5, 0.38], [0, Math.PI / 2, 0]);
    louvre(dl, [0, 0, 0], 0.5, 0.6);
    k.box(0.14, 0.06, 0.006, emissiveMaterial(0x5fe08a, 1.2), [0.75, 0.86, 0.725], { shadow: false });
    nameplate(k, 'DRYER', [0.75, 0.74, 0.724], 0.16);

    // pipework: compressor → receiver → dryer → header
    const p = m.pipeBlue;
    const r = 0.03;
    k.tube([[0.3, 1.35, -0.25], [0.55, 1.35, -0.25], [0.67, 1.3, -0.35], [0.7, 1.2, -0.45]], r, p, { seg: 24 });
    k.tube([[1.05, 2.0, -0.45], [1.05, 2.15, -0.2], [1.0, 1.6, 0.25], [0.95, 1.0, 0.35]], r, p, { seg: 30 });
    k.tube([[0.55, 1.0, 0.4], [0.5, 1.6, 0.3], [0.45, 1.95, 0.1], [0.4, 1.98, -0.3], [-1.4, 1.98, -0.4]], r, p, { seg: 50 });
    ballValve(k, [0.5, 1.7, 0.28], 0.025);
    ballValve(k, [-0.6, 1.98, -0.4], 0.025);
    // flexible connection + condensate drains
    k.tube([[0.3, 0.3, 0.2], [0.42, 0.1, 0.25], [0.6, 0.03, 0.3], [1.3, 0.03, 0.6]], 0.01, m.plasticBlack);
    k.tube([[1.05, 0.15, -0.1], [1.2, 0.03, 0.2], [1.35, 0.03, 0.6]], 0.01, m.plasticBlack);
    k.box(0.16, 0.18, 0.12, m.machineDark, [1.38, 0.09, 0.62], { r: 0.01 });

    const indicator = stackLight(k, [x1 - 0.12, H, z1 - 0.12], 0.06);
    return finalize(k, ctx, NOMINAL, { indicator, labelHeight: 2.25 });
  },
};
