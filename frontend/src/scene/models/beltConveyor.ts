/**
 * 20 m powered roller + belt transfer conveyor with drive unit at the east (+X) end.
 * Nominal 20 W × 1.2 D × 1.0 H. Operator side (+Z) carries the pull-cord e-stop and control station.
 */
import * as THREE from 'three';
import { cloneWithOwnMaps } from '../materials/library';
import { Kit, polyShape } from './kit';
import { buttons, eStop, motor, nameplate, stackLight } from './parts';
import { finalize, type ModelDefinition } from './types';

const NOMINAL = { width: 20, depth: 1.2, height: 1.0 };

export const beltConveyor: ModelDefinition = {
  modelKey: 'belt_conveyor_line',
  label: 'Belt / roller conveyor',
  nominal: NOMINAL,
  build(ctx, m) {
    const k = Kit.create(m, 'conveyor');
    const xa = -9.95;
    const xb = 9.6;
    const len = xb - xa;
    const railY = 0.85;
    const frame = m.machineGrey;

    // C-channel side rails
    const chan = polyShape([
      [0, -0.07],
      [0.05, -0.07],
      [0.05, -0.062],
      [0.008, -0.062],
      [0.008, 0.062],
      [0.05, 0.062],
      [0.05, 0.07],
      [0, 0.07],
    ]);
    for (const sz of [-1, 1]) {
      const rail = k.plain(`rail${sz}`, [(xa + xb) / 2, railY, sz * 0.48], [0, sz > 0 ? Math.PI : 0, 0]);
      rail.extrude(chan, len, frame, [0, 0, 0], { axis: 'x' });
    }
    // legs + braces + feet every 2 m
    for (let x = xa + 0.3; x <= xb - 0.1; x += 2) {
      for (const sz of [-1, 1]) {
        k.box(0.06, railY - 0.07, 0.06, frame, [x, (railY - 0.07) / 2, sz * 0.45]);
        k.box(0.12, 0.012, 0.12, frame, [x, 0.006, sz * 0.45]);
        k.cyl(0.012, 0.05, m.brushed, [x, 0.03, sz * 0.45], { seg: 6 });
      }
      k.box(0.04, 0.04, 0.9, frame, [x, 0.28, 0]);
      k.box(0.04, 0.04, 0.9, frame, [x, railY - 0.1, 0]);
    }

    // roller section (west)
    const rollerEnd = -1.55;
    for (let x = xa + 0.1; x < rollerEnd; x += 0.1) {
      k.cyl(0.03, 0.9, m.galvanised, [x, 0.9, 0], { axis: 'z', seg: 10, shadow: false });
    }
    for (const sz of [-1, 1]) k.box(rollerEnd - xa, 0.012, 0.012, m.brushed, [(xa + rollerEnd) / 2, 0.9, sz * 0.455], { shadow: false });

    // belt section (east): bed, belt, drums, return
    const b0 = -1.35;
    const b1 = 8.95;
    const belt = cloneWithOwnMaps(m.belt);
    k.box(b1 - b0, 0.02, 0.86, m.galvanised, [(b0 + b1) / 2, 0.905, 0]);
    k.box(b1 - b0, 0.012, 0.84, belt, [(b0 + b1) / 2, 0.921, 0], { shadow: false });
    k.box(b1 - b0, 0.01, 0.84, m.rubber, [(b0 + b1) / 2, 0.75, 0]);
    for (const x of [b0, b1]) {
      k.cyl(0.085, 0.84, belt, [x, 0.84, 0], { axis: 'z', seg: 24 });
      k.cyl(0.02, 0.98, m.brushed, [x, 0.84, 0], { axis: 'z', seg: 8 });
    }
    for (let x = b0 + 1; x < b1; x += 1.2) k.cyl(0.03, 0.84, m.galvanised, [x, 0.73, 0], { axis: 'z', seg: 10, shadow: false });
    // side guides
    for (const sz of [-1, 1]) {
      for (let x = xa + 0.6; x < b1; x += 1.5) k.box(0.02, 0.12, 0.02, m.brushed, [x, 0.97, sz * 0.47], { shadow: false });
      k.box(len - 0.6, 0.05, 0.008, m.brushed, [(xa + b1) / 2 + 0.3, 1.02, sz * 0.465]);
    }

    // drive unit under the east end: shaft-mounted gearbox + motor + guard
    k.box(0.32, 0.3, 0.26, m.machineBlueGrey, [b1 + 0.05, 0.62, 0.62], { r: 0.02 });
    motor(k, [b1 + 0.05, 0.62, 0.95], 0.1, 0.34, 'z');
    k.boxMM([b1 - 0.2, 0.72, 0.43], [b1 + 0.3, 1.0, 0.52], m.safetyYellow, { r: 0.01 });
    nameplate(k, 'BC-1200', [b1 - 0.6, 0.85, 0.555], 0.24);

    // pull-cord e-stop along the operator side
    const cordZ = 0.6;
    k.cyl(0.003, xb - xa - 0.6, m.signalRed, [(xa + xb) / 2, 1.0, cordZ], { axis: 'x', seg: 5, shadow: false });
    for (let x = xa + 2; x < xb - 1; x += 3) {
      k.box(0.02, 0.2, 0.02, m.brushed, [x, 0.92, cordZ - 0.05], { shadow: false });
      k.torus(0.012, 0.003, m.brushed, [x, 1.0, cordZ], { rot: [0, Math.PI / 2, 0], seg: 10 });
    }
    for (const x of [xa + 0.3, xb - 0.5]) {
      k.box(0.12, 0.16, 0.1, m.safetyYellow, [x, 1.0, cordZ - 0.02], { r: 0.012 });
      k.cyl(0.015, 0.04, m.signalRed, [x + (x < 0 ? 0.08 : -0.08), 1.0, cordZ - 0.02], { axis: 'x', seg: 8 });
    }
    // photo-eyes + reflectors
    for (const x of [-1.8, 8.3]) {
      k.box(0.05, 0.06, 0.04, m.machineDark, [x, 1.02, 0.5]);
      k.box(0.04, 0.05, 0.01, m.signalRed, [x, 1.02, -0.47], { shadow: false });
    }

    // control station at the drive end
    k.box(0.06, 0.86, 0.06, m.machineDark, [xb + 0.05, 0.43, 0.55]);
    const st = k.plain('station', [xb + 0.05, 0.98, 0.55]);
    st.box(0.3, 0.26, 0.14, m.machineGrey, [0, 0, 0], { r: 0.012 });
    buttons(st, [-0.05, 0.05, 0.07], 3, 0.06);
    eStop(st, [0.08, -0.06, 0.07], 0.022);
    const indicator = stackLight(k, [xb + 0.05, 1.11, 0.55], 0.02);
    k.tube([[xb + 0.05, 0.1, 0.55], [xb, 0.08, 0.7], [b1 + 0.1, 0.5, 0.9]], 0.012, m.plasticBlack);

    // totes (each a small animated group)
    const totes: THREE.Group[] = [];
    const nT = 7;
    for (let i = 0; i < nT; i++) {
      const t = k.sub(`tote${i}`, [0, 0.93, 0]);
      const mat = i % 3 === 2 ? m.toteGrey : m.toteBlue;
      t.box(0.6, 0.02, 0.4, mat, [0, 0.01, 0]);
      t.box(0.6, 0.22, 0.015, mat, [0, 0.12, 0.193]);
      t.box(0.6, 0.22, 0.015, mat, [0, 0.12, -0.193]);
      t.box(0.015, 0.22, 0.4, mat, [0.293, 0.12, 0]);
      t.box(0.015, 0.22, 0.4, mat, [-0.293, 0.12, 0]);
      t.box(0.62, 0.02, 0.42, mat, [0, 0.235, 0], { r: 0.008 });
      if (i % 2 === 0) t.box(0.4, 0.12, 0.28, m.cardboard, [0, 0.08, 0], { r: 0.005 });
      else for (const dx of [-0.13, 0, 0.13]) t.cyl(0.05, 0.12, m.aluminium, [dx, 0.08, 0], { seg: 14 });
      totes.push(t.group);
    }

    const speed = 0.35;
    const spacing = len / nT;
    let clock = 0;
    const tex = belt.map;
    const rep = tex ? tex.repeat.x : 2;
    return finalize(k, ctx, NOMINAL, {
      indicator,
      labelHeight: 1.3,
      update(dt, _t, running) {
        if (running) clock += dt;
        if (tex && running) tex.offset.x -= speed * rep * dt;
        totes.forEach((g, i) => {
          const d = (clock * speed + i * spacing) % len;
          g.position.x = xa + 0.35 + d * ((len - 0.8) / len);
          const edge = Math.min(d, len - d);
          g.scale.setScalar(Math.min(1, Math.max(0.001, edge / 0.4)));
        });
      },
    });
  },
};
