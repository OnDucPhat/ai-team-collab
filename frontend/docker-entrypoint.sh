#!/bin/sh
set -eu

cd /app

# The node_modules volume hides the image install. Reinstall when it is empty
# or when package-lock.json has changed. node:bookworm-slim does not include cmp.
lock_matches=0
if [ -f node_modules/.lock-hash ]; then
  if node -e "const fs=require('fs'); process.exit(fs.readFileSync('package-lock.json').equals(fs.readFileSync('node_modules/.lock-hash'))?0:1)"; then
    lock_matches=1
  fi
fi

if [ "$lock_matches" -ne 1 ]; then
  npm ci
  cp package-lock.json node_modules/.lock-hash
fi

exec npm run dev -- --host 0.0.0.0 --port 5173
