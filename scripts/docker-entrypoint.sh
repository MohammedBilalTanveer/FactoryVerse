#!/bin/sh
# Container entrypoint: migrate, then serve. Seeding runs inside the app on first start (AUTO_SEED) only when the
# database has no assets, so restarts never reset data. Never run `app.seed --reset` here (development only).
set -eu
echo "[entrypoint] alembic upgrade head"
python -m alembic upgrade head
echo "[entrypoint] starting uvicorn"
exec python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips="*" --no-server-header
