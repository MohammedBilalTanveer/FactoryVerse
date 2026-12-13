"""Shared vocabulary of the layout checks: what counts as active, the collected findings, and the lookup tables
every rule needs. The rules themselves live in rules.py and integrity.py."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

DOOR_KINDS = {"DOOR", "OPEN_BAY", "MAIN_ENTRANCE", "ROLLER_DOOR", "PERSONNEL_DOOR", "LOADING_DOCK"}
VERTICAL = ("STAIRS", "ELEVATOR")


def is_active(o: dict) -> bool:
    return o.get("isActive", True) is not False


def placement_active(p: dict) -> bool:
    return (p.get("lifecycleStatus") or "ACTIVE") == "ACTIVE"


def all_walls(doc: dict) -> list[dict]:
    w = doc.get("walls") or {}
    if isinstance(w, list):
        return w
    return list(w.get("exterior") or []) + list(w.get("interior") or [])


class Findings:
    def __init__(self) -> None:
        self.errors: list[dict] = []
        self.warnings: list[dict] = []

    def add(self, code: str, severity: str, message: str, object_type: str, object_id: str | None, *,
            field: str | None = None, floor_id: str | None = None, at: tuple[float, float] | None = None) -> None:
        f: dict[str, Any] = {"code": code, "severity": severity, "message": message, "objectType": object_type,
                             "objectId": object_id}
        if field:
            f["field"] = field
        if floor_id:
            f["floorId"] = floor_id
        if at is not None:
            f["at"] = {"x": round(at[0], 3), "z": round(at[1], 3)}
        (self.errors if severity == "ERROR" else self.warnings).append(f)

    def err(self, code, msg, otype, oid, **kw):
        self.add(code, "ERROR", msg, otype, oid, **kw)

    def warn(self, code, msg, otype, oid, **kw):
        self.add(code, "WARNING", msg, otype, oid, **kw)

    def ref(self, otype, oid, field, value, table, *, required=True, floor_id=None) -> bool:
        """Report a missing or unknown reference; True when ``value`` is a key of ``table``."""
        if value is None:
            if required:
                self.err("REFERENCE_INVALID", f"{otype} {oid}: {field} is required.", otype, oid, field=field,
                         floor_id=floor_id)
            return False
        if value not in table:
            self.err("REFERENCE_INVALID", f"{otype} {oid}: unknown {field} {value}.", otype, oid, field=field,
                     floor_id=floor_id)
            return False
        return True


@dataclass(frozen=True)
class LayoutIndex:
    """One layout document with its objects looked up by id. With a repeated id the last object wins; the repeat
    itself is reported by integrity.py."""

    doc: dict
    buildings: dict[str, dict]
    floors: dict[str, dict]
    zones: dict[str, dict]
    lines: dict[str, str]  # production line id -> zone id
    spaces: dict[str, dict]
    elements: dict[str, dict]
    nodes: dict[str, dict]
    edges: list[dict]
    placements: list[dict]
    walls: list[dict]

    @classmethod
    def build(cls, doc: dict) -> "LayoutIndex":
        def by_id(key: str) -> dict[str, dict]:
            return {o.get("id"): o for o in doc.get(key) or []}

        return cls(
            doc=doc, buildings=by_id("buildings"), floors=by_id("floors"), zones=by_id("zones"),
            lines={pl.get("id"): z.get("id") for z in doc.get("zones") or [] for pl in z.get("productionLines") or []},
            spaces=by_id("spaces"), elements=by_id("structuralElements"), nodes=by_id("navNodes"),
            edges=doc.get("navEdges") or [], placements=doc.get("assetPlacements") or [], walls=all_walls(doc))
