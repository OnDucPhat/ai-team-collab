#!/bin/sh
# Start the API on Render. Local Compose uses docker-entrypoint.sh instead.
set -eu

if [ -z "${PORT:-}" ]; then
  echo "PORT is not set" >&2
  exit 1
fi

# Render's load balancer is the only client that can open this port, so trust
# its X-Forwarded-Proto. Do not copy this allowlist to a host that accepts
# direct client connections. Rate limiting still ignores the client IP.
exec python -m uvicorn app.main:app \
  --host 0.0.0.0 \
  --port "$PORT" \
  --workers 1 \
  --proxy-headers \
  --forwarded-allow-ips='*'
