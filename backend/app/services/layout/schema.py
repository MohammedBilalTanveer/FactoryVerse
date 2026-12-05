"""Structural (schema) check of a LayoutDocument on PUT /draft. Unknown keys are kept; only shapes and required
fields are enforced here. Semantic rules live in validation.py and run on validate/publish."""
from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.core import enums


class _M(BaseModel):
    model_config = ConfigDict(extra="allow")


class XYZ(_M):
    x: float
    y: float = 0.0
    z: float


class Rect(_M):
    kind: Literal["RECT"] = "RECT"
    x0: float
    z0: float
    x1: float
    z1: float


class Building(_M):
    id: str = Field(min_length=1, max_length=64)
    name: str
    footprint: Any
    eaveHeight: float = 0.0
    isActive: bool = True


class Floor(_M):
    id: str = Field(min_length=1, max_length=64)
    buildingId: str
    name: str
    floorNumber: int
    elevationM: float
    floorToCeilingHeightM: float
    footprint: Rect
    isActive: bool = True


class Zone(_M):
    id: str = Field(min_length=1, max_length=64)
    name: str
    buildingId: str
    zoneType: str = Field(max_length=32)


class Space(_M):
    id: str = Field(min_length=1, max_length=64)
    floorId: str
    zoneId: Optional[str] = None
    name: str
    code: str = Field(min_length=1, max_length=32)
    spaceType: Literal[enums.SPACE_TYPES]  # type: ignore[valid-type]
    geometry: Rect
    allowOverlap: bool = False
    isActive: bool = True


class Wall(_M):
    id: str = Field(min_length=1, max_length=64)
    floorId: str
    to: list[float] = Field(min_length=2, max_length=2)
    height: float
    openings: list[dict] = []
    isActive: bool = True


class Walls(_M):
    exterior: list[Wall] = []
    interior: list[Wall] = []


class Structural(_M):
    id: str = Field(min_length=1, max_length=64)
    buildingId: str
    kind: Literal[enums.STRUCTURAL_KINDS]  # type: ignore[valid-type]
    name: str
    baseFloorId: str
    servesFloorIds: list[str] = []
    geometry: Any = None
    properties: dict = {}


class Placement(_M):
    assetId: str = Field(min_length=1, max_length=32)
    name: str
    equipmentType: str
    zoneId: str
    floorId: Optional[str] = None
    spaceId: Optional[str] = None
    position: XYZ
    rotationYDeg: float = 0.0
    footprint: dict
    modelKey: str = Field(max_length=64)
    navNodeId: Optional[str] = None
    lifecycleStatus: Literal["ACTIVE", "RETIRED"] = "ACTIVE"
    allowOverlap: bool = False


class NavNode(_M):
    id: str = Field(min_length=1, max_length=64)
    position: XYZ
    kind: str = Field(max_length=32)


class NavEdge(_M):
    type: Literal[enums.EDGE_TYPES] = "WALK"  # type: ignore[valid-type]
    bidirectional: bool = True
    restricted: bool = False


class LayoutDocumentIn(_M):
    schemaVersion: Literal[2] = 2
    site: dict
    defaultStartNodeId: Optional[str] = None
    buildings: list[Building]
    floors: list[Floor]
    zones: list[Zone]
    spaces: list[Space] = []
    walls: Walls = Walls()
    structuralElements: list[Structural] = []
    assetPlacements: list[Placement] = []
    navNodes: list[NavNode] = []
    navEdges: list[dict] = []


def check(doc: Any) -> list[dict]:
    """→ list of schema errors (empty when the document is well-formed)."""
    from pydantic import ValidationError

    errs: list[dict] = []
    try:
        LayoutDocumentIn.model_validate(doc)
    except ValidationError as exc:
        errs += [{"loc": list(e["loc"]), "msg": e["msg"], "type": e["type"]} for e in exc.errors()]
    if isinstance(doc, dict):
        for i, e in enumerate(doc.get("navEdges") or []):
            if not isinstance(e, dict) or not e.get("from") or not e.get("to"):
                errs.append({"loc": ["navEdges", i], "msg": "from and to are required", "type": "missing"})
                continue
            try:
                NavEdge.model_validate(e)
            except ValidationError as exc:
                errs += [{"loc": ["navEdges", i, *e2["loc"]], "msg": e2["msg"], "type": e2["type"]}
                         for e2 in exc.errors()]
        w = doc.get("walls") or {}
        for k in ("exterior", "interior"):
            for i, wall in enumerate((w.get(k) if isinstance(w, dict) else None) or []):
                if not isinstance(wall, dict) or not isinstance(wall.get("from"), list) or len(wall["from"]) != 2:
                    errs.append({"loc": ["walls", k, i, "from"], "msg": "from must be [x, z]", "type": "value_error"})
    return errs
