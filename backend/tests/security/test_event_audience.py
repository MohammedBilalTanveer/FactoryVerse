"""SECURITY: event audience filtering (pure filter + REST catch-up) for every role."""
from __future__ import annotations

import pytest

from app.services.events import visible_to
from tests.helpers import confirm, propose

ROLES = ["OPERATOR", "TECHNICIAN", "SUPERVISOR", "MANAGER", "PLANT_ADMIN", "AGENT"]
SM = {"SUPERVISOR", "MANAGER"}
KN = {"SUPERVISOR", "MANAGER", "PLANT_ADMIN"}
PM = {"PLANT_ADMIN", "MANAGER"}

EXPECTED = {  # event type -> roles that may see it (docs/FEATURES_IN_DEPTH.md §3.4)
    "approval.requested": SM, "approval.decided": SM,
    "factory.layout_published": set(ROLES), "factory.layout_rolled_back": set(ROLES),
    "factory.building_changed": PM, "factory.floor_changed": PM, "factory.space_changed": PM,
    "factory.asset_configuration_changed": PM, "factory.asset_retired": PM,
    "factory.draft_updated": {"PLANT_ADMIN"},
    "knowledge.document_uploaded": KN, "knowledge.document_approved": KN,
    "knowledge.ingestion_completed": KN, "knowledge.ingestion_failed": KN,
    "work_order.created": set(ROLES), "asset.status_changed": set(ROLES), "telemetry.updated": set(ROLES),
}


@pytest.mark.parametrize("etype", sorted(EXPECTED))
def test_visible_to_matrix(etype):
    got = {r for r in ROLES if visible_to({"type": etype}, r)}
    assert got == EXPECTED[etype], f"{etype}: mismatch {sorted(got ^ EXPECTED[etype])}"


def test_unknown_role_sees_no_restricted_events():
    for t in ("approval.requested", "factory.draft_updated", "knowledge.document_uploaded", "factory.space_changed"):
        assert visible_to({"type": t}, "NOBODY") is False


def test_rest_catch_up_hides_restricted_events(client, auth, reset):
    wo = propose(client, auth("operator.ravi"), asset_id="CNC-A01", category="VIBRATION", action="INSPECTION",
                 sop="SOP-CNC-014")
    confirm(client, auth("operator.ravi"), wo)
    client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth("supervisor.meera"))
    for who in ("operator.ravi", "technician.anita"):
        types = {e["type"] for e in client.get("/api/events", headers=auth(who)).json()}
        assert not any(t.startswith(("approval.", "knowledge.")) for t in types), (who, types)
        assert "factory.draft_updated" not in types
    sup = {e["type"] for e in client.get("/api/events", headers=auth("supervisor.meera")).json()}
    assert "approval.requested" in sup


def test_events_require_authentication(client):
    assert client.get("/api/events").status_code == 401


def test_agent_never_receives_knowledge_approval_or_draft_events(client, service_headers):
    types = {e["type"] for e in client.get("/api/events", headers=service_headers()).json()}
    assert not any(t.startswith(("knowledge.", "approval.")) or t == "factory.draft_updated" for t in types)
