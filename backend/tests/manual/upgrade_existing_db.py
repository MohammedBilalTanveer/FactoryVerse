"""Existing-database upgrade check for migration 0002/0003 (run manually; not collected by pytest).

Run with the *baseline* code (commit afe349b) as cwd for `workorders`, and with either code base for
`fingerprint`. DATABASE_URL must point at a scratch database.

    python upgrade_existing_db.py workorders            # baseline app: create work orders via the API
    python upgrade_existing_db.py fingerprint out.json  # schema-agnostic fingerprint of business data
    python upgrade_existing_db.py compare a.json b.json
    python upgrade_existing_db.py revision              # new code: revision 1 == live tables
"""
from __future__ import annotations

import hashlib
import json
import os
import sys

QUERIES = {
    "assets": "SELECT asset_id, display_name, equipment_type, zone_id, production_line_id, pos_x, pos_y, pos_z, "
              "rot_x, rot_y, rot_z, footprint, model_key, nav_node_id, view_x, view_y, view_z, status "
              "FROM assets ORDER BY asset_id",
    "asset_aliases": "SELECT asset_id, alias, alias_type FROM asset_aliases ORDER BY asset_id, alias",
    "work_orders": "SELECT id, request_number, work_order_number, status, asset_id, fault_category, priority, "
                   "version, created_by_id, confirmed_by_id, approved_by_id FROM work_orders ORDER BY request_number",
    "fault_reports": "SELECT id, report_number, asset_id, status FROM fault_reports ORDER BY report_number",
    "approvals": "SELECT id, work_order_id, decision FROM supervisor_approvals ORDER BY id",
    "telemetry": "SELECT count(*), round(sum(value)::numeric, 3), max(id), min(recorded_at), max(recorded_at) "
                 "FROM asset_telemetry",
    "telemetry_by_asset": "SELECT asset_id, count(*) FROM asset_telemetry GROUP BY asset_id ORDER BY asset_id",
    "maintenance": "SELECT id, record_number, asset_id, fault_category FROM maintenance_records ORDER BY record_number",
    "users": "SELECT id, username, role FROM users WHERE username <> 'admin.vikram' ORDER BY username",
    "audit": "SELECT id, action, entity_id FROM audit_logs ORDER BY id",
    "events": "SELECT id, seq, type FROM domain_events ORDER BY seq",
    "zones": "SELECT id, building_id, bounds FROM zones ORDER BY id",
    "nav_nodes": "SELECT id, x, y, z, zone_id, kind FROM nav_nodes ORDER BY id",
    "nav_edges": "SELECT from_node_id, to_node_id, bidirectional, restricted FROM nav_edges ORDER BY id",
    "spare_parts": "SELECT part_number, quantity_on_hand, quantity_reserved FROM spare_parts ORDER BY part_number",
    "sops": "SELECT sop_code, version, status, content_hash FROM maintenance_sops ORDER BY sop_code, version",
}


def _engine():
    from sqlalchemy import create_engine

    return create_engine(os.environ["DATABASE_URL"])


def fingerprint(out: str) -> None:
    from sqlalchemy import text

    res = {}
    with _engine().connect() as c:
        for k, q in QUERIES.items():
            rows = [list(map(str, r)) for r in c.execute(text(q))]
            res[k] = {"rows": len(rows), "sha256": hashlib.sha256(json.dumps(rows).encode()).hexdigest(),
                      "sample": rows[:2]}
    json.dump(res, open(out, "w"), indent=1)
    print(json.dumps({k: v["rows"] for k, v in res.items()}))


def compare(a: str, b: str) -> None:
    A, B = json.load(open(a)), json.load(open(b))
    bad = [k for k in A if A[k]["sha256"] != B[k]["sha256"]]
    print("IDENTICAL" if not bad else f"DIFFERENT: {bad}", {k: A[k]["rows"] for k in A})
    sys.exit(1 if bad else 0)


def workorders() -> None:
    os.environ.update({"TELEMETRY_SIMULATOR_ENABLED": "false", "AUTO_SEED": "false", "GEMINI_API_KEY": "",
                       "GEMINI_EMBEDDING_MODEL": ""})
    sys.path.insert(0, os.getcwd())
    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as cl:
        tok = {u: cl.post("/api/auth/demo-login", json={"username": u}).json()["accessToken"]
               for u in ("technician.anita", "supervisor.meera")}
        h = {u: {"Authorization": f"Bearer {t}"} for u, t in tok.items()}
        made = []
        for aid, cat, act in (("QC-I01", "QUALITY_DEFECT", "CALIBRATION"), ("CNC-A01", "VIBRATION", "INSPECTION"),
                              ("HYD-P01", "PRESSURE", "REPAIR")):
            r = cl.post("/api/fault-reports", headers=h["technician.anita"], json={
                "assetId": aid, "symptom": f"{cat.lower()} on {aid}", "faultCategory": cat, "channel": "UI"})
            assert r.status_code == 201, r.text
            body = {"assetId": aid, "symptom": f"{cat.lower()} on {aid}", "faultCategory": cat,
                    "diagnosisNote": "Check.", "proposedAction": "Inspect per SOP.", "actionType": act,
                    "sopReferences": [], "requiredParts": []}
            wo = cl.post("/api/work-orders/proposals", headers=h["technician.anita"], json=body).json()
            c = cl.post(f"/api/work-orders/{wo['id']}/confirm", headers=h["technician.anita"], json={
                "confirmationToken": wo["confirmationToken"], "expectedAssetId": aid, "method": "UI_BUTTON",
                "utterance": "confirm"})
            assert c.status_code == 200, c.text
            made.append((aid, c.json()["status"]))
        print("work orders:", made)


def revision() -> None:
    sys.path.insert(0, os.getcwd())
    from sqlalchemy import text

    from app.services.layout.document import build_document

    with _engine().connect() as c:
        rows = c.execute(text("SELECT revision_number, status, is_current, change_summary, layout_snapshot "
                              "FROM factory_layout_revisions ORDER BY revision_number")).all()
        assert [(r[0], r[1], r[2]) for r in rows] == [(1, "PUBLISHED", True)], rows
        snap = rows[0][4]
        live = json.loads(json.dumps(build_document(c, revision=snap["revision"])))
        assert snap == live, "snapshot differs from live tables"
        n = {k: c.execute(text(f"SELECT count(*) FROM {k}")).scalar() for k in ("floors", "spaces", "walls")}
        nulls = c.execute(text("SELECT count(*) FROM assets WHERE floor_id IS NULL OR space_id IS NULL")).scalar()
        print("revision 1 OK:", rows[0][3], n, "assets without floor/space:", nulls)
        assert nulls == 0


if __name__ == "__main__":
    cmd = sys.argv[1]
    {"fingerprint": lambda: fingerprint(sys.argv[2]), "compare": lambda: compare(sys.argv[2], sys.argv[3]),
     "workorders": workorders, "revision": revision}[cmd]()
