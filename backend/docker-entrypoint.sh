#!/bin/sh
set -eu

cd /app
alembic upgrade head
exec python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
