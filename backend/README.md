# Backend

Sprint 1 FastAPI skeleton for SCRUM-29, the database setup for SCRUM-30, and
user registration for SCRUM-37, following ADR-0001. Requires Python 3.12.

## Local setup

From the repository root:

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -e ".[dev]"
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

On Windows, activate with `.venv\Scripts\Activate.ps1` in PowerShell.

The package must be installed before startup. The API starts without environment
variables, and `GET /health` works without them. Registration and migrations need
`DATABASE_URL`; see [Database](#database). The API does not read `.env` itself, so
pass it to uvicorn when you want to register users locally:

```bash
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --env-file .env
```

## Health check and API documentation

```bash
curl --fail http://127.0.0.1:8000/health
```

`GET /health` is public and returns HTTP 200 with:

```json
{"service":"backend","status":"ok"}
```

This is a liveness check: it confirms the API can serve requests. It does not
indicate database connectivity or dependency readiness.

- Interactive Swagger UI: `http://127.0.0.1:8000/docs`
- OpenAPI schema: `http://127.0.0.1:8000/openapi.json`

## Registration

`POST /auth/register` creates an account (Story 1.1). It is public and does not
log the user in; login and tokens are Story 1.2.

```bash
curl -X POST http://127.0.0.1:8000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com","password":"correct horse 1","display_name":"Ada"}'
```

| Field | Rule |
|---|---|
| `email` | A valid address of at most 254 characters. Surrounding spaces are trimmed and the address is lowercased, so `Ada@Example.com` and `ada@example.com` are the same account. |
| `password` | At least 8 characters, at least one letter and one digit, and at most 72 bytes in UTF-8 (the bcrypt limit; a non-ASCII character such as `é` or `ậ` takes 2 to 4 bytes). Stored only as a bcrypt hash. |
| `display_name` | 1 to 100 characters after trimming. |

| Status | Body |
|---|---|
| `201` | `{"id", "email", "display_name", "created_at"}`. Never contains the password or its hash. |
| `409` | `{"detail": "An account with this email already exists."}` |
| `422` | FastAPI validation errors. Each item in `detail` names the field in `loc`, for example `["body", "password"]`. |

## Database

The database is a Supabase project used as plain PostgreSQL (ADR-0001). The schema
is the Alembic history in `migrations/versions/`. Any PostgreSQL 15+ instance runs
the same history.

### Connect

Copy `.env.example` to `.env` in `backend/` and set `DATABASE_URL`. In Supabase,
open **Connect**, choose **Session pooler**, and append `?sslmode=require`.
Percent-encode special characters in the password. `.env` is git-ignored. Share
the connection string privately, never in git or a public channel. A variable
set in the shell overrides `.env`.

### Apply migrations

Run from `backend/` with the virtual environment active:

```bash
alembic upgrade head        # apply every pending revision
alembic current             # show the applied revision
alembic history             # list revisions
alembic downgrade -1        # undo the last revision
alembic upgrade head --sql  # print the SQL without running it
```

### Add a revision

1. Add or change the model in `app/models.py`.
2. Generate the revision with the next number:
   `alembic revision --autogenerate -m "create workspaces" --rev-id 0002`
3. Read the generated file. Autogenerate does not write row level security and
   can miss check constraints, so add them by hand.
4. Run the migration tests against a throwaway database (below).

Rules:

- A pull request that adds or changes a table includes its own revision. There
  is no separate migration task.
- Never edit a revision after it is merged into `develop`. Add a new one.
- Every new table in `public` runs `ALTER TABLE <name> ENABLE ROW LEVEL SECURITY`
  in its revision. Supabase exposes `public` through its Data API, and RLS with no
  policies keeps the `anon` and `authenticated` roles out. The API connects as the
  table owner, which RLS does not restrict.
- Before merging, rebase on `develop` and point `down_revision` at the current
  head. `alembic heads` must print one revision.

### Test against a throwaway database

The migration and registration tests run only when `TEST_DATABASE_URL` is set.
They upgrade and downgrade that database, so never point it at Supabase.

```bash
docker run -d --name ai-team-collab-test-db -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgres:17
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:55432/postgres pytest
```

In PowerShell, set the variable with
`$env:TEST_DATABASE_URL = "postgresql://postgres:postgres@localhost:55432/postgres"`
before running `pytest`. CI runs the same tests against a `postgres:17` service on
every pull request.

## Verification

Run from `backend/` with the virtual environment active:

```bash
ruff check .
ruff format --check .
pytest
python -m build
```

The `dev` extra provides the tools used by the backend CI job on `develop`:
`pip install -e ".[dev]"`, `ruff check .`, and `pytest`.

## Deployment entry point

Install the package with `python -m pip install .`, apply migrations from
`backend/`, then start the server:

```bash
alembic upgrade head
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1
```

Configure the deployment provider's port if it differs from 8000. Use one worker
to accommodate the planned in-process WebSocket room manager. Local Docker Compose
is documented in the repository README. Staging deploy is a separate work item.

## Structure and scope

- `app/main.py`: application factory and ASGI entry point.
- `app/health.py`: health router and Pydantic response contract.
- `app/auth.py`: registration router, request and response contracts, and bcrypt
  hashing.
- `app/db.py`: declarative `Base` with the constraint naming convention,
  `database_url()`, and the `get_session()` dependency. The engine is created on
  the first request that needs it and disposed when the app shuts down.
- `app/models.py`: ORM models that autogenerate compares against.
- `migrations/`: Alembic environment and revisions.
- `tests/test_health.py`: public health behavior and OpenAPI contract checks.
- `tests/test_auth.py`: registration validation, hashing, and database behavior.
- `tests/test_db.py`, `tests/test_migrations.py`: connection settings, the engine
  lifecycle, and the migration round trip.

Future feature routers can be registered in `create_app()`. Login, tokens, and
the WebSocket implementation remain separate backlog items. Database credentials
are server-side environment variables, as required by ADR-0001.
