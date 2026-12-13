"""Statement-count guards for the main list endpoints (catches N+1 regressions).

A SQLAlchemy `before_cursor_execute` listener counts statements per request; the limits are small constants that
must not grow with the number of rows returned.
"""
from __future__ import annotations

from contextlib import contextmanager

import pytest
from sqlalchemy import event

from app.db.session import get_engine
from tests.helpers import confirm, propose

ASSETS = [("CNC-A01", "VIBRATION", "INSPECTION", "SOP-CNC-014"), ("HYD-P01", "VIBRATION", "INSPECTION", "SOP-HYD-003"),
          ("QC-I01", "QUALITY_DEFECT", "CALIBRATION", "SOP-QC-004"), ("CONV-P01", "VIBRATION", "INSPECTION", "SOP-CONV-005"),
          ("CNC-B02", "VIBRATION", "INSPECTION", "SOP-CNC-014")]


@pytest.fixture()
def populated(client, auth, reset):
    """Several work orders in different states (awaiting approval, created, awaiting confirmation) and fault reports."""
    op, sup = auth("operator.ravi"), auth("supervisor.meera")
    for i, (asset, cat, action, sop) in enumerate(ASSETS):
        wo = propose(client, op, asset_id=asset, category=cat, action=action, sop=sop)
        if i < 4:
            r = confirm(client, op, wo, asset=asset)
            assert r.status_code == 200, r.text
        if i < 2:
            assert client.post(f"/api/work-orders/{wo['id']}/approve", headers=sup, json={}).status_code == 200
    for asset, cat, *_ in ASSETS:
        r = client.post("/api/fault-reports", headers=op, json={"assetId": asset, "symptom": f"noise on {asset}",
                                                                "faultCategory": cat, "channel": "UI"})
        assert r.status_code in (201, 409), r.text


@contextmanager
def count_sql():
    stmts: list[str] = []

    def _on(conn, cursor, statement, params, context, executemany):
        stmts.append(statement)

    eng = get_engine()
    event.listen(eng, "before_cursor_execute", _on)
    try:
        yield stmts
    finally:
        event.remove(eng, "before_cursor_execute", _on)


# path -> (role user, max statements)
CASES = [
    ("/api/work-orders?limit=200", "supervisor.meera", 4),
    ("/api/assets?includeRetired=true", "supervisor.meera", 12),
    ("/api/approvals/pending", "supervisor.meera", 4),
    ("/api/approvals/history?limit=200", "supervisor.meera", 4),
    ("/api/inventory/parts", "operator.ravi", 4),
    ("/api/events", "supervisor.meera", 4),
    ("/api/knowledge/documents", "supervisor.meera", 5),
    ("/api/fault-reports?limit=200", "operator.ravi", 4),
    ("/api/audit?limit=200", "supervisor.meera", 5),
]


@pytest.mark.parametrize("path,user,limit", CASES, ids=[c[0] for c in CASES])
def test_list_endpoint_statement_count(client, auth, populated, path, user, limit):
    h = auth(user)
    client.get(path, headers=h)  # warm caches (read cache, auth lookups)
    with count_sql() as stmts:
        r = client.get(path, headers=h)
    assert r.status_code == 200, r.text[:200]
    assert len(stmts) <= limit, f"{path}: {len(stmts)} statements for {len(r.json())} rows"
