"""Print the validation findings of the seeded layout (manual helper: python tests/manual/seedcheck.py)."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from app.core.config import get_settings  # noqa: E402
from app.db.session import configure_engine, new_session  # noqa: E402
from app.services.layout import validation  # noqa: E402
from app.services.layout.document import build_document  # noqa: E402

configure_engine(get_settings().test_database_url)
db = new_session()
doc = build_document(db.connection())
res = validation.validate(db, doc)
for f in res["errors"] + res["warnings"]:
    print(f["severity"], f["code"], f["message"])
print(json.dumps(res["stats"])[:200])
