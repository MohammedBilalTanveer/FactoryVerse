"""Multi-floor A* routing over nav_nodes / nav_edges (MULTI_FLOOR_NAVIGATION_SPEC.md).

Edge cost by type (every cost ≥ the 3-D Euclidean distance, so the Euclidean heuristic stays admissible):
WALK = cost_m or distance · DOOR = +0.5 m · STAIRS = horizontal run + 2 × rise ·
ELEVATOR = rise + travelTimeS × 1.0 m/s + 8 m wait · ACCESS_TRANSITION = distance.
Floors connect only through STAIRS/ELEVATOR edges. `avoid` / `prefer` multiply costs by 10 (never connectivity).
"""
from __future__ import annotations

import heapq
import math
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError, not_found, validation
from app.models import Asset, Floor, NavEdge, NavNode, Site, Space, StructuralElement, Zone

EYE_HEIGHT = 1.7
PENALTY = 10.0
DOOR_EXTRA_M = 0.5
ELEVATOR_WAIT_M = 8.0
ELEVATOR_SPEED_MPS = 1.0
VERTICAL = ("STAIRS", "ELEVATOR")


@dataclass
class Edge:
    to: str
    type: str = "WALK"
    cost_m: float | None = None
    element_id: str | None = None
    permission: str | None = None
    restricted: bool = False
    label: str | None = None


@dataclass
class Graph:
    nodes: dict[str, NavNode]
    adj: dict[str, list[Edge]] = field(default_factory=dict)
    elements: dict[str, StructuralElement] = field(default_factory=dict)


def load_graph(db: Session) -> Graph:
    nodes = {n.id: n for n in db.execute(select(NavNode)).scalars()}
    g = Graph(nodes=nodes, adj={nid: [] for nid in nodes},
              elements={e.id: e for e in db.execute(select(StructuralElement)).scalars()})
    for e in db.execute(select(NavEdge).order_by(NavEdge.id)).scalars():
        label = (e.metadata_ or {}).get("label")
        kw = dict(type=e.edge_type or "WALK", cost_m=e.cost_m, element_id=e.structural_element_id,
                  permission=e.required_permission, restricted=e.restricted, label=label)
        g.adj[e.from_node_id].append(Edge(to=e.to_node_id, **kw))
        if e.bidirectional:
            g.adj[e.to_node_id].append(Edge(to=e.from_node_id, **kw))
    return g


def _dist(a: NavNode, b: NavNode) -> float:
    return math.dist((a.x, a.y, a.z), (b.x, b.y, b.z))


def edge_cost(g: Graph, a: NavNode, b: NavNode, e: Edge) -> float:
    d = _dist(a, b)
    if e.type == "STAIRS":
        horiz = math.hypot(a.x - b.x, a.z - b.z)
        c = horiz + 2 * abs(a.y - b.y)
    elif e.type == "ELEVATOR":
        rise = abs(a.y - b.y)
        el = g.elements.get(e.element_id) if e.element_id else None
        travel = float(((el.properties or {}) if el else {}).get("travelTimeS") or rise / ELEVATOR_SPEED_MPS)
        c = rise + travel * ELEVATOR_SPEED_MPS + ELEVATOR_WAIT_M
    elif e.type == "DOOR":
        c = (e.cost_m if e.cost_m is not None else d) + DOOR_EXTRA_M
    else:  # WALK, ACCESS_TRANSITION
        c = e.cost_m if e.cost_m is not None else d
    return max(c, d)  # admissibility guard


def _usable(e: Edge, permissions: set[str] | None, ignore_restrictions: bool) -> bool:
    if ignore_restrictions:
        return True
    if e.restricted:
        return False
    return e.permission is None or (permissions is not None and e.permission in permissions)


def astar(g: Graph, start: str, goal: str, *, avoid: set[str] | None = None, prefer: str | None = None,
          permissions: set[str] | None = None, ignore_restrictions: bool = False) -> list[str] | None:
    nodes = g.nodes
    if start == goal:
        return [start]
    penal = set(avoid or ())
    if prefer == "ELEVATOR":
        penal.add("STAIRS")
    elif prefer == "STAIRS":
        penal.add("ELEVATOR")
    open_heap: list[tuple[float, float, str]] = [(_dist(nodes[start], nodes[goal]), 0.0, start)]
    came: dict[str, str] = {}
    best: dict[str, float] = {start: 0.0}
    closed: set[str] = set()
    while open_heap:
        _, cost, cur = heapq.heappop(open_heap)
        if cur == goal:
            path = [cur]
            while cur in came:
                cur = came[cur]
                path.append(cur)
            return path[::-1]
        if cur in closed:
            continue
        closed.add(cur)
        steps: dict[str, float] = {}
        for e in g.adj.get(cur, []):
            if e.to not in nodes or not _usable(e, permissions, ignore_restrictions):
                continue
            c = edge_cost(g, nodes[cur], nodes[e.to], e) * (PENALTY if e.type in penal else 1.0)
            if c < steps.get(e.to, math.inf):
                steps[e.to] = c
        for nb in sorted(steps):
            ng = cost + steps[nb]
            if ng < best.get(nb, math.inf):
                best[nb] = ng
                came[nb] = cur
                heapq.heappush(open_heap, (ng + _dist(nodes[nb], nodes[goal]), ng, nb))
    return None


def path_cost(g: Graph, path: list[str], **kw) -> float:
    return sum(min(edge_cost(g, g.nodes[a], g.nodes[b], e) for e in g.adj[a] if e.to == b)
               for a, b in zip(path, path[1:]))


def _edge_between(g: Graph, a: str, b: str, permissions: set[str] | None) -> Edge:
    cands = [e for e in g.adj[a] if e.to == b and _usable(e, permissions, False)] or \
            [e for e in g.adj[a] if e.to == b]
    return min(cands, key=lambda e: edge_cost(g, g.nodes[a], g.nodes[b], e))


def vec(x: float, y: float, z: float) -> dict:
    return {"x": round(x, 3), "y": round(y, 3), "z": round(z, 3)}


def asset_look_at(a: Asset) -> dict:
    h = float((a.footprint or {}).get("height", 2.0))
    return vec(a.pos_x, min(h / 2, 1.5), a.pos_z)


def navigation_target(a: Asset) -> dict:
    return {"assetId": a.asset_id, "navNodeId": a.nav_node_id, "viewPosition": vec(a.view_x, a.view_y, a.view_z),
            "lookAt": asset_look_at(a)}


def default_start_node(db: Session) -> str | None:
    s = db.execute(select(Site).order_by(Site.id).limit(1)).scalar_one_or_none()
    return (s.settings or {}).get("defaultStartNodeId") if s else None


# ───────────── segments ─────────────
def build_segments(db: Session, g: Graph, path: list[str], permissions: set[str] | None) -> list[dict]:
    floors = {f.id: f for f in db.execute(select(Floor)).scalars()}
    nodes = g.nodes
    raw: list[dict] = []
    for a, b in zip(path, path[1:]):
        e = _edge_between(g, a, b, permissions)
        na, nb = nodes[a], nodes[b]
        kind = e.type if e.type in VERTICAL or (e.type == "DOOR" and e.label) else "WALK"
        floor = na.floor_id if na.floor_id == nb.floor_id else (nb.floor_id or na.floor_id)
        key = (kind, floor, e.element_id) if kind in VERTICAL else (kind, floor, e.label if kind == "DOOR" else None)
        if raw and raw[-1]["_key"] == key and kind != "DOOR":
            raw[-1]["nodeIds"].append(b)
            raw[-1]["distanceM"] += _dist(na, nb)
        else:
            raw.append({"_key": key, "kind": kind, "floor": floor, "element": e.element_id, "label": e.label,
                        "nodeIds": [a, b], "distanceM": _dist(na, nb)})
    out = []
    for i, s in enumerate(raw):
        seg = {"index": i, "kind": s["kind"], "nodeIds": s["nodeIds"],
               "points": [vec(nodes[n].x, nodes[n].y, nodes[n].z) for n in s["nodeIds"]],
               "distanceM": round(s["distanceM"], 2)}
        first, last = nodes[s["nodeIds"][0]], nodes[s["nodeIds"][-1]]
        if s["kind"] in VERTICAL:
            el = g.elements.get(s["element"]) if s["element"] else None
            name = el.name if el else ("the stairs" if s["kind"] == "STAIRS" else "the lift")
            to_floor = floors.get(last.floor_id)
            direction = "up" if last.y > first.y else "down"
            seg.update({"fromFloorId": first.floor_id, "toFloorId": last.floor_id, "structuralElementId": s["element"],
                        "label": name,
                        "instruction": f"Take {name} {direction} to {to_floor.name if to_floor else 'the next floor'}"})
        elif s["kind"] == "DOOR":
            seg.update({"floorId": s["floor"], "label": s["label"], "instruction": f"Go through {s['label']}"})
        else:
            nxt = raw[i + 1] if i + 1 < len(raw) else None
            if nxt and nxt["kind"] in VERTICAL:
                el = g.elements.get(nxt["element"]) if nxt["element"] else None
                dest = el.name if el else last.label
            else:
                dest = last.label
            seg.update({"floorId": s["floor"], "instruction": f"Walk {round(s['distanceM'])} m to {dest}"})
        out.append(seg)
    return out


def _no_route(db: Session, g: Graph, start: str, goal: str, permissions: set[str] | None) -> AppError:
    fa, fb = g.nodes[start].floor_id, g.nodes[goal].floor_id
    if astar(g, start, goal, ignore_restrictions=True) is not None:
        reason = "RESTRICTED_ONLY"
    elif fa != fb and fb is not None and not any(
            e.type in VERTICAL and (g.nodes[n].floor_id == fb or g.nodes[e.to].floor_id == fb)
            for n, es in g.adj.items() for e in es if e.to in g.nodes):
        reason = "NO_VERTICAL_CONNECTION"
    else:
        reason = "DISCONNECTED_FLOOR"
    return AppError(404, "NO_ROUTE", f"No walkable route from {start} to {goal} ({reason}).",
                    {"from": start, "to": goal, "fromFloorId": fa, "toFloorId": fb, "reason": reason})


def route(db: Session, from_node_id: str | None, to_asset_id: str | None, to_zone_id: str | None,
          to_node_id: str | None, *, to_space_id: str | None = None, avoid: set[str] | None = None,
          prefer: str | None = None, principal=None) -> dict:
    if sum(x is not None for x in (to_asset_id, to_zone_id, to_node_id, to_space_id)) != 1:
        raise validation("Provide exactly one of toAssetId, toZoneId, toSpaceId or toNodeId.")
    from app.core.permissions import ROLE_PERMISSIONS

    permissions = set(ROLE_PERMISSIONS.get(principal.role, ())) if principal is not None else None
    g = load_graph(db)
    nodes = g.nodes
    start = from_node_id or default_start_node(db) or (min(nodes) if nodes else None)
    if start not in nodes:
        raise not_found("NOT_FOUND", f"Navigation node {start} does not exist.", nodeId=start)
    target: dict
    if to_asset_id is not None:
        from app.services.assets import get_asset

        a = get_asset(db, to_asset_id)
        goal = a.nav_node_id
        target = {"assetId": a.asset_id, "zoneId": a.zone_id, "viewPosition": vec(a.view_x, a.view_y, a.view_z),
                  "lookAt": asset_look_at(a), "buildingId": a.zone.building_id if a.zone else None,
                  "floorId": a.floor_id, "spaceId": a.space_id}
        if a.lifecycle_status == "RETIRED":
            raise AppError(404, "NO_ROUTE", f"{a.asset_id} is retired.",
                           {"from": start, "to": goal, "fromFloorId": nodes[start].floor_id,
                            "toFloorId": a.floor_id, "reason": "TARGET_RETIRED"})
    elif to_zone_id is not None or to_space_id is not None:
        if to_zone_id is not None:
            z = db.get(Zone, to_zone_id)
            if z is None:
                raise not_found("NOT_FOUND", f"Zone {to_zone_id} does not exist.", zoneId=to_zone_id)
            inside = [n for n in nodes.values() if n.zone_id == z.id]
            x0, z0, x1, z1 = z.bounds
            ids = {"zoneId": z.id, "buildingId": z.building_id, "spaceId": None}
            label = z.id
        else:
            sp = db.get(Space, to_space_id)
            if sp is None:
                raise not_found("NOT_FOUND", f"Space {to_space_id} does not exist.", spaceId=to_space_id)
            inside = [n for n in nodes.values() if n.space_id == sp.id]
            geo = sp.geometry
            x0, z0, x1, z1 = geo["x0"], geo["z0"], geo["x1"], geo["z1"]
            fl = db.get(Floor, sp.floor_id)
            ids = {"zoneId": sp.zone_id, "buildingId": fl.building_id if fl else None, "spaceId": sp.id}
            label = sp.id
        entry = next((n for n in inside if n.kind == "ZONE_ENTRY"), None) or \
            next((n for n in inside if n.kind == "DOOR"), None) or (inside[0] if inside else None)
        if entry is None:
            raise AppError(404, "NOT_FOUND", f"{label} has no navigation node.", {"target": label})
        goal = entry.id
        target = {"assetId": None, "zoneId": ids["zoneId"], "viewPosition": vec(entry.x, entry.y + EYE_HEIGHT, entry.z),
                  "lookAt": vec((x0 + x1) / 2, entry.y + 1.0, (z0 + z1) / 2), "buildingId": ids["buildingId"],
                  "floorId": entry.floor_id, "spaceId": ids["spaceId"]}
    else:
        if to_node_id not in nodes:
            raise not_found("NOT_FOUND", f"Navigation node {to_node_id} does not exist.", nodeId=to_node_id)
        goal = to_node_id
        n = nodes[goal]
        fl = db.get(Floor, n.floor_id) if n.floor_id else None
        target = {"assetId": None, "zoneId": n.zone_id, "viewPosition": vec(n.x, n.y + EYE_HEIGHT, n.z),
                  "lookAt": vec(n.x, n.y + 1.0, n.z), "buildingId": fl.building_id if fl else None,
                  "floorId": n.floor_id, "spaceId": n.space_id}
    if goal not in nodes:
        raise not_found("NOT_FOUND", f"Navigation node {goal} does not exist.", nodeId=goal)
    path = astar(g, start, goal, avoid=avoid, prefer=prefer, permissions=permissions)
    if path is None:
        raise _no_route(db, g, start, goal, permissions)
    pts = [vec(nodes[n].x, nodes[n].y, nodes[n].z) for n in path]
    dist = sum(_dist(nodes[a], nodes[b]) for a, b in zip(path, path[1:]))
    visited: list[str] = []
    for nid in path:
        f = nodes[nid].floor_id
        if f and (not visited or visited[-1] != f) and f not in visited:
            visited.append(f)
    return {"fromNodeId": start, "toNodeId": goal, "nodeIds": path, "points": pts, "distanceM": round(dist, 2),
            "target": target, "floorsVisited": visited, "segments": build_segments(db, g, path, permissions)}
