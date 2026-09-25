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
{"service":"frontend","status":"ok","version":"0.1.0","builtAt":"2026-09-22T14:58:35.448Z"}
```

The build writes this payload to `dist/health.json`.

Before opening a pull request, run the same checks as CI:

```bash
npm run format:check
npm run lint
npm test
npm run build
grep -q '"status":"ok"' dist/health.json
```

If `npm run format:check` fails, run `npm run format` to format the files with Prettier.

## Backend

The Python 3.12 FastAPI skeleton lives in [`backend/`](backend/README.md).
See its README for installation, startup, health checks, and verification commands.

## Branches

- `main` is protected. It holds the history that ships to staging.
- `develop` is protected. It is the integration branch.
- Cut feature branches from `develop` and merge them back through a pull request.
