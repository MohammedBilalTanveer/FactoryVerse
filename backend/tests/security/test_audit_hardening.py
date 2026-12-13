"""SECURITY: findings from the authorization / input-limit audit (route-level defence in depth, bounded lists)."""
from __future__ import annotations

import pytest


def test_demo_reset_route_refuses_in_production_even_for_supervisor(client, auth, settings_override):
    h = auth("supervisor.meera")
    settings_override(app_env="production")  # the middleware is not mounted in tests; the route must refuse on its own
    r = client.post("/api/demo/reset", headers=h)
    assert r.status_code == 404 and r.json()["error"]["code"] == "NOT_FOUND"


def test_demo_reset_still_works_for_supervisor_in_development(client, auth):
    assert client.post("/api/demo/reset", headers=auth("supervisor.meera")).status_code == 200


@pytest.mark.parametrize("path", ["/api/knowledge/documents", "/api/inventory/parts"])
def test_list_limit_is_bounded(client, auth, path):
    h = auth("supervisor.meera")
    assert client.get(path, headers=h).status_code == 200
    assert client.get(path, params={"limit": 1}, headers=h).status_code == 200
    assert len(client.get(path, params={"limit": 1}, headers=h).json()) == 1
    for bad in (0, 1001, -1):
        r = client.get(path, params={"limit": bad}, headers=h)
        assert r.status_code == 400 and r.json()["error"]["code"] == "VALIDATION_ERROR"

