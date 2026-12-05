"""RAG test helpers. Tests marked `needs_migration_0003` are skipped while the 0003 columns are absent
(the orchestrator runs them after merging the backend branch)."""
from __future__ import annotations

import pytest
from sqlalchemy import inspect


def pytest_configure(config):
    config.addinivalue_line("markers", "needs_migration_0003: requires migration 0003_knowledge_documents")


def _has_0003(db_url_engine) -> bool:
    cols = {c["name"] for c in inspect(db_url_engine).get_columns("maintenance_sops")}
    return "ingestion_status" in cols


@pytest.fixture(autouse=True)
def _skip_without_0003(request):
    if request.node.get_closest_marker("needs_migration_0003") is None:
        return
    database = request.getfixturevalue("database")  # session fixture: migrated schema
    from sqlalchemy import create_engine

    eng = create_engine(database)
    try:
        ok = _has_0003(eng)
    finally:
        eng.dispose()
    if not ok:
        pytest.skip("migration 0003_knowledge_documents not present")
