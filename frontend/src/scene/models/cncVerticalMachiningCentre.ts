/**
 * 3-axis vertical machining centre (hero asset). Nominal 3.4 W × 2.8 D × 2.9 H.
 * Body x −1.35…0.65, z −0.95…0.95; side-mount tool carousel on −X; chip conveyor + bin on +X;
 * electrical cabinet on the back; swing-arm HMI pendant at the front-right corner.
 */
import * as THREE from 'three';
import { Kit, roundedRectShape, polyShape } from './kit';
import { cabinet, gauge, hmiPanel, levelFeet, louvre, motor, nameplate, stackLight, sticker } from './parts';
import { finalize, osc, type ModelDefinition } from './types';

const NOMINAL = { width: 3.4, depth: 2.8, height: 2.9 };

/** Sliding door panel with a window hole; returns nothing (adds to kit). Faces +Z. */
function slidingDoor(k: Kit, cx: number, cy: number, z: number, w: number, h: number): void {
  const m = k.m;
  const shape = roundedRectShape(w, h, 0.03);
  const ww = w * 0.66;
  const wh = h * 0.5;
  const wy = h * 0.12;
  const hole = roundedRectShape(ww, wh, 0.04);
  const holePath = new THREE.Path(hole.getPoints(6).map((p) => new THREE.Vector2(p.x, p.y + wy)));
  shape.holes.push(holePath);
  k.extrude(shape, 0.035, m.machineWhite, [cx, cy, z], { bevel: 0.006, curveSeg: 6 });
  // rubber gasket + polycarbonate window
  const gasket = roundedRectShape(ww + 0.03, wh + 0.03, 0.05);
  gasket.holes.push(new THREE.Path(roundedRectShape(ww, wh, 0.04).getPoints(6)));
  k.extrude(gasket, 0.045, k.m.plasticBlack, [cx, cy + wy, z], { curveSeg: 6 });
  k.box(ww, wh, 0.008, m.polycarbonate, [cx, cy + wy, z - 0.004], { r: 0.003 });
  // handle (vertical bar on stand-offs)
  const hx = cx + (w / 2 - 0.08) * (cx < -0.35 ? 1 : -1);
  k.cyl(0.014, 0.42, m.brushed, [hx, cy - 0.05, z + 0.07], { seg: 12 });
  for (const dy of [-0.2, 0.1]) k.cyl(0.01, 0.06, m.brushed, [hx, cy + dy, z + 0.04], { axis: 'z', seg: 8 });
}

export const cncVerticalMachiningCentre: ModelDefinition = {
  modelKey: 'cnc_vertical_machining_centre',
  label: 'Vertical machining centre',
  nominal: NOMINAL,
  build(ctx, m) {
    const k = Kit.create(m, 'vmc');
    const bx0 = -1.35;
    const bx1 = 0.65;
    const bz0 = -0.95;
    const bz1 = 0.95;
    const cx = (bx0 + bx1) / 2;
    const top = 2.45;

    // ── base & feet
    k.boxMM([bx0 + 0.05, 0.06, bz0 + 0.05], [bx1 - 0.05, 0.14, bz1 - 0.05], m.machineDark, { r: 0.01 });
    levelFeet(k, [
      [bx0 + 0.15, bz0 + 0.15],
      [bx1 - 0.15, bz0 + 0.15],
      [bx0 + 0.15, bz1 - 0.15],
      [bx1 - 0.15, bz1 - 0.15],
    ]);

    // ── enclosure shell
    k.boxMM([bx0, 0.14, bz0], [bx1, top, bz0 + 0.03], m.machineWhite, { r: 0.012 }); // back
    k.boxMM([bx0, 0.14, bz0], [bx0 + 0.03, top, bz1], m.machineWhite, { r: 0.012 }); // left
    k.boxMM([bx1 - 0.03, 0.14, bz0], [bx1, top, bz1], m.machineWhite, { r: 0.012 }); // right
    k.boxMM([bx0, top - 0.03, bz0], [bx1, top, bz1], m.machineWhite, { r: 0.012 }); // roof
    // panel seams on the sides (shadow gaps)
    for (const z of [-0.35, 0.3]) {
      k.box(0.006, top - 0.3, 0.008, m.machineGrey, [bx0 - 0.002, top / 2 + 0.05, z], { shadow: false });
      k.box(0.006, top - 0.3, 0.008, m.machineGrey, [bx1 + 0.002, top / 2 + 0.05, z], { shadow: false });
    }
    // front frame: lower apron (anthracite), pillars, header with accent stripe
    k.boxMM([bx0, 0.14, bz1 - 0.04], [bx1, 0.86, bz1 + 0.02], m.machineDark, { r: 0.012 });
    k.boxMM([bx0, 0.86, bz1 - 0.04], [bx0 + 0.26, 2.16, bz1 + 0.02], m.machineWhite, { r: 0.012 });
    k.boxMM([bx1 - 0.26, 0.86, bz1 - 0.04], [bx1, 2.16, bz1 + 0.02], m.machineWhite, { r: 0.012 });
    k.boxMM([bx0, 2.16, bz1 - 0.04], [bx1, top, bz1 + 0.02], m.machineWhite, { r: 0.012 });
    k.boxMM([bx0 + 0.02, 2.26, bz1 + 0.02], [bx1 - 0.02, 2.33, bz1 + 0.026], m.machineBlueGrey, { shadow: false });
    nameplate(k, 'VMC-850', [cx, 2.395, bz1 + 0.024], 0.34);
    sticker(k, 'DANGER', [bx0 + 0.13, 1.7, bz1 + 0.024], 0.12);
    sticker(k, 'CAUTION', [bx1 - 0.13, 1.7, bz1 + 0.024], 0.12);
    sticker(k, 'LOTO', [bx1 + 0.004, 1.4, 0.2], 0.2, Math.PI / 2);
    sticker(k, 'CE', [bx1 + 0.004, 1.05, 0.6], 0.14, Math.PI / 2);
    sticker(k, 'DANGER', [bx0 - 0.004, 1.4, 0.2], 0.18, -Math.PI / 2);
    // chip-tray lip and toe kick
    k.boxMM([bx0 + 0.26, 0.8, bz1 - 0.02], [bx1 - 0.26, 0.86, bz1 + 0.06], m.brushed, { r: 0.006 });
    louvre(k, [bx0 + 0.45, 0.4, bz1 + 0.025], 0.4, 0.22);
    // door rail and sliding doors (left door in front)
    k.boxMM([bx0 + 0.2, 2.14, bz1 + 0.02], [bx1 - 0.2, 2.18, bz1 + 0.11], m.brushed, { r: 0.008 });
    slidingDoor(k, -0.73, 1.5, bz1 + 0.085, 0.78, 1.26);
    slidingDoor(k, 0.02, 1.5, bz1 + 0.045, 0.78, 1.26);

    // ── interior: inner liner, work light, chip tray
    k.boxMM([bx0 + 0.03, 0.86, bz0 + 0.03], [bx1 - 0.03, 0.88, bz1 - 0.04], m.machineDark);
    k.box(0.9, 0.025, 0.06, m.workLight, [cx, top - 0.06, 0.55], { shadow: false });
    // column (cast iron) with linear guide rails
    k.boxMM([cx - 0.36, 0.88, -0.93], [cx + 0.36, 2.4, -0.42], m.machineDark, { r: 0.02 });
    for (const dx of [-0.2, 0.2]) k.boxMM([cx + dx - 0.02, 1.2, -0.44], [cx + dx + 0.02, 2.35, -0.4], m.brushed);
    // saddle + way covers
    k.boxMM([cx - 0.5, 0.88, -0.4], [cx + 0.5, 1.0, 0.55], m.machineDark, { r: 0.01 });
    for (let i = 0; i < 4; i++) {
      const w = 0.62 - i * 0.04;
      k.boxMM([cx - w, 1.0 + i * 0.008, 0.36 + i * 0.05], [cx + w, 1.02 + i * 0.008, 0.42 + i * 0.05], m.brushed);
    }

    // table (animated X)
    const table = k.sub('table', [cx, 1.0, 0.05]);
    table.box(1.1, 0.1, 0.5, m.castIron, [0, 0.05, 0], { r: 0.008 });
    for (const z of [-0.14, 0, 0.14]) table.box(1.08, 0.012, 0.022, m.plasticBlack, [0, 0.096, z], { shadow: false });
    // vice + workpiece
    table.box(0.32, 0.1, 0.16, m.machineBlueGrey, [0, 0.15, 0], { r: 0.01 });
    table.box(0.04, 0.09, 0.15, m.brushed, [-0.1, 0.24, 0]);
    table.box(0.04, 0.09, 0.15, m.brushed, [0.1, 0.24, 0]);
    table.box(0.16, 0.08, 0.13, m.aluminium, [0, 0.24, 0], { r: 0.004 });
    table.cyl(0.012, 0.18, m.brushed, [0.25, 0.15, 0], { axis: 'x', seg: 8 });

    // spindle head (animated Z) + spindle (rotating)
    const head = k.sub('head', [cx, 1.9, -0.25]);
    head.box(0.46, 0.62, 0.5, m.machineDark, [0, 0.05, -0.06], { r: 0.02 });
    head.box(0.3, 0.3, 0.22, m.machineDark, [0, 0.45, -0.12], { r: 0.015 });
    motor(head, [0, 0.62, -0.12], 0.09, 0.26, 'z', m.machineDark);
    head.cyl(0.1, 0.14, m.machineGrey, [0, -0.3, 0.04], { seg: 24 });
    head.cyl(0.075, 0.08, m.brushed, [0, -0.41, 0.04], { seg: 24 });
    const spindle = head.sub('spindle', [0, -0.45, 0.04]);
    spindle.cyl(0.05, 0.04, m.brushed, [0, -0.02, 0], { seg: 16 });
    spindle.cyl(0.04, 0.07, m.brushed, [0, -0.075, 0], { r2: 0.022, seg: 16 });
    spindle.cyl(0.012, 0.11, m.chrome, [0, -0.165, 0], { seg: 10 });
    spindle.box(0.02, 0.08, 0.004, m.castIron, [0, -0.17, 0], { shadow: false });
    // cable/coolant hose dressed from head to column
    k.tube(
      [
        [cx + 0.2, 2.3, -0.3],
        [cx + 0.32, 2.2, -0.2],
        [cx + 0.28, 1.6, -0.05],
        [cx + 0.12, 1.45, -0.18],
      ],
      0.018,
      m.rubber,
    );

    // ── side-mount tool carousel (24 pockets) on −X
    const tcx = bx0 - 0.15;
    const tcy = 1.85;
    const tcz = -0.3;
    k.cyl(0.47, 0.3, m.machineWhite, [tcx, tcy, tcz], { axis: 'x', seg: 40, open: true });
    k.cyl(0.47, 0.02, m.machineWhite, [bx0 - 0.01, tcy, tcz], { axis: 'x', seg: 40 });
    k.torus(0.47, 0.012, m.machineGrey, [tcx - 0.15, tcy, tcz], { rot: [0, Math.PI / 2, 0], seg: 40 });
    k.cyl(0.46, 0.01, m.polycarbonate, [tcx - 0.15, tcy, tcz], { axis: 'x', seg: 40 });
    k.cyl(0.1, 0.25, m.machineDark, [tcx, tcy, tcz], { axis: 'x', seg: 20 });
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const py = tcy + Math.cos(a) * 0.36;
      const pz = tcz + Math.sin(a) * 0.36;
      k.cyl(0.028, 0.05, m.brushed, [tcx + 0.04, py, pz], { axis: 'x', seg: 10, shadow: false });
      k.cyl(0.022, 0.06, m.chrome, [tcx - 0.015, py, pz], { axis: 'x', r2: 0.012, seg: 10, shadow: false });
      k.cyl(0.008, 0.06, i % 3 ? m.castIron : m.brass, [tcx - 0.07, py, pz], { axis: 'x', seg: 6, shadow: false });
    }
    // ATC cover arm
    k.boxMM([bx0 - 0.05, tcy - 0.1, tcz + 0.35], [bx0, tcy + 0.5, tcz + 0.55], m.machineWhite, { r: 0.01 });

    // ── electrical cabinet on the back + cooling unit
    const cab = k.plain('cabinet', [cx + 0.05, 0.12, bz0 - 0.22], [0, Math.PI, 0]);
    cabinet(cab, [0, 0, 0], 1.0, 1.95, 0.42, m.machineGrey, 'CNC-A CONTROL');
    k.boxMM([cx + 0.56, 0.9, bz0 - 0.4], [cx + 0.8, 1.7, bz0 - 0.05], m.machineGrey, { r: 0.01 });
    const cool = k.plain('cooler', [cx + 0.81, 1.3, bz0 - 0.22], [0, Math.PI / 2, 0]);
    louvre(cool, [0, 0, 0], 0.26, 0.6);
    // conduit from cabinet roof to machine roof
    k.tube([[cx - 0.2, 2.08, bz0 - 0.22], [cx - 0.2, 2.6, bz0 - 0.15], [cx - 0.1, 2.5, bz0 + 0.2]], 0.03, m.plasticBlack);

    // ── chip conveyor (hinge-belt) on +X and tilting chip bin
    const hull = polyShape([
      [0.6, 0.08],
      [0.88, 0.08],
      [1.22, 0.95],
      [1.66, 0.95],
      [1.66, 1.3],
      [1.24, 1.36],
      [1.12, 1.36],
      [0.8, 0.52],
      [0.6, 0.52],
    ]);
    k.extrude(hull, 0.42, m.machineGrey, [0, 0, -0.3], { bevel: 0.01 });
    k.boxMM([1.36, 0.82, -0.47], [1.62, 0.96, -0.13], m.machineDark);
    motor(k, [1.45, 1.46, -0.3], 0.06, 0.2, 'z', m.machineBlueGrey);
    const bin = k.plain('bin', [1.44, 0, -0.3]);
    bin.extrude(polyShape([[-0.24, 0.16], [0.24, 0.16], [0.24, 0.72], [0.04, 0.8], [-0.24, 0.8]]), 0.62, m.machineBlueGrey, [0, 0, 0], { bevel: 0.008 });
    bin.boxMM([-0.22, 0.04, -0.3], [0.22, 0.16, 0.3], m.machineDark);
    for (const [x, z] of [[-0.18, -0.24], [0.18, -0.24], [-0.18, 0.24], [0.18, 0.24]] as [number, number][]) {
      bin.cyl(0.05, 0.035, m.plasticBlack, [x, 0.05, z], { axis: 'z', seg: 14 });
    }

    // ── coolant tank + pump behind the conveyor
    k.boxMM([0.72, 0.02, -1.36], [1.62, 0.56, -0.62], m.machineGrey, { r: 0.015 });
    k.boxMM([0.76, 0.56, -1.3], [1.1, 0.58, -0.9], m.treadPlate);
    motor(k, [1.36, 0.7, -1.0], 0.07, 0.22, 'x', m.machineBlueGrey);
    k.cyl(0.05, 0.16, m.machineDark, [1.36, 0.62, -1.2], { seg: 16 });
    gauge(k, [1.0, 0.72, -0.62], 0.035);
    k.tube([[1.2, 0.62, -1.2], [1.2, 1.1, -1.1], [0.9, 1.4, -0.9], [0.66, 1.5, -0.7]], 0.016, m.rubber);
    k.tube([[1.5, 0.56, -0.8], [1.5, 0.9, -0.5], [1.0, 0.86, -0.1], [0.66, 0.9, 0.0]], 0.02, m.rubber);

    // ── swing-arm HMI pendant at the front-right corner
    const piv: [number, number, number] = [bx1 + 0.02, 2.1, bz1 - 0.05];
    k.cyl(0.05, 0.16, m.machineDark, [piv[0], piv[1], piv[2]], { seg: 16 });
    k.box(0.55, 0.08, 0.08, m.machineDark, [piv[0] + 0.24, piv[1], piv[2] + 0.12], { rot: [0, -0.45, 0], r: 0.02 });
    k.cyl(0.035, 0.36, m.machineDark, [piv[0] + 0.48, piv[1] - 0.2, piv[2] + 0.24], { seg: 12 });
    const pend = k.plain('pendant', [piv[0] + 0.48, 1.42, piv[2] + 0.3], [0, -0.35, 0]);
    hmiPanel(pend, [0, 0, 0], { w: 0.5, h: 0.64, d: 0.11, title: 'CNC-A01  VMC', variant: 0 });
    pend.box(0.36, 0.03, 0.03, m.brushed, [0, -0.36, 0.06], { r: 0.01 });

    // ── stack light
    const indicator = stackLight(k, [bx1 - 0.18, top, bz1 - 0.2], 0.1);

    // ── animation
    let clock = 0;
    const tableObj = table.group;
    const headObj = head.group;
    const spindleObj = spindle.group;
    return finalize(k, ctx, NOMINAL, {
      indicator,
      labelHeight: 2.9,
      update(dt, _t, running) {
        if (!running) return;
        clock += dt;
        tableObj.position.x = cx + osc(clock, 9) * 0.22;
        tableObj.position.z = 0.05 + osc(clock, 13, 0.3) * 0.08;
        headObj.position.y = 1.9 + Math.max(-0.08, osc(clock, 4.5) * 0.1);
        spindleObj.rotation.y += dt * 60;
      },
    });
  },
};
