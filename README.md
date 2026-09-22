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

The app is served at `http://localhost:5173`, and its health check is available at
`GET http://localhost:5173/health`.

Before opening a pull request, run the same checks as CI:

```bash
npm run lint
npm test
npm run build
```

## Branches

- `main` is protected. It holds the history that ships to staging.
- `develop` is protected. It is the integration branch.
- Cut feature branches from `develop` and merge them back through a pull request.
