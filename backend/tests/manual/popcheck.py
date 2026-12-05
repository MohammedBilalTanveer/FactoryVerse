"""Populated-database migration check: seeded data survives 0004 downgrade/upgrade (python tests/manual/popcheck.py)."""
import subprocess, sys
from pathlib import Path
from sqlalchemy import create_engine, text
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from app.core.config import get_settings
eng = create_engine(get_settings().database_url)
def count():
    with eng.connect() as c:
        return c.execute(text("select count(*), count(*) filter (where allow_overlap) from assets")).one() if 'allow_overlap' in [r[0] for r in c.execute(text("select column_name from information_schema.columns where table_name='assets'"))] else c.execute(text("select count(*), 0 from assets")).one()
def alembic(*a): subprocess.run([sys.executable, "-m", "alembic", *a], check=True, capture_output=True, cwd=Path(__file__).resolve().parents[2])
with eng.begin() as c: c.execute(text("update assets set allow_overlap = true where asset_id = 'CNC-A01'"))
print("before", count())
alembic("downgrade", "0003"); print("at 0003", count())
alembic("upgrade", "head"); print("after re-upgrade", count())
