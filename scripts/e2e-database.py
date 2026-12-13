"""Create (when missing) the local database for browser tests and print its URL.

Browser tests reset the demo data, so they must never run on the development database.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from sqlalchemy import create_engine, text  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402

from app.core.config import get_settings  # noqa: E402

NAME = "factoryverse_e2e"

url = make_url(get_settings().database_url)
if url.host not in ("127.0.0.1", "localhost"):
    sys.exit("Refusing to run browser tests against a database that is not local.")
engine = create_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")
with engine.connect() as conn:
    if not conn.execute(text("SELECT 1 FROM pg_database WHERE datname = :name"), {"name": NAME}).scalar():
        conn.execute(text(f'CREATE DATABASE "{NAME}"'))
print(url.set(database=NAME).render_as_string(hide_password=False))
