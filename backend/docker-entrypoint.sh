#!/bin/sh
set -eu

cd /app
alembic upgrade head
exec python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000 \
  --ws websockets --ws-max-size 4096 --ws-max-queue 16 \
  --ws-ping-interval 20 --ws-ping-timeout 20
