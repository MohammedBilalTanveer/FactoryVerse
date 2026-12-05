"""Role → permission map (FACTORY_CONFIGURATION_SPEC.md §6). Role guards (`require_roles`) keep working;
new endpoints use `require_permission`. AGENT never receives layout or document-management permissions."""
from __future__ import annotations

from fastapi import Depends

from app.core.errors import forbidden
from app.core.security import Principal, get_principal

EDIT_PERMISSIONS = ("editBuildings", "editFloors", "editSpaces", "editStructuralElements", "manageAssets",
                    "manageNavigation")
ALL_PERMISSIONS = ("viewFactoryConfiguration", *EDIT_PERMISSIONS, "validateFactoryLayout", "publishFactoryLayout",
                   "rollbackFactoryLayout", "viewLayoutHistory", "viewAnalytics", "manageKnowledgeDocuments",
                   "approveKnowledgeDocuments", "reportFault")

ROLE_PERMISSIONS: dict[str, frozenset[str]] = {
    "OPERATOR": frozenset({"reportFault"}),
    "TECHNICIAN": frozenset({"reportFault"}),
    "SUPERVISOR": frozenset({"reportFault", "viewFactoryConfiguration", "viewLayoutHistory",
                             "manageKnowledgeDocuments", "approveKnowledgeDocuments"}),
    "MANAGER": frozenset({"reportFault", "viewFactoryConfiguration", "viewLayoutHistory", "viewAnalytics",
                          "manageKnowledgeDocuments", "approveKnowledgeDocuments"}),
    "PLANT_ADMIN": frozenset(ALL_PERMISSIONS),
    "AGENT": frozenset({"reportFault"}),
}
# hard rule, independent of the map above
NEVER_FOR_AGENT = frozenset({"publishFactoryLayout", "rollbackFactoryLayout", *EDIT_PERMISSIONS,
                             "validateFactoryLayout", "viewFactoryConfiguration", "manageKnowledgeDocuments",
                             "approveKnowledgeDocuments"})


def has_permission(p: Principal, permission: str) -> bool:
    if p.is_service or p.role == "AGENT":
        if permission in NEVER_FOR_AGENT:
            return False
    return permission in ROLE_PERMISSIONS.get(p.role, frozenset())


def permissions_for(role: str) -> list[str]:
    return sorted(ROLE_PERMISSIONS.get(role, frozenset()))


def require_permission(*permissions: str):
    """Dependency: the principal must hold every listed permission."""

    def _dep(p: Principal = Depends(get_principal)) -> Principal:
        missing = [perm for perm in permissions if not has_permission(p, perm)]
        if missing:
            raise forbidden(f"Role {p.role} lacks permission {', '.join(missing)}.", role=p.role,
                            requiredPermissions=list(permissions))
        return p

    return _dep
