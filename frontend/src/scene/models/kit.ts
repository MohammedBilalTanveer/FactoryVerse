/**
 * Tiny imperative modelling kit for parametric hero assets. Parts are plain meshes added to a
 * group; `mergeStatic` later collapses them per material. Sub-kits (`sub`) are animated
 * sub-assemblies merged on their own.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { MaterialLibrary } from '../materials/library';

export type V3 = [number, number, number];
export type Axis = 'x' | 'y' | 'z';

export interface PartOpts {
  rot?: V3;
  keepUV?: boolean;
  /** default true */
  shadow?: boolean;
  name?: string;
  noMerge?: boolean;
}

function orient(geo: THREE.BufferGeometry, axis: Axis | undefined): THREE.BufferGeometry {
  if (axis === 'x') geo.rotateZ(-Math.PI / 2);
  else if (axis === 'z') geo.rotateX(Math.PI / 2);
  return geo;
}

export class Kit {
  readonly group: THREE.Group;
  readonly m: MaterialLibrary;

  constructor(group: THREE.Group, m: MaterialLibrary) {
    this.group = group;
    this.m = m;
  }

  static create(m: MaterialLibrary, name = 'model'): Kit {
    const g = new THREE.Group();
    g.name = name;
    return new Kit(g, m);
  }

  /** Child sub-assembly (animated part) — merged separately, keeps its own transform. */
  sub(name: string, pos: V3 = [0, 0, 0], rot?: V3): Kit {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(...pos);
    if (rot) g.rotation.set(...rot);
    g.userData.mergeRoot = true;
    this.group.add(g);
    return new Kit(g, this.m);
  }

  /** Plain (non-merge-root) child group, e.g. to instance a repeated sub-assembly. */
  plain(name: string, pos: V3 = [0, 0, 0], rot?: V3): Kit {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(...pos);
    if (rot) g.rotation.set(...rot);
    this.group.add(g);
    return new Kit(g, this.m);
  }

  mesh(geo: THREE.BufferGeometry, mat: THREE.Material, pos: V3 = [0, 0, 0], o: PartOpts = {}): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...pos);
    if (o.rot) mesh.rotation.set(...o.rot);
    mesh.castShadow = o.shadow !== false && !(mat as THREE.MeshStandardMaterial).transparent;
    mesh.receiveShadow = true;
    if (o.keepUV) mesh.userData.keepUV = true;
    if (o.noMerge) mesh.userData.noMerge = true;
    if (o.name) mesh.name = o.name;
    this.group.add(mesh);
    return mesh;
  }

  /** Box centred at pos. `r` = edge bevel radius (rounded box). */
  box(w: number, h: number, d: number, mat: THREE.Material, pos: V3, o: PartOpts & { r?: number; seg?: number } = {}): THREE.Mesh {
    const r = o.r ?? 0;
    const geo =
      r > 0 && r < Math.min(w, h, d) / 2
        ? new RoundedBoxGeometry(w, h, d, o.seg ?? 2, r)
        : new THREE.BoxGeometry(w, h, d);
    return this.mesh(geo, mat, pos, o);
  }

  /** Box between two corners. */
  boxMM(min: V3, max: V3, mat: THREE.Material, o: PartOpts & { r?: number; seg?: number } = {}): THREE.Mesh {
    return this.box(
      Math.abs(max[0] - min[0]),
      Math.abs(max[1] - min[1]),
      Math.abs(max[2] - min[2]),
      mat,
      [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
      o,
    );
  }

  /** Cylinder (default along Y) centred at pos. */
  cyl(
    r: number,
    len: number,
    mat: THREE.Material,
    pos: V3,
    o: PartOpts & { r2?: number; seg?: number; axis?: Axis; open?: boolean; thetaStart?: number; thetaLength?: number } = {},
  ): THREE.Mesh {
    const geo = new THREE.CylinderGeometry(
      r,
      o.r2 ?? r,
      len,
      o.seg ?? 20,
      1,
      o.open ?? false,
      o.thetaStart ?? 0,
      o.thetaLength ?? Math.PI * 2,
    );
    return this.mesh(orient(geo, o.axis), mat, pos, o);
  }

  sphere(r: number, mat: THREE.Material, pos: V3, o: PartOpts & { seg?: number; phiLength?: number; thetaLength?: number } = {}): THREE.Mesh {
    const s = o.seg ?? 16;
    const geo = new THREE.SphereGeometry(r, s, Math.max(6, Math.round(s * 0.66)), 0, o.phiLength ?? Math.PI * 2, 0, o.thetaLength ?? Math.PI);
    return this.mesh(geo, mat, pos, o);
  }

  torus(r: number, tube: number, mat: THREE.Material, pos: V3, o: PartOpts & { seg?: number; arc?: number } = {}): THREE.Mesh {
    const geo = new THREE.TorusGeometry(r, tube, 8, o.seg ?? 24, o.arc ?? Math.PI * 2);
    return this.mesh(geo, mat, pos, o);
  }

  /** Swept tube through points (hoses, cables, pipes with bends). */
  tube(pts: V3[], r: number, mat: THREE.Material, o: PartOpts & { seg?: number; radial?: number; tension?: number; poly?: boolean } = {}): THREE.Mesh {
    const vs = pts.map((p) => new THREE.Vector3(...p));
    let curve: THREE.Curve<THREE.Vector3>;
    if (o.poly) {
      const path = new THREE.CurvePath<THREE.Vector3>();
      for (let i = 1; i < vs.length; i++) path.add(new THREE.LineCurve3(vs[i - 1], vs[i]));
      curve = path;
    } else {
      curve = new THREE.CatmullRomCurve3(vs, false, 'catmullrom', o.tension ?? 0.5);
    }
    const geo = new THREE.TubeGeometry(curve, o.seg ?? Math.max(8, pts.length * 10), r, o.radial ?? 8, false);
    return this.mesh(geo, mat, [0, 0, 0], o);
  }

  /** Revolved profile [radius, y][] around Y. */
  lathe(profile: [number, number][], mat: THREE.Material, pos: V3, o: PartOpts & { seg?: number; axis?: Axis } = {}): THREE.Mesh {
    const geo = new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      o.seg ?? 32,
    );
    return this.mesh(orient(geo, o.axis), mat, pos, o);
  }

  /**
   * Extrude a 2D shape (in the XY plane) by `depth` along Z, centred on Z, then oriented so the
   * extrusion runs along `axis` (default z). Optional bevel gives realistic soft edges.
   */
  extrude(shape: THREE.Shape, depth: number, mat: THREE.Material, pos: V3, o: PartOpts & { axis?: Axis; bevel?: number; curveSeg?: number } = {}): THREE.Mesh {
    const bevel = o.bevel ?? 0;
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.0001, depth - bevel * 2),
      bevelEnabled: bevel > 0,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelSegments: bevel > 0 ? 2 : 0,
      curveSegments: o.curveSeg ?? 8,
    });
    geo.translate(0, 0, -depth / 2 + bevel);
    if (o.axis === 'x') geo.rotateY(Math.PI / 2);
    else if (o.axis === 'y') geo.rotateX(-Math.PI / 2);
    return this.mesh(geo, mat, pos, o);
  }

  /** Rolled I/H section of length `len` along `axis`, centred at pos. h = depth, b = flange width. */
  ibeam(len: number, h: number, b: number, tw: number, tf: number, mat: THREE.Material, pos: V3, o: PartOpts & { axis?: Axis } = {}): THREE.Mesh {
    const s = new THREE.Shape();
    const hb = b / 2;
    const hh = h / 2;
    const hw = tw / 2;
    s.moveTo(-hb, -hh);
    s.lineTo(hb, -hh);
    s.lineTo(hb, -hh + tf);
    s.lineTo(hw, -hh + tf);
    s.lineTo(hw, hh - tf);
    s.lineTo(hb, hh - tf);
    s.lineTo(hb, hh);
    s.lineTo(-hb, hh);
    s.lineTo(-hb, hh - tf);
    s.lineTo(-hw, hh - tf);
    s.lineTo(-hw, -hh + tf);
    s.lineTo(-hb, -hh + tf);
    s.closePath();
    return this.extrude(s, len, mat, pos, o);
  }

  /** Flat textured plane facing +Z (labels, screens). Keeps its own UVs. */
  plane(w: number, h: number, mat: THREE.Material, pos: V3, o: PartOpts = {}): THREE.Mesh {
    return this.mesh(new THREE.PlaneGeometry(w, h), mat, pos, { shadow: false, ...o, keepUV: true });
  }

  /** Row of hex bolt heads on a face. `normal` axis the bolts protrude along. */
  bolts(points: V3[], r: number, mat: THREE.Material, normal: Axis = 'z', len = 0.012): void {
    for (const p of points) this.cyl(r, len, mat, p, { axis: normal, seg: 6, shadow: false });
  }
}

/** Rounded-rectangle 2D shape helper (for extruded panels / doors). */
export function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  const rr = Math.min(r, w / 2, h / 2);
  s.moveTo(x + rr, y);
  s.lineTo(x + w - rr, y);
  s.quadraticCurveTo(x + w, y, x + w, y + rr);
  s.lineTo(x + w, y + h - rr);
  s.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  s.lineTo(x + rr, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - rr);
  s.lineTo(x, y + rr);
  s.quadraticCurveTo(x, y, x + rr, y);
  return s;
}

/** Polygon shape from points. */
export function polyShape(pts: [number, number][]): THREE.Shape {
  const s = new THREE.Shape();
  pts.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
  s.closePath();
  return s;
}
