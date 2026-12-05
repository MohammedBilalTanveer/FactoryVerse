"""2-D plan geometry (X/Z, metres) for layout validation and approach-node generation."""
from __future__ import annotations

import math

Pt = tuple[float, float]


def rect_of(g: dict | list | None) -> tuple[float, float, float, float] | None:
    if isinstance(g, dict) and g.get("kind", "RECT") == "RECT":
        try:
            return float(g["x0"]), float(g["z0"]), float(g["x1"]), float(g["z1"])
        except (KeyError, TypeError, ValueError):
            return None
    if isinstance(g, (list, tuple)) and len(g) == 4:
        return tuple(float(v) for v in g)  # type: ignore[return-value]
    return None


def finite_pos(*vals) -> bool:
    return all(isinstance(v, (int, float)) and math.isfinite(v) and v > 0 for v in vals)


def rect_inside(inner, outer, tol: float = 0.01) -> bool:
    return (inner[0] >= outer[0] - tol and inner[1] >= outer[1] - tol and inner[2] <= outer[2] + tol
            and inner[3] <= outer[3] + tol)


def rect_overlap_area(a, b) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    return w * h if w > 0 and h > 0 else 0.0


def footprint_corners(x: float, z: float, width: float, depth: float, rot_deg: float) -> list[Pt]:
    """Corners of an asset footprint (width along local X, depth along local Z) rotated about +Y."""
    r = math.radians(rot_deg or 0.0)
    c, s = math.cos(r), math.sin(r)
    out = []
    for dx, dz in ((-width / 2, -depth / 2), (width / 2, -depth / 2), (width / 2, depth / 2), (-width / 2, depth / 2)):
        # three.js Y rotation: x' = x cos + z sin ; z' = -x sin + z cos
        out.append((x + dx * c + dz * s, z - dx * s + dz * c))
    return out


def bbox(pts: list[Pt]) -> tuple[float, float, float, float]:
    xs, zs = [p[0] for p in pts], [p[1] for p in pts]
    return min(xs), min(zs), max(xs), max(zs)


def _axes(poly: list[Pt]) -> list[Pt]:
    out = []
    for i in range(len(poly)):
        (x0, z0), (x1, z1) = poly[i], poly[(i + 1) % len(poly)]
        ex, ez = x1 - x0, z1 - z0
        n = math.hypot(ex, ez) or 1.0
        out.append((-ez / n, ex / n))
    return out


def polys_intersect(a: list[Pt], b: list[Pt], eps: float = 1e-6) -> bool:
    """Separating-axis test for convex polygons; touching edges do not count as intersecting."""
    for ax, az in _axes(a) + _axes(b):
        pa = [p[0] * ax + p[1] * az for p in a]
        pb = [p[0] * ax + p[1] * az for p in b]
        if max(pa) <= min(pb) + eps or max(pb) <= min(pa) + eps:
            return False
    return True


def rect_poly(r) -> list[Pt]:
    return [(r[0], r[1]), (r[2], r[1]), (r[2], r[3]), (r[0], r[3])]


def _seg_point_dist(p: Pt, a: Pt, b: Pt) -> float:
    ax, az = a
    bx, bz = b
    dx, dz = bx - ax, bz - az
    L2 = dx * dx + dz * dz
    t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((p[0] - ax) * dx + (p[1] - az) * dz) / L2))
    return math.hypot(p[0] - (ax + t * dx), p[1] - (az + t * dz))


def _segs_cross(a: Pt, b: Pt, c: Pt, d: Pt) -> bool:
    def orient(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    o1, o2, o3, o4 = orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)
    return (o1 * o2 < 0) and (o3 * o4 < 0)


def poly_segment_distance(poly: list[Pt], a: Pt, b: Pt) -> float:
    edges = [(poly[i], poly[(i + 1) % len(poly)]) for i in range(len(poly))]
    if any(_segs_cross(p, q, a, b) for p, q in edges):
        return 0.0
    d = min(_seg_point_dist(p, a, b) for p in poly)
    d = min(d, *(_seg_point_dist(a, p, q) for p, q in edges), *(_seg_point_dist(b, p, q) for p, q in edges))
    return d


def point_in_rect(x: float, z: float, r, tol: float = 0.01) -> bool:
    return r[0] - tol <= x <= r[2] + tol and r[1] - tol <= z <= r[3] + tol


def seg_wall_overlap(a: Pt, b: Pt, w0: Pt, w1: Pt, thickness: float) -> tuple[float, float] | None:
    """Portion of segment a-b lying inside the wall slab (w0-w1, `thickness` wide), as the (u_min, u_max) range
    in metres measured along the wall from w0. None when the segment does not enter the slab. Exact
    (Liang-Barsky clip in wall-local coordinates); merely touching the slab surface does not count."""
    L = math.hypot(w1[0] - w0[0], w1[1] - w0[1])
    if L <= 0:
        return None
    ux, uz = (w1[0] - w0[0]) / L, (w1[1] - w0[1]) / L

    def local(p: Pt) -> Pt:
        dx, dz = p[0] - w0[0], p[1] - w0[1]
        return dx * ux + dz * uz, -dx * uz + dz * ux

    (au, av), (bu, bv) = local(a), local(b)
    h = max(thickness / 2 - 1e-6, 0.0)
    t0, t1 = 0.0, 1.0
    for p, q in ((-(bu - au), au), ((bu - au), L - au), (-(bv - av), av + h), ((bv - av), h - av)):
        if abs(p) < 1e-12:
            if q < 0:
                return None
            continue
        r = q / p
        if p < 0:
            if r > t1:
                return None
            t0 = max(t0, r)
        else:
            if r < t0:
                return None
            t1 = min(t1, r)
    if t0 > t1:
        return None
    u0, u1 = au + t0 * (bu - au), au + t1 * (bu - au)
    return min(u0, u1), max(u0, u1)
