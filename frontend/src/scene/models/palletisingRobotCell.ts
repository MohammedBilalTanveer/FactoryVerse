/**
 * 4-axis palletising robot cell with vacuum gripper, roller infeed and two pallet stations.
 * Nominal 5 × 5 × 3. Infeed enters from −X at z +1.0; pallet A (+X,+Z), pallet B (+X,−Z);
 * operator panel on the +Z (operator) fence.
 */
import * as THREE from 'three';
import { Kit } from './kit';
import { cabinet, carton, euroPallet, fenceRun, hmiPanel, motor, stackLight } from './parts';
import { finalize, type ModelDefinition } from './types';

const NOMINAL = { width: 5, depth: 5, height: 3 };
const CART: [number, number, number] = [0.4, 0.28, 0.3];

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

export const palletisingRobotCell: ModelDefinition = {
  modelKey: 'palletising_robot_cell',
  label: 'Palletising robot cell',
  nominal: NOMINAL,
  build(ctx, m) {
    const k = Kit.create(m, 'palletiser');
    const F = 2.45;
    const o = m.safetyYellow;

    // fencing with infeed opening (−X) and pallet exits (+X) guarded by light curtains
    fenceRun(k, [-F, -F], [F, -F]);
    fenceRun(k, [-F, F], [F, F]);
    fenceRun(k, [-F, -F], [-F, F], { gaps: [[3.0, 4.2]] });
    fenceRun(k, [F, -F], [F, F], { gaps: [[0.5, 1.9], [3.0, 4.4]] });
    for (const z of [-1.95, -0.55, 0.55, 1.95]) {
      k.boxMM([F - 0.04, 0.05, z - 0.035], [F + 0.04, 1.8, z + 0.035], m.safetyYellow, { r: 0.006 });
      k.boxMM([F - 0.03, 0.12, z - 0.04 * Math.sign(-z)], [F + 0.03, 1.72, z - 0.036 * Math.sign(-z)], m.plasticBlack, { shadow: false });
    }

    // infeed roller conveyor
    const iz = 1.0;
    const ix0 = -2.5;
    const ix1 = -0.95;
    for (const sz of [-1, 1]) {
      k.box(ix1 - ix0, 0.1, 0.04, m.machineGrey, [(ix0 + ix1) / 2, 0.72, iz + sz * 0.34]);
      for (const x of [ix0 + 0.15, ix1 - 0.15]) k.box(0.05, 0.67, 0.05, m.machineGrey, [x, 0.335, iz + sz * 0.32]);
    }
    for (let x = ix0 + 0.06; x < ix1; x += 0.08) k.cyl(0.025, 0.66, m.galvanised, [x, 0.76, iz], { axis: 'z', seg: 10, shadow: false });
    k.box(0.04, 0.12, 0.7, m.machineDark, [ix1 + 0.02, 0.84, iz]);
    motor(k, [-1.8, 0.5, iz + 0.45], 0.06, 0.18, 'z');
    carton(k, [-2.2, 0.785, iz], CART);
    carton(k, [-1.7, 0.785, iz], CART);
    const nextCarton = k.sub('next', [-1.17, 0.785, iz]);
    carton(nextCarton, [0, 0, 0], CART);

    // pallet stations
    const pa: [number, number] = [1.35, 1.2];
    const pb: [number, number] = [1.35, -1.2];
    euroPallet(k, [pa[0], 0, pa[1]], Math.PI / 2);
    euroPallet(k, [pb[0], 0, pb[1]], Math.PI / 2);
    const slots: [number, number][] = [];
    for (const dx of [-0.2, 0.2]) for (const dz of [-0.45, 0, 0.45]) slots.push([dx, dz]);
    const layerH = CART[1];
    for (let layer = 0; layer < 2; layer++) {
      for (const [dx, dz] of slots) carton(k, [pa[0] + dx, 0.144 + layer * layerH, pa[1] + dz], [0.38, CART[1], 0.44]);
    }
    for (const [dx, dz] of slots) carton(k, [pb[0] + dx, 0.144, pb[1] + dz], [0.38, CART[1], 0.44]);
    const topY = 0.144 + 2 * layerH;
    const slotGroups = slots.map(([dx, dz], i) => {
      const s = k.sub(`slot${i}`, [pa[0] + dx, topY, pa[1] + dz]);
      carton(s, [0, 0, 0], [0.38, CART[1], 0.44]);
      return s.group;
    });

    // robot base
    const rx = -0.25;
    const rz = 0.0;
    k.boxMM([rx - 0.45, 0, rz - 0.45], [rx + 0.45, 0.05, rz + 0.45], m.machineDark);
    k.boxMM([rx - 0.35, 0.05, rz - 0.35], [rx + 0.35, 0.4, rz + 0.35], m.machineDark, { r: 0.01 });
    k.cyl(0.36, 0.2, o, [rx, 0.5, rz], { seg: 32, r2: 0.4 });

    const j1 = k.sub('j1', [rx, 0.6, rz]);
    j1.box(0.7, 0.35, 0.62, o, [0.0, 0.18, 0], { r: 0.06 });
    j1.cyl(0.14, 0.2, m.machineDark, [-0.2, 0.42, 0.25], { seg: 16 });
    j1.cyl(0.2, 0.5, o, [0.15, 0.4, 0], { axis: 'z', seg: 28 });
    j1.cyl(0.12, 0.16, m.machineDark, [0.15, 0.4, 0.33], { axis: 'z', seg: 18 });
    const L1 = 1.15;
    const L2 = 1.55;
    const lower = j1.sub('lower', [0.15, 0.4, 0]);
    lower.box(0.2, L1, 0.16, o, [0, L1 / 2, 0], { r: 0.05 });
    lower.box(0.3, 0.32, 0.2, m.machineDark, [-0.12, -0.12, 0], { r: 0.03 }); // counterweight
    lower.cyl(0.015, L1, m.chrome, [-0.12, L1 / 2, 0.12], { seg: 8 }); // parallel link
    const upper = lower.sub('upper', [0, L1, 0]);
    upper.cyl(0.11, 0.24, o, [0, 0, 0], { axis: 'z', seg: 20 });
    upper.box(L2 + 0.2, 0.17, 0.14, o, [L2 / 2 - 0.1, 0, 0], { r: 0.05 });
    upper.cyl(0.012, L2, m.chrome, [L2 / 2, 0.12, 0.1], { axis: 'x', seg: 8 });
    const wrist = upper.sub('wrist', [L2, 0, 0]);
    wrist.cyl(0.08, 0.16, o, [0, -0.06, 0], { seg: 18 });
    const tool = wrist.sub('tool', [0, -0.16, 0]);
    tool.cyl(0.05, 0.12, m.machineDark, [0, -0.04, 0], { seg: 14 });
    tool.box(0.62, 0.05, 0.46, m.aluminium, [0, -0.13, 0], { r: 0.008 });
    tool.box(0.2, 0.08, 0.12, m.pipeBlue, [0, -0.07, 0.15], { r: 0.01 });
    for (const dx of [-0.22, -0.075, 0.075, 0.22]) {
      for (const dz of [-0.14, 0.0, 0.14]) tool.cyl(0.03, 0.04, m.rubber, [dx, -0.175, dz], { seg: 10, r2: 0.035, shadow: false });
    }
    const carried = tool.sub('carried', [0, -0.195 - CART[1], 0]);
    carton(carried, [0, 0, 0], [0.38, CART[1], 0.44]);
    j1.tube([[0.0, 0.3, -0.25], [0.2, 0.9, -0.2], [0.35, 1.5, -0.1], [0.9, 1.65, -0.08]], 0.025, m.plasticBlack, { seg: 30 });

    // control cabinet (back-left, inside guarding) and operator panel on the front fence
    const cab = k.plain('cab', [-1.6, 0, -2.1]);
    cabinet(cab, [0, 0, 0], 0.9, 1.8, 0.4, m.machineGrey, 'PALLETISER');
    k.box(0.06, 1.2, 0.06, m.machineDark, [-1.6, 0.6, F + 0.08]);
    const op = k.plain('op', [-1.6, 1.35, F + 0.12]);
    hmiPanel(op, [0, 0, 0], { w: 0.4, h: 0.44, d: 0.1, title: 'PACK-R01', variant: 4, keypad: false });
    const indicator = stackLight(k, [F, 2.2, F], 0.12);

    // ── animation: IK for the 2-link arm keeps the tool vertical (4-axis palletiser)
    const shoulder = { x: 0.15, y: 0.6 + 0.4 };
    const pick = { x: -1.17 - rx, z: iz - rz, y: 0.785 + CART[1] };
    const toolDrop = 0.16 + 0.195; // wrist → cup face
    const solve = (R: number, cupY: number) => {
      const wx = R - shoulder.x;
      const wy = cupY + toolDrop - shoulder.y;
      const D = Math.min(L1 + L2 - 0.02, Math.max(0.3, Math.hypot(wx, wy)));
      const a = Math.atan2(wy, wx) + Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + D * D - L2 * L2) / (2 * L1 * D))));
      const ex = Math.cos(a) * L1;
      const ey = Math.sin(a) * L1;
      const b = Math.atan2(wy - ey, wx - ex);
      return { a, b };
    };
    const tmp = new THREE.Vector2();
    let clock = 0;
    const j1o = j1.group;
    const lo = lower.group;
    const up = upper.group;
    const wr = wrist.group;
    const carriedObj = carried.group;
    const nextObj = nextCarton.group;
    return finalize(k, ctx, NOMINAL, {
      indicator,
      labelHeight: 3.1,
      update(dt, _t, running) {
        if (running) clock += dt;
        const cycleLen = 11;
        const n = Math.floor(clock / cycleLen);
        const p = (clock % cycleLen) / cycleLen;
        const slot = n % (slots.length + 1);
        const target = slots[Math.min(slot, slots.length - 1)];
        const place = { x: pa[0] + target[0] - rx, z: pa[1] + target[1] - rz, y: topY + CART[1] + 0.002 };
        const yawPick = Math.atan2(-pick.z, pick.x);
        const yawPlace = Math.atan2(-place.z, place.x);
        const Rpick = tmp.set(pick.x, pick.z).length();
        const Rplace = tmp.set(place.x, place.z).length();
        const clear = 1.75;
        let yaw: number;
        let R: number;
        let cupY: number;
        let holding: boolean;
        if (p < 0.12) {
          const s = ease(p / 0.12);
          yaw = yawPick;
          R = Rpick;
          cupY = clear + (pick.y - clear) * s;
          holding = false;
        } else if (p < 0.2) {
          yaw = yawPick;
          R = Rpick;
          cupY = pick.y;
          holding = p > 0.16;
        } else if (p < 0.5) {
          const s = ease((p - 0.2) / 0.3);
          yaw = yawPick + (yawPlace - yawPick) * s;
          R = Rpick + (Rplace - Rpick) * s;
          cupY = pick.y + (clear - pick.y) * Math.min(1, s * 2.5);
          if (s > 0.6) cupY = clear + (place.y - clear) * ((s - 0.6) / 0.4) * 0.6;
          holding = true;
        } else if (p < 0.62) {
          const s = ease((p - 0.5) / 0.12);
          yaw = yawPlace;
          R = Rplace;
          const from = clear + (place.y - clear) * 0.6;
          cupY = from + (place.y - from) * s;
          holding = true;
        } else {
          const s = ease((p - 0.62) / 0.38);
          yaw = yawPlace + (yawPick - yawPlace) * s;
          R = Rplace + (Rpick - Rplace) * s;
          cupY = place.y + (clear - place.y) * Math.min(1, s * 3);
          holding = false;
        }
        const { a, b } = solve(R, cupY);
        j1o.rotation.y = yaw;
        lo.rotation.z = a - Math.PI / 2;
        up.rotation.z = b - (a - Math.PI / 2);
        wr.rotation.z = -b;
        carriedObj.visible = holding;
        nextObj.visible = !holding && p < 0.2;
        slotGroups.forEach((g, i) => (g.visible = i < slot || (i === slot && p >= 0.62)));
      },
    });
  },
};
