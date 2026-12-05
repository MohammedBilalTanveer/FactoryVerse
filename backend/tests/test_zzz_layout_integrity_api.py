"""API-INTEGRATION (PostgreSQL): permission matrix incl. AGENT, persisted allowOverlap, published-wall archive and
wall-crossing validation at validate/publish. Named `zzz` so it runs after the publish/rollback test."""
from __future__ import annotations

import copy

import pytest

BASE = "/api/admin/factory/layout"
GF = "MAIN_FACTORY_GF"


@pytest.fixture(scope="module")
def admin_h(client):
    r = client.post("/api/auth/demo-login", json={"username": "admin.vikram"})
    assert r.status_code == 200
    return {"Authorization": f"Bearer {r.json()['accessToken']}"}


@pytest.fixture(scope="module")
def draft(client, admin_h):
    r = client.get(f"{BASE}/draft", headers=admin_h)
    if r.status_code == 404:
        r = client.post(f"{BASE}/draft", headers=admin_h)
        assert r.status_code == 201, r.text
    assert r.status_code in (200, 201), r.text
    return r.json()


def test_permission_matrix_and_agent_denied(client, auth, service_headers, admin_h, draft):
    doc = draft["draft"]
    key = {"Idempotency-Key": "perm-matrix"}
    callers = {
        "operator": auth("operator.ravi"), "technician": auth("technician.anita"),
        "supervisor": auth("supervisor.meera"), "manager": auth("manager.arjun"),
        "agent": service_headers("operator.ravi"),
    }
    writes = [("POST", f"{BASE}/draft", None), ("PUT", f"{BASE}/draft", doc), ("DELETE", f"{BASE}/draft", None),
              ("POST", f"{BASE}/draft/validate", None), ("POST", f"{BASE}/draft/publish", {"changeSummary": "x"}),
              ("POST", f"{BASE}/rollback", {"toRevisionId": draft["basedOnRevisionId"] or "x"})]
    for who, h in callers.items():
        for method, url, body in writes:
            r = client.request(method, url, headers={**h, **key, "If-Match": str(draft["draftVersion"])}, json=body)
            assert r.status_code == 403, (who, method, url, r.status_code, r.text)
    # read access: viewers may read, operators/technicians/agent may not
    assert client.get(f"{BASE}/draft", headers=callers["supervisor"]).status_code == 200
    assert client.get(f"{BASE}/draft", headers=callers["manager"]).status_code == 200
    for who in ("operator", "technician", "agent"):
        assert client.get(f"{BASE}/draft", headers=callers[who]).status_code == 403, who
    # the draft is untouched by all the denied writes
    assert client.get(f"{BASE}/draft", headers=admin_h).json()["draftVersion"] == draft["draftVersion"]


def _put(client, admin_h, doc, version):
    return client.put(f"{BASE}/draft", headers={**admin_h, "If-Match": str(version)}, json=doc)


def test_wall_crossing_blocks_publish_and_archive_allow_overlap_persist(client, auth, admin_h, draft):
    doc = copy.deepcopy(draft["draft"])
    version = draft["draftVersion"]
    node = lambda nid, x, z: {"id": nid, "position": {"x": x, "y": 0, "z": z}, "floorId": GF, "spaceId": None,
                              "zoneId": None, "kind": "JUNCTION", "label": nid}
    doc["navNodes"] += [node("IT_A", -40, 0), node("IT_B", -40, 4)]
    doc["navEdges"] += [
        {"from": "AISLE_W37", "to": "IT_B", "type": "WALK", "bidirectional": True, "restricted": False},
        {"from": "IT_B", "to": "IT_A", "type": "WALK", "bidirectional": True, "restricted": False}]
    r = _put(client, admin_h, doc, version)
    assert r.status_code == 200
    version = r.json()["draftVersion"]
    v = client.post(f"{BASE}/draft/validate", headers=admin_h).json()
    assert not v["valid"]
    bad = [f for f in v["errors"] if f["code"] == "NAV_EDGE_CROSSES_WALL"]
    assert bad and bad[0]["objectId"] == "IT_B->IT_A" and bad[0]["floorId"] == GF and "at" in bad[0]
    pub = client.post(f"{BASE}/draft/publish", headers={**admin_h, "Idempotency-Key": "iw-1"},
                      json={"changeSummary": "should fail"})
    assert pub.status_code == 422 and pub.json()["error"]["code"] == "LAYOUT_INVALID"
    assert any(f["code"] == "NAV_EDGE_CROSSES_WALL" for f in pub.json()["error"]["details"]["errors"])

    # fix: remove the crossing nodes/edges, persist allowOverlap on a machine, archive a published wall
    doc["navNodes"] = [n for n in doc["navNodes"] if n["id"] not in ("IT_A", "IT_B")]
    doc["navEdges"] = [e for e in doc["navEdges"] if "IT_A" not in (e["from"], e["to"]) and "IT_B" not in (e["from"], e["to"])]
    next(p for p in doc["assetPlacements"] if p["assetId"] == "CNC-A01")["allowOverlap"] = True
    wall = next(w for w in doc["walls"]["interior"] if w["id"] == "INT_MH_AISLE")
    wall["isActive"] = False
    r = _put(client, admin_h, doc, version)
    assert r.status_code == 200
    saved = client.get(f"{BASE}/draft", headers=admin_h).json()["draft"]
    assert next(p for p in saved["assetPlacements"] if p["assetId"] == "CNC-A01")["allowOverlap"] is True
    pub = client.post(f"{BASE}/draft/publish", headers={**admin_h, "Idempotency-Key": "iw-2"},
                      json={"changeSummary": "Archive aisle wall, allow overlap on CNC-A01"})
    assert pub.status_code == 200, pub.text

    # published state: the archived wall is gone from the client layout, and kept (inactive) in the admin draft
    lay = client.get("/api/factory/layout", headers=auth("operator.ravi")).json()
    assert "INT_MH_AISLE" not in {w["id"] for w in lay["walls"]["interior"]}
    d2 = client.post(f"{BASE}/draft", headers=admin_h)
    assert d2.status_code == 201
    d2doc = d2.json()["draft"]
    assert next(w for w in d2doc["walls"]["interior"] if w["id"] == "INT_MH_AISLE")["isActive"] is False
    assert next(p for p in d2doc["assetPlacements"] if p["assetId"] == "CNC-A01")["allowOverlap"] is True
    # overlap policy is honoured: two overlapping machines are a warning instead of an error
    a = next(p for p in d2doc["assetPlacements"] if p["assetId"] == "CNC-A01")
    b = next(p for p in d2doc["assetPlacements"] if p["assetId"] == "CNC-B02")
    b["position"].update({"x": a["position"]["x"] + 0.5, "z": a["position"]["z"]})
    assert _put(client, admin_h, d2doc, d2.json()["draftVersion"]).status_code == 200
    v = client.post(f"{BASE}/draft/validate", headers=admin_h).json()
    assert any(f["code"] == "ASSET_COLLISION" for f in v["warnings"])
    assert not any(f["code"] == "ASSET_COLLISION" for f in v["errors"])
    assert client.delete(f"{BASE}/draft", headers=admin_h).status_code == 204
