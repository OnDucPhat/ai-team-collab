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
expose `GET` and `HEAD http://localhost:5173/health`. Production builds include
`dist/health.json`; static-only deployments should monitor `/health.json` so the
response retains the `application/json` content type. Production monitors should
also assert that the JSON body contains `"status":"ok"`, rather than relying on
the HTTP status alone.

Before opening a pull request, run the same checks as CI:

```bash
npm run lint
npm test
npm run build
test -f dist/health.json
```

## Branches

- `main` is protected. It holds the history that ships to staging.
- `develop` is protected. It is the integration branch.
- Cut feature branches from `develop` and merge them back through a pull request.
