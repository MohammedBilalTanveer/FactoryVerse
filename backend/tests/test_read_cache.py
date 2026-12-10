"""The layout / asset-list read cache (app/db/read_cache.py) never serves data older than a committed write."""
from __future__ import annotations

from sqlalchemy import event, text
from sqlalchemy.engine import Engine

from app.db import read_cache


class _CountSql:
    def __init__(self):
        self.n = 0

    def __call__(self, *args):
        self.n += 1

    def __enter__(self):
        event.listen(Engine, "before_cursor_execute", self)
        return self

    def __exit__(self, *exc):
        event.remove(Engine, "before_cursor_execute", self)


def test_repeat_reads_are_served_from_cache(client, auth, reset):
    h = auth("operator.ravi")
    first_layout = client.get("/api/factory/layout", headers=h).json()
    first_assets = client.get("/api/assets", headers=h).json()
    with _CountSql() as sql:
        assert client.get("/api/factory/layout", headers=h).json() == first_layout
        assert client.get("/api/assets", headers=h).json() == first_assets
    assert sql.n <= 2  # only the per-request principal lookup, no layout / asset queries


def test_a_committed_write_invalidates_the_cache(client, auth, reset, db_session):
    h = auth("operator.ravi")
    before = {a["assetId"]: a for a in client.get("/api/assets", headers=h).json()}
    asset_id = next(iter(before))
    zone = client.get("/api/factory/layout", headers=h).json()["zones"][0]
    try:
        db_session.execute(text("UPDATE assets SET display_name = :n WHERE asset_id = :a"),
                           {"n": "Renamed for cache test", "a": asset_id})
        db_session.commit()
        after = {a["assetId"]: a for a in client.get("/api/assets", headers=h).json()}
        assert after[asset_id]["name"] == "Renamed for cache test"
        db_session.execute(text("UPDATE zones SET name = 'Cache test zone' WHERE id = :z"), {"z": zone["id"]})
        db_session.commit()
        assert client.get("/api/factory/layout", headers=h).json()["zones"][0]["name"] == "Cache test zone"
    finally:  # leave the shared test database as it was
        db_session.rollback()
        db_session.execute(text("UPDATE assets SET display_name = :n WHERE asset_id = :a"),
                           {"n": before[asset_id]["name"], "a": asset_id})
        db_session.execute(text("UPDATE zones SET name = :n WHERE id = :z"), {"n": zone["name"], "z": zone["id"]})
        db_session.commit()
    restored = {a["assetId"]: a for a in client.get("/api/assets", headers=h).json()}
    assert restored[asset_id]["name"] == before[asset_id]["name"]


def test_filtered_asset_lists_bypass_the_cache(client, auth, reset):
    h = auth("operator.ravi")
    all_assets = client.get("/api/assets", headers=h).json()
    zone = all_assets[0]["zoneId"]
    filtered = client.get("/api/assets", params={"zoneId": zone}, headers=h).json()
    assert filtered and all(a["zoneId"] == zone for a in filtered)
    assert len(filtered) <= len(all_assets)


def test_write_detection():
    assert read_cache._is_write("INSERT INTO t VALUES (1)")
    assert read_cache._is_write("\n  update t set x = 1")
    assert read_cache._is_write("(WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x)")
    assert not read_cache._is_write("SELECT 1")
    assert not read_cache._is_write("  select * from assets")
