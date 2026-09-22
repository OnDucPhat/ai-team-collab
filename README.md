# AI-Powered Team Collaboration Platform

Sprint 1 foundation repository for the team collaboration platform.

## Stack

- Frontend: React, TypeScript, Vite
- Backend: FastAPI (Python 3.12)
- Database: Supabase (PostgreSQL)

The stack decision is recorded in [docs/adr/0001-tech-stack.md](docs/adr/0001-tech-stack.md).

## Frontend

The React frontend lives in `frontend/`. Run it locally with:

```bash
cd frontend
npm ci
npm run dev
```

The app is served at `http://localhost:5173`. The development and preview servers
answer `GET` and `HEAD http://localhost:5173/health` with the build identity:

```json
{"service":"frontend","status":"ok","version":"0.1.0","commit":"8fe81f3","builtAt":"2026-09-22T14:58:35.448Z"}
```

The build writes this payload to `dist/health.json`. The commit comes from `GIT_COMMIT`
when it is set, and from `git rev-parse` otherwise. Set `GIT_COMMIT` in builds that run
without `.git`, such as a Docker build.

Vite does not run in production, so the host must serve `/health`. The deployment
configuration must do three things:

- Map `/health` to `/health.json`, before the SPA fallback to `index.html`.
- Send `Cache-Control: no-store` on that route, so a CDN never answers for the origin.
- Point the monitor at `/health` and assert that the body contains `"status":"ok"`.

For nginx:

```nginx
location = /health {
    access_log off;
    add_header Cache-Control "no-store";
    default_type application/json;
    alias /usr/share/nginx/html/health.json;
}
```

Before opening a pull request, run the same checks as CI:

```bash
npm run lint
npm test
npm run build
grep -q '"status":"ok"' dist/health.json
```

## Branches

- `main` is protected. It holds the history that ships to staging.
- `develop` is protected. It is the integration branch.
- Cut feature branches from `develop` and merge them back through a pull request.
