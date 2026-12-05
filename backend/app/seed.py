"""Idempotent seed: `python -m app.seed` (from backend/). Options: --reset (restore the demo scenario),
--database-url URL (override DATABASE_URL)."""
from __future__ import annotations

import argparse
import json
import logging

from app.db.session import configure_engine, get_engine, new_session
from app.services import demo


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Seed the FactoryVerse database from data/seed and data/sops.")
    parser.add_argument("--reset", action="store_true", help="also run the demo reset (clears workflow data)")
    parser.add_argument("--database-url", help="override DATABASE_URL")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    if args.database_url:
        configure_engine(args.database_url)
    else:
        get_engine()
    db = new_session()
    try:
        result = demo.seed_all(db)
        if args.reset:
            result["reset"] = demo.reset_demo(db, None)
        print(json.dumps(result, indent=2))
    finally:
        db.close()


if __name__ == "__main__":
    main()
