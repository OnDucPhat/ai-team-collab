# Backend

Sprint 1 FastAPI skeleton for SCRUM-29, following ADR-0001. Requires Python 3.12.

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

The package must be installed before startup. No environment variables or database
credentials are required for this skeleton.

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

Install the package with `python -m pip install .`, then run:

```bash
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1
```

Configure the deployment provider's port if it differs from 8000. Use one worker
to accommodate the planned in-process WebSocket room manager. Deployment and
Docker Compose configuration are separate infrastructure work items.

## Structure and scope

- `app/main.py`: application factory and ASGI entry point.
- `app/health.py`: health router and Pydantic response contract.
- `tests/test_health.py`: public health behavior and OpenAPI contract checks.

Future feature routers can be registered in `create_app()`. Authentication,
Supabase PostgreSQL access, Alembic migrations, and WebSocket implementation
remain separate backlog items. Database credentials will be server-side
environment variables, as required by ADR-0001.
