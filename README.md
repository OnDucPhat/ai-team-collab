# AI-Powered Team Collaboration Platform

Sprint 1 foundation repository for the team collaboration platform.

## Stack

- Frontend: React, TypeScript, Vite, Tailwind CSS v4
- Backend: FastAPI (Python 3.12)
- Database: Supabase (PostgreSQL)

The stack decision is recorded in [docs/adr/0001-tech-stack.md](docs/adr/0001-tech-stack.md).

Read [AGENTS.md](AGENTS.md) before you change the frontend. It lists the frontend
rules for structure, styling, tests, and Git workflow, for people and for AI coding
agents.

## Frontend

The React frontend lives in `frontend/`. It needs Node.js 22.22.2 or later on the
22 line, 24.15.0 or later on the 24 line, or 26 and later (the `engines` field in
`frontend/package.json`). Run it locally with:

```bash
cd frontend
npm ci
npm run dev
```

The app is served at `http://localhost:5173`. During `npm run dev`, requests to
`/auth` are proxied to `http://127.0.0.1:8000`. Set `VITE_DEV_API_PROXY` to send
them somewhere else. `GET /health` on this port stays the frontend health check.

The development and preview servers
answer `GET` and `HEAD http://localhost:5173/health` with the build identity:

```json
{"service":"frontend","status":"ok","version":"0.1.0","builtAt":"2026-09-22T14:58:35.448Z"}
```

The build writes this payload to `dist/health.json`.

The landing page's **Create workspace** links open `/register`. Registration
validates input in the browser and calls `POST /auth/register`; success shows the
registered email without signing the user in. Duplicate-email and validation
errors appear beside their fields.

API requests use `${import.meta.env.VITE_API_BASE_URL ?? ''}/auth/register`.
Leave `VITE_API_BASE_URL` unset for same-origin requests. Pointing it at another
origin also needs CORS on the API, which the backend does not enable yet, so the
browser would block every request. Local registration needs
the `/auth` Vite proxy supplied by PR #12 (SCRUM-31) and the backend on port 8000;
this feature does not add its own proxy configuration.

Components are styled with Tailwind CSS utility classes. The theme (colors, fonts,
and breakpoints) is in `frontend/src/index.css`, the only stylesheet. Prettier
formats the code and sorts the Tailwind classes with `prettier-plugin-tailwindcss`.

Before opening a pull request, run the same checks as CI:

```bash
npm run format:check
npm run lint
npm test
npm run build
grep -q '"status":"ok"' dist/health.json
```

If `npm run format:check` fails, run `npm run format` to format the files with Prettier.

## Workspace creation and listing (SCRUM-46)

The workspace page is `/app/workspaces`, also linked as **My workspaces** in the
landing-page footer. It lists the signed-in user's memberships and creates a
workspace with that user as owner. Names are trimmed and limited to 1–100 Unicode
characters; the API rejects control characters. Loading, empty, validation, network-error, and session-expiry states
are handled in the page.

Run the backend on port 8000 and the frontend on port 5173. Vite's shared
`devServer()` helper proxies `/auth` and `/workspaces` API requests to
`http://127.0.0.1:8000` by default; set
`VITE_DEV_API_PROXY` in the shell for a different backend address. Production
hosting must forward `/workspaces` to the backend and serve the SPA for
`/app/workspaces`. Requests use same-origin cookies.

**Authentication prerequisite:** login is being implemented separately. Until its
verified identity is connected to `app.core.identity.get_current_user`, workspace
requests return 401 and the page asks the user to sign in. See the backend README
for the integration contract. No user-ID header or browser-side identity bypass
is provided. The existing landing registration/sign-in actions are unchanged so
they can be connected by the authentication work.

## Backend

The Python 3.12 FastAPI skeleton lives in [`backend/`](backend/README.md).
See its README for installation, startup, health checks, and verification commands.

## Local stack

Docker Compose runs the frontend, the API, and a throwaway Postgres 17. It does
not use Supabase. Shared development data and staging stay on the Supabase
project from ADR-0001.

```bash
docker compose up --build
```

| Service | Address |
|---|---|
| Frontend | http://localhost:5173 |
| API | http://localhost:8000 (`/docs` for Swagger) |
| Postgres 17 | `db:5432` inside Compose, database `postgres`, user `postgres`, password `postgres` |

The API runs `alembic upgrade head` before it starts. Inside Compose, the Vite
dev server proxies `/auth` to the API container. `http://localhost:5173/health`
remains the frontend health check. Register a user against the API with the
`POST /auth/register` example in the backend README.

Postgres is not published on the host, so it does not collide with a local
database on port 5432 or with the backend test database on port 55432. Open a
shell with `docker compose exec db psql -U postgres`.

Stop the stack with `docker compose down`. `docker compose down -v` also deletes
the local database volume. After a dependency change, run `docker compose up --build`
again.

## Branches

- `main` is protected. It holds the history that ships to staging.
- `develop` is protected. It is the integration branch.
- Cut feature branches from `develop` and merge them back through a pull request.
