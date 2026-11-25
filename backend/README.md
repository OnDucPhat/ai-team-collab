# Backend

Member mention request metadata and workspace notification endpoints are documented
in [the mentions guide](../docs/guides/member-mentions.md). Apply migration
`b80e0045c001` before starting the updated API.

## AI task suggestions (SCRUM-85)

The authenticated, same-origin suggestion route reads one authorized ordinary
channel message and returns a title/description draft without persistence.
It rechecks current session/membership before every provider attempt and before
returning a result. Creation remains an explicit call to the task CRUD API.
See [the HTTP/error/configuration guide](../docs/guides/ai-task-suggestions.md)
and [ADR-0008](../docs/adr/0008-ai-feature-operations.md) for bounded retry,
single-worker admission and sanitized usage logs. No migration is added.

## Emoji reactions (SCRUM-79)

Run `alembic upgrade head` to add revision `a79e0044c001` after `4b5e89fafe4a`.
The new RLS-protected table stores one `(message_id, user_id, emoji)` row per
reaction. Batch snapshots, idempotent PUT state changes and paginated people lists
use current channel membership independently of announcement posting authority.
Native Unicode emoji are validated/canonicalized on the server. Changed commits
publish only a message-ID invalidation through the existing authorized rooms.
See [the reaction contract and rollback requirements](../docs/guides/emoji-reactions.md).

## WebSocket transport

`/ws` provides authenticated, same-origin native WebSockets using the existing
session cookie. See the [protocol and integration guide](../docs/guides/websocket.md)
for room commands, authorization, client lifecycle and server publishing.
Channel joins deny access until the channel REST membership service is integrated.
The new `websockets` dependency enables Uvicorn's transport; rebuild images or
reinstall the package after this update. Both container startup commands set a
4 KiB frame limit, queue size 16, and 20-second protocol ping interval/timeout.
When running Uvicorn directly, append `--ws websockets --ws-max-size 4096
--ws-max-queue 16 --ws-ping-interval 20 --ws-ping-timeout 20`.

## Workspace invitations (SCRUM-48)

Apply `alembic upgrade head` before running the API. Revision `0006` follows
password-reset revision `0005`; it creates `invitations` with RLS enabled and no
Data API policies. Only token hashes are persisted, never the emailed secret.
Workspace deletion cascades invitations as well as memberships.

- `POST /workspaces/{id}/invitations` accepts `{"email":"person@example.com"}`.
  The current owner/admin membership is checked with the shared authorization
  helper. Returns **202** when queued, **409** for an existing member or an active
  pending invitation. Addresses are normalized like registration. New recipients
  do not need an account yet.
- An explicit `"resend":true` on that same request replaces a pending link,
  invalidating the old token and renewing its seven-day lifetime. This also lets
  administrators retry after failed email delivery. It cannot invite an existing
  member. Expired invites can be replaced with a normal request.
- `POST /workspaces/invitations/accept` accepts `{"token":"<emailed token>"}`.
  Requires a current authenticated account with the invited email. Returns the
  workspace using the existing workspace response contract. Joins as **member**;
  a pre-existing higher role is never overwritten. Membership creation and token
  consumption commit together. Replays, expired tokens, and deleted workspaces
  return **400**; a different account returns **403** without consuming the invite.
- Both endpoints require the normal same-origin/session checks. Missing identity
  returns **401**, insufficient invitation permission **403**, and an invisible
  workspace **404**. Validation errors do not echo tokens. Every response is
  `Cache-Control: no-store`. Each endpoint allows five attempts per account per
  15-minute window, plus the existing trusted-IP limit when configured. The
  existing limiter is process-local; use one API worker until a shared limiter is
  introduced.

All invitation/membership mutations lock the workspace before child rows, matching
SCRUM-47/49/50. A partial unique index enforces one pending invite per workspace
and email. Concurrent issuance/acceptance, rollback, cascade, role checks, expiry,
replay and subsequent member-list/leave access have database-backed tests.

### Email and local verification

Uses the password-reset SMTP settings and transport (`SMTP_HOST`, `SMTP_PORT`,
`SMTP_SECURITY`, `SMTP_FROM`, optional username/password, and `FRONTEND_URL`). See
[email setup](../docs/guides/password-reset-email.md). `FRONTEND_URL` must be a
trusted origin serving both the SPA and API; the separate GitHub Pages staging
origin does not yet support authenticated flows. No CORS/security bypass is added.

Delivery currently uses the existing in-process background task, not a durable
queue: 202 confirms queuing, **not delivery**. Provider failures log a generic
message without recipient/token/SMTP details. Configure a real provider for
deployment; local Compose captures mail at `http://localhost:8025`.

1. Sign in as owner/admin, open **View members**, and enter an invitee email.
2. Open the invitation in Mailpit. Links use `/accept-invitation#token=...` so the
   secret stays out of HTTP access logs and Referer headers.
3. Sign in/register with the matching email in the provided new tab, then return
   to the invitation and explicitly accept. No GET request creates membership.
4. Verify the workspace appears and its member list is available. The owner can
   now manage the new member through the existing role/removal controls.

Integration: synced from `develop` at `0e79284`, including #22–#25. Member listing
and management stay owned by the merged SCRUM-49/50 code; invitations add a form
to that page rather than a competing member API. Pending #26 is deployment-only;
its migration startup command will pick up revision 0006 without another script.

Sprint 1 FastAPI skeleton for SCRUM-29, the database setup for SCRUM-30, and
user registration, login/session, and workspace creation/listing for SCRUM-46,
following ADR-0001. Requires Python 3.12.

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
`DATABASE_URL`; login also needs `SESSION_SECRET`. See [Database](#database).
The API does not read `.env` itself, so pass it to uvicorn when you want to use
authentication locally:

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
log the user in.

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

## Login and session

`POST /auth/login` verifies an email and password. On success it returns the
same public user fields as registration and sets an eight-hour JWT in the
`session` cookie. The response never exposes the token to JavaScript.

```bash
curl -i -c cookies.txt -X POST http://127.0.0.1:8000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com","password":"correct horse 1"}'
curl -b cookies.txt http://127.0.0.1:8000/auth/session
curl -i -b cookies.txt -X POST http://127.0.0.1:8000/auth/logout
```

- `POST /auth/login`: HTTP 200 on success or HTTP 401 with one generic message
  for an unknown email or wrong password. HTTP 429 with `Retry-After` once the
  rate limit is hit, and HTTP 503 if `SESSION_SECRET` is not configured.
- `GET /auth/session`: HTTP 200 with the signed-in user, or HTTP 401 when the
  cookie is missing, invalid, expired, or refers to a deleted user.
- `POST /auth/logout`: HTTP 204 and expires the cookie. It also bumps the
  user's `session_version`, so every outstanding token for that user (on any
  device) stops verifying, not just the cookie in this browser.

The cookie is `HttpOnly`, `SameSite=Lax`, and `Secure` by default. Set
`SESSION_COOKIE_SECURE=false` only for local HTTP development. Set
`SESSION_SECRET` to at least 32 random bytes; generate one with
`python -c "import secrets; print(secrets.token_urlsafe(32))"`. Changing the
secret signs every existing session out.

### Rate limiting and known limitations

`/auth/login` and `/auth/register` allow 5 failures per email in a 15-minute
window, then return 429 with `Retry-After`. Login is checked before bcrypt, so
guessing cannot also exhaust CPU. Known trade-offs:

- The limiter is in-memory and **per process**: running more workers multiplies
  the effective limit. Move it to a shared store (Redis) before scaling out.
- The per-email limit lets anyone lock a known account out for 15 minutes with
  5 bad passwords. A correct password resets that account's counter.
- The client IP is only used when `RATE_LIMIT_TRUST_CLIENT_IP=true`. Enable it
  only when uvicorn trusts forwarded headers (`--proxy-headers
  --forwarded-allow-ips=<proxy>`); otherwise every caller shares the proxy's
  address and 5 failures would lock out everyone. The reverse proxy must
  preserve `Host` and `X-Forwarded-Proto`.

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

1. Add or change the model in the relevant feature’s `models.py` (register it in `app/models.py`).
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

The database integration tests, including registration, profile persistence and avatar storage,
run only when `TEST_DATABASE_URL` is set.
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

## AI text provider (SCRUM-68)

`app/features/ai/provider.py` exposes `TextProvider.generate_text(prompt,
system_prompt=...)` and its `DeepSeekProvider` implementation. It returns text,
reported model and optional token usage; `AIProviderError.code` is the stable
failure contract. Load server settings with `load_ai_settings()`, then construct
the provider. AI is not initialized at application startup.

| Server variable | Default | Allowed values |
|---|---|---|
| `AI_ENABLED` | `false` | `true` / `false` |
| `DEEPSEEK_API_KEY` | empty | Required when enabled; secret, never commit |
| `DEEPSEEK_MODEL` | `deepseek-flash` | `deepseek-flash`, `deepseek-v4-pro` |
| `AI_MAX_OUTPUT_TOKENS` | `1024` | Integer 1–4096 |
| `AI_TIMEOUT_SECONDS` | `30` | Overall deadline, 1–60 seconds |

Use backend environment variables or an ignored local `.env`; the frontend never
receives the key. Combined system/user input is limited to 16,000 characters and
response bodies to 128 KiB. The fixed endpoint is `https://api.deepseek.com/chat/completions`;
thinking, redirects and environment proxies are disabled. See
[the provider contract](https://api-docs.deepseek.com/api/create-chat-completion/)
and [ADR-0005](../docs/adr/0005-ai-provider-deepseek.md).

Error codes: `disabled`, `configuration`, `invalid_input`, `invalid_request`,
`credentials`, `balance`, `rate_limit`, `timeout`, `unavailable`, `output_limit`,
`content_filter`, and `invalid_response`. Incomplete output is not success.
Errors contain neither keys nor provider replies. There are no automatic retries;
a timeout does not prove DeepSeek stopped processing or charging the request.

Run from `backend/` with the package installed:

```bash
pytest tests/test_ai_provider.py tests/test_ai_smoke.py
python -m app.features.ai.smoke
```

The default smoke command is offline and ignores live credentials. After setting
`AI_ENABLED=true` and `DEEPSEEK_API_KEY` in the backend environment, use
`python -m app.features.ai.smoke --live` for one billable request with a fixed
synthetic prompt. It prints only status, model and token counts; an error returns
exit code 1. Use a small output budget for this connectivity check. Never put a
real key in a command argument, Jira comment or frontend variable.

This foundation has no new API route, database read, frontend UI or task write.
Future feature handlers must verify channel access before supplying real context,
and confirm suggestions with the user before creating a task. Summary/task quality
needs a separate evaluation; connectivity alone is not that acceptance evidence.

### AI quality evaluation (SCRUM-120)

`python -m app.features.ai.evaluation` runs the 20 synthetic SCRUM-136 samples
(T01–T12 task suggestions, S01–S08 summaries) through the production prompts and
parsers and prints a Markdown table of outputs. The default run uses a mock
provider. With the same environment as the live smoke check,
`python -m app.features.ai.evaluation --live --out eval.md` makes 20 billable
DeepSeek requests that contain only the samples. People score the table with the
rubric in the SCRUM-136 document; SCRUM-120 passes at 80% or more. Keep the
output file out of Git.

## Backend structure

```text
app/
  main.py                    Application composition and lifecycle
  core/
    database.py              Shared database metadata and sessions
    identity.py              Verified identity dependency
  features/
    auth/
      models.py              User entity
      schemas.py             Registration and login contracts
      service.py             Account persistence and credential verification
      session.py             JWT cookies and verified identity middleware
      router.py              Registration, login, and session endpoints
    health/router.py         Liveness endpoint
    workspaces/
      models.py              Workspace and membership entities
      schemas.py             Create/update/list contracts
      authorization.py       Shared locked membership-role check (ADR-0003)
      service.py             Transactions and member-scoped queries
      router.py              Workspace HTTP endpoints
    channels/
      models.py              Channel and channel membership entities
      schemas.py             Create/list contracts
      service.py             Transactions and visibility-scoped queries
      router.py              Channel HTTP endpoints
  models.py                  Registry of all models for Alembic discovery
migrations/                  Versioned schema changes
tests/                       API, service, lifecycle, and migration tests
```

Routers handle HTTP, schemas define contracts, and services own persistence rules.
Shared infrastructure belongs in `core/`. `main.py` composes routers. The model
registry imports entities for Alembic; it contains no business behavior.
The ASGI entry point remains `app.main:app`.

## Create and list workspaces (SCRUM-46)

- `POST /workspaces`: body `{"name": "Design team"}`; returns HTTP 201 with
  `id`, `name`, `created_by`, `created_at`, `updated_at`, and `role: "owner"`.
- `GET /workspaces`: returns HTTP 200 with an array of the current user's
  workspaces, newest first (UUID breaks timestamp ties). An account without
  memberships receives `[]`. Each item includes the caller's role.
- Names are trimmed and must contain 1–100 Unicode characters. Unicode control
  characters (including NUL, tabs, and newlines) are rejected before trimming.
  Repeated names
  are allowed; the ERD does not make names unique. Additional create fields
  are rejected, including caller-supplied owner IDs and roles.
- Workspace creation and the creator's owner membership commit together.
  Listing is filtered by membership, not creator, so invited users will also
  see their workspaces once invitations are implemented.
- Revision `0002` adds `workspaces` and `workspace_members`, including foreign
  keys, the membership role constraint, a user lookup index, and RLS.
  Revision `0001` remains unchanged.

### Edit and delete workspaces (SCRUM-47)

- `PATCH /workspaces/{workspace_id}` accepts `{"name":"New team name"}` and
  returns 200 with the updated workspace and the caller's role. Owners and admins
  may rename; names use the same trimming, 1–100-character limit, and rejection
  of control characters as creation. Extra fields are rejected. `created_by`
  and `created_at` remain unchanged; changing the name updates `updated_at`.
- `DELETE /workspaces/{workspace_id}` requires the owner role and returns 204
  with no body. The database cascades deletion to memberships, not user accounts.
  Deleting the whole workspace is allowed even when it has only one owner;
  ADR-0003's last-owner rule applies to membership removal/demotion/leave.
- Both routes use verified session identity and the existing same-origin check.
  Send `Origin` matching the public request origin; missing/foreign origins are
  rejected with 403. Proxies must preserve the public Host and scheme.
- Unauthenticated requests return 401. Missing workspaces and non-members both
  return 404; members below the required role receive 403. Invalid input is 422.
  Workspace responses (including these errors) use `Cache-Control: no-store`.
- `authorization.require_workspace_role` reads membership, never `created_by`,
  to authorize. It locks the workspace first and the caller's membership second,
  holding locks until the mutation commits or rolls back. Future membership
  mutations must use a consistent lock order when they also lock the workspace.
- No migration is added: revision `0002` already supplies the name column,
  timestamps, and membership delete cascade. Future channel/invitation tables
  need their own deletion policy when those features ship.

The UI offers inline editing to owners/admins and a separate confirmation before
owner deletion. It updates the list only after a successful server response,
retains input on failure, and clears private workspace data on 401.

### Authentication integration

The session middleware verifies the signed cookie and confirms that its user
still exists before setting `request.state.current_user`. Workspace routes use
`app.core.identity.get_current_user`, so a valid login can create and list
workspaces without a development bypass or browser-supplied user ID.

### Scope

Workspace creation, listing, renaming, and deletion are implemented. Member
roles are documented below. Invitations and channels are separate stories. The frontend
route is `/app/workspaces`; it requires an authenticated session.

Future feature routers can be registered in `create_app()`. The WebSocket
transport is available at `/ws`; channel/message integration remains feature work.
Database credentials and the
session secret are server-side environment variables, as required by ADR-0001.

## Password reset and email

For provider setup, production environment values, Docker overrides, and a
delivery check, follow [the real email setup guide](../docs/guides/password-reset-email.md).

Apply `alembic upgrade head` for revision `0005`, which creates the RLS-protected
`password_reset_tokens` table. It holds one SHA-256 token hash and expiry per
user; raw tokens are sent only by email. Requests serialize on the user row, and
token consumption, bcrypt password replacement, and session-version increment
commit together. Concurrent use succeeds once. Deleting a user removes its link.

- `POST /auth/forgot-password`: `{"email":"ada@example.com"}` returns 202 with
  the same generic message for existing and unknown accounts. Existing accounts
  receive a cryptographically random 256-bit reset link expiring in 30 minutes.
  Each new request replaces the previous link.
- `POST /auth/reset-password`: `{"token":"<email token>","new_password":"fresh password 2"}`
  returns 204, revokes all existing sessions, and clears the caller's cookie.
  No automatic sign-in occurs. Invalid, used or expired tokens return 400.
  Password rules match registration: at least 8 Unicode characters, at least one
  letter and one decimal digit, at most 72 UTF-8 bytes.
- Both endpoints require `Origin` to match the public request origin, set
  `Cache-Control: no-store` even on errors, and omit submitted secrets from
  validation responses. Invalid input returns 422, untrusted Origin 403,
  throttled attempts 429 with `Retry-After`, and invalid server configuration 503.

Set these server-only variables in the process environment (or the gitignored
local `.env` loaded through `uvicorn --env-file .env`):

| Variable | Meaning |
|---|---|
| `SMTP_HOST` | SMTP server hostname; required for recovery |
| `SMTP_PORT` | Port 1–65535; defaults to 587, or 465 with `tls` |
| `SMTP_SECURITY` | `starttls` (default), `tls` for implicit TLS, or `none` for local Mailpit |
| `SMTP_USERNAME`, `SMTP_PASSWORD` | Optional paired credentials; required together for authenticated SMTP |
| `SMTP_FROM` | Sender email address; required |
| `FRONTEND_URL` | Public frontend origin, e.g. `https://app.example.com`; no path/query/fragment |

TLS modes verify the SMTP server certificate. Use `none` only for local Mailpit.
`FRONTEND_URL` requires HTTPS except for localhost/loopback development. Reset
links are built from this configured origin, never a request Host header. Tokens
are in the URL fragment so they are absent from HTTP logs and Referer headers.
The reset page stores the token in `sessionStorage` for that tab, then removes
the fragment. A refresh on the same tab can still submit it. The stored token
is deleted after a successful reset or a rejected link.

SMTP is optional for API startup, registration, and login. Missing/invalid mail
settings return the same 503 for all recovery addresses. Delivery runs as an
in-process background task after the generic response, with a 10-second SMTP
timeout. A delivery error is logged without an address, token, credentials or
provider reply. A 202 confirms acceptance, not delivery; retry later or check the
mail provider if no message arrives. This implementation has no durable email
queue or automatic delivery retry; configure a real provider and verify delivery
before deployment.

Recovery requests are limited to 5 per normalized email per 15 minutes, counting
known and unknown addresses equally. Token submissions are limited to 5 per
token hash per 15 minutes. With `RATE_LIMIT_TRUST_CLIENT_IP=true`, both also
limit by verified client IP. Enable that only after configuring a trusted proxy
as described above. Limits are in-process and require the documented single
worker; use shared rate-limit state before scaling. Invalid random tokens do not
run bcrypt. Expired rows are replaced on the next recovery request, so storage
is bounded to one row per account.

## Workspace members and roles (SCRUM-49/50)

All member endpoints use the verified session and current database membership,
following ADR-0003. They return `Cache-Control: no-store`; writes require a matching
browser Origin. The `/workspaces` proxy preserves the public Host.

- `GET /workspaces/{id}/members`: any member may read. Returns
  `{workspace: {id, name}, current_user_id, members: [...]}`. Each member has
  `user_id`, `display_name`, `role`, and `joined_at`, ordered by `joined_at` then
  `user_id`. Private account fields are excluded.
- `PATCH /workspaces/{id}/members/{userId}`: owner-only, with exactly
  `{"role": "owner" | "admin" | "member"}`. Returns the updated member (200).
  A caller cannot change their own role or create a membership this way.
- `DELETE /workspaces/{id}/members/{userId}`: an admin may remove a member;
  an owner may remove an admin or member. Returns empty 204. Self-removal uses
  the dedicated `/me` route. Accounts and other workspaces are preserved.
- `DELETE /workspaces/{id}/members/me`: leave as the authenticated user, returning
  empty 204. The last owner receives 409 and must promote another member first.
  Leaving does not log the user out; subsequent workspace requests return 404.
- Missing/revoked session returns 401; insufficient permissions or a foreign/missing
  Origin returns 403; a non-member or missing workspace/target returns 404; an
  invalid payload returns 422. Last-owner violations return 409.

Role changes, removal and leave lock the workspace first, then its membership rows
in one transaction. Concurrent changes cannot remove the last owner.
`created_by` is never authority and is preserved. No migration is needed.

### Integration with SCRUM-47/48

- The shared `authorization.py` helper is taken from SCRUM-47 at `af98314`, with
  the same function contract and workspace-before-membership lock order. When #23
  lands, preserve one helper and the explicit public-Host workspace proxy.
- SCRUM-49 supplies the member-list API and page. SCRUM-48 remains responsible for
  invitation creation/acceptance. Its accepted invitations must create `member`
  memberships, and any membership mutation must follow the same lock order.
- Until SCRUM-48 is available, automated tests populate memberships in a throwaway
  PostgreSQL database. There is no production invite bypass or browser mock.
- Self role changes and direct removal of another owner are rejected with 403.
  To remove another owner, first change their role to admin/member. This conservative
  rule is provisional until the owner-removal acceptance criteria are confirmed.
  Jira acceptance criteria were unavailable;
  reconcile these contracts with SCRUM-43/48 before full invitation-flow acceptance.
- The members page owns its confirmation dialogs and API adapter, separate from
  SCRUM-47's workspace rename/delete UI. When SCRUM-48 lands, reconcile the member
  list contract/navigation and exercise invite -> accept -> role -> remove/leave.

Files to review when integrating those stories (paths from the repository root):

| Integration point | Files |
|---|---|
| Shared authorization and transaction lock order (47/48) | `backend/app/features/workspaces/authorization.py`, `members_service.py` in the same folder |
| Member HTTP contract (48) | `backend/app/features/workspaces/members_router.py`, `members_schemas.py` in the same folder |
| Public Host preservation (47) | `frontend/vite.config.ts`, `frontend/tests/profileProxy.test.ts` |
| Member list, invitation entry point and navigation (48) | `frontend/src/features/workspaces/WorkspaceMembersPage.tsx`, `WorkspacesPage.tsx`, `membersApi.ts` in the same folder; `frontend/src/app/App.tsx` |
| Permission, concurrency and interface regression coverage | `backend/tests/test_workspace_members.py`, `frontend/src/app/WorkspaceMembersFlow.test.tsx` |

## Channels (SCRUM-55, SCRUM-57, SCRUM-58, SCRUM-61)

All routes below use `/workspaces/{workspace_id}/channels`, the existing session
cookie and `Cache-Control: no-store`. Writes require a matching browser Origin.
Every workspace member can create public channels. Private creation requires a
current admin/owner role; a member receives 403 without creating any rows.
Only a current admin/owner can manage a channel they can see. `created_by` is
audit data and grants no permission, including after the creator is demoted.
Public channels are visible to all workspace members; private channels require
current channel membership, including for admins and owners.

| Method and suffix | Contract |
| --- | --- |
| `POST` (no suffix) | Accepts `name` and optional `visibility` (`public` by default, or `private`). Returns 201 and creates the channel plus creator membership atomically. |
| `GET` (no suffix) | Lists visible, active channels, newest first; UUID breaks timestamp ties. |
| `GET /discover` | Lists non-archived `public` channels, optionally filtered by case-insensitive query `q` (max 100; LIKE wildcards match literally). Adds `is_member` for the caller. Any workspace member may read. |
| `GET /{channel_id}` | Returns a visible active channel. Missing, cross-workspace, private-inaccessible and archived channels all return 404. |
| `PATCH /{channel_id}` | Accepts only `name`. Requires management permission; returns the updated channel. |
| `PATCH /{channel_id}/topic` | Accepts required `topic` (string or null). Requires management permission; returns the updated channel. |
| `POST /{channel_id}/archive` | Requires management permission; sets `archived_at` and returns the channel. Repeating an authorized archive succeeds with the original timestamp. |
| `GET /{channel_id}/members` | Any member who can see the channel reads `{channel, current_user_id, members:[{user_id, display_name, joined_at, role, avatar_url}]}`. Private channels stay hidden from non-members. |
| `POST /{channel_id}/members` | Body `{"user_id": "<workspace-member-uuid>"}`. Requires management permission on a visible, non-archived channel; returns 201 `{user_id, display_name, joined_at, role, avatar_url}`. A non-workspace user returns 404, a duplicate 409, an archived channel 409. |
| `POST /{channel_id}/join` | The caller self-joins a visible `public` channel and receives `{user_id, display_name, joined_at, role, avatar_url}`. A private or archived channel returns 404; an existing membership returns 409. |
| `DELETE /{channel_id}/members/me` | The caller leaves a visible channel (204). The last member of a private channel cannot leave and receives 409, because the channel would become inaccessible with no way to rejoin; a manager can archive it instead. |
| `DELETE /{channel_id}/members/{user_id}` | Requires management permission on a visible, non-archived channel; removes a member (204). A non-member target returns 404, an archived channel 409. |

Responses for channel metadata preserve `id`, `workspace_id`, `name`,
`visibility`, `created_by`, `created_at`, `archived_at` and add the
caller-specific booleans `can_manage` and `is_member` and nullable `topic`.
`is_member` is true when the caller belongs to the channel. Public channels are
listed to every workspace member, but reading and sending messages require
membership, so the web app shows a Join channel prompt (`POST /{channel_id}/join`)
in place of the conversation until `is_member` is true.
Member routes return `{user_id, display_name, joined_at, role, avatar_url}`.
`role` is the current workspace role, not a channel role. `avatar_url` is nullable.
The shared `channels.service.can_manage(role)` helper evaluates the current
workspace role for private creation, management checks and response capabilities.
`require_channel(..., manage=True)` checks workspace membership and channel
visibility before applying this helper. Use it inside `transaction(session)` so
the workspace → membership → channel locks cover the subsequent mutation.
The default `include_archived=False` rejects archived channels; the rename,
topic, archive and membership paths opt in (`include_archived=True`) to report the
archived-channel conflict (409) instead of 404. Adding or removing members, like
rename and archive, requires management permission on a channel the caller can
see; self-join requires a public channel, and leave requires current membership. These rules follow ADR-0003 and the
[tech lead's channel clarification](https://github.com/OnDucPhat/ai-team-collab/pull/35#issuecomment-6250915184).

Names are trimmed, 1–100 Unicode code points and reject control characters.
Create/rename reject unknown fields. Duplicate comparison is `strip().casefold()`
within the workspace, including private and archived channels. A collision returns
409 with the generic `Channel name is unavailable.` without identifying a channel.
Renaming to the current name is valid. An authorized rename of an archived channel
returns 409 (`Channel is archived.`); a visible channel without management
permission returns 403 first. Invalid payloads return 422, missing/revoked sessions
401, and inaccessible workspaces 404.

Transactions lock workspace → membership → channel, matching workspace mutations.
The workspace lock covers duplicate checking and writing, so concurrent create and
rename requests cannot introduce collisions. Permission is rechecked after waiting
for locks. Archive keeps the channel row and memberships; active list/detail hide
it immediately. Names remain reserved after archive.

This builds on PR #31 with member public creation, default visibility, uniqueness,
detail, rename, archive and management capabilities (SCRUM-55), plus channel-member
management (SCRUM-57) and public-channel discovery and self-join (SCRUM-61). Existing duplicate names are retained
unchanged, while new collisions are rejected. The composite membership foreign keys
and RLS remain. [Channel categories](../docs/guides/channel-categories.md) add shared
category/sort metadata through a separate authorized organization endpoint.

[Announcement channels](../docs/guides/announcement-channels.md) add `type`
(`text` by default, or `announcement`) and a membership/role-derived `can_post`
to full channel responses. Release B enables announcement creation (201 for an
eligible Owner/Admin, 403 for a Member); the creator joins the new channel in
the same transaction. Omitting `type` still creates a text channel.
Root and reply sends in existing announcement channels require current
Owner/Admin authority through the shared `can_manage` policy after the normal
membership checks. FE and BE must be rolled back together to an
enforcement-capable release.

Changing visibility and restore belong to
separate stories.

SCRUM-58 adds optional topic metadata, separate from the channel name and any
future description. Topics are plain text, trimmed and limited to 250 Unicode
code points. Null or whitespace-only text clears the topic; line separators,
control characters, missing fields, non-string values and extra fields return
422. Updating the same topic is valid. Role and visibility checks, archive
conflicts, transaction locks and notifications match rename. Revision `0010`
adds only nullable `channels.topic VARCHAR(250)`: existing rows and legacy inserts
without topic keep null. Old application reads, renames and archive writes remain
valid after upgrade; application rollback does not downgrade this column.

The header displays topic and groups topic editing, rename, archive and Members
in one keyboard-accessible menu. The Members dialog consumes
`GET /{channel_id}/members` (channel summary, `current_user_id`, and members with
`user_id`, `display_name`, `joined_at`, `role`, `avatar_url`). Owners/admins can add
and remove; a current member can leave after confirmation, except the last member
of a private channel, who is refused (409) so the channel cannot be orphaned.
Membership changes notify the affected authenticated sessions after commit,
including a removed private member who no longer passes visibility checks. Removal
and leave immediately revoke every affected session’s channel room. Other current
viewers receive the same list invalidation to refresh the open member panel.
See [channel membership](../docs/guides/channel-members.md).

After each successful channel metadata write (create, rename, topic, archive) commits, the
API sends `channel.list_changed` with only `{workspace_id}` to valid sessions that
can currently see that channel. The visibility check includes just-archived
channels. A notification failure does not turn a committed write into an HTTP
failure; REST refresh/reconnect reconciles state. See the
[WebSocket contract](../docs/guides/websocket.md).

Database tests cover role-only authority, private creation, demoted creators,
private isolation, cross-workspace IDs, rollback, legacy names, archive
retention/idempotence, concurrent create/rename/archive, permission/workspace
changes while a mutation waits, and the member-management, discovery and self-join
contracts above. Run against disposable PostgreSQL 17 using `TEST_DATABASE_URL`,
never a shared or production database.

## User profile (SCRUM-44)

`GET /users/me` returns the authenticated user's id, email, display_name,
avatar_url, created_at and updated_at. `PATCH /users/me` accepts only
`{"display_name": "Ada"}`; names are trimmed, 1–100 Unicode code points and cannot
contain control characters, bidi overrides/isolates or zero-width spaces. Email
and identity cannot be changed here. Both use
the existing `session` cookie, return 401 without a verified user, and disable
response caching. No new token or login endpoint is introduced.

Profile writes require the browser Origin to match the request's public scheme,
host and port. This prevents another origin from submitting changes using the
session cookie. The frontend dev proxy and production reverse proxy must preserve
the public Host and scheme; no profile-specific origin configuration is needed.
For TLS termination, forward `Host` and `X-Forwarded-Proto`, and run uvicorn with
`--proxy-headers --forwarded-allow-ips=<proxy IP>` (or a list of trusted proxy IPs).
Trust only your reverse proxy, not arbitrary clients; do not set the allowlist to
`*` on a publicly reachable backend. The shared guard in `app/core/csrf.py` uses
uvicorn's verified scheme and does not trust forwarded headers itself.

The response schema follows the `users` ERD, excluding `password_hash`. Control
characters such as NUL, tabs and line breaks are rejected: PostgreSQL cannot store
NUL, and display names are single-line text. `Cache-Control: no-store` prevents
private profile responses from being cached and reused after logout or an account
switch, matching the existing auth session response policy.

### Profile avatar storage

Run `alembic upgrade head` to create `user_avatars` (revision 0004). Set the three
server-only variables `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and
`CLOUDINARY_API_SECRET`. They are optional for startup and name edits.

For local avatar integration, copy `.env.example` to gitignored `backend/.env`,
set development credentials there, and use the Local setup command with
`--env-file .env`. The API does not load that file automatically. Local Docker
Compose leaves avatar storage unconfigured and does not forward Cloudinary
credentials from the host. Do not put real Cloudinary credentials in Compose.

For deployment, the Cloudinary account holder supplies these variables directly
to the server process environment before the existing migration/startup command.
The production command does not use `--env-file`. There is currently no shared
vault or production credentials in CI; staging's host-specific setup is a separate
work item. Follow the same server-only policy as `DATABASE_URL` and
`SESSION_SECRET`; do not put credentials in Git, a `VITE_*` variable, PRs or chat.

The adapter signs upload and destroy requests with SHA-256. Cloudinary documents
that validation accepts SHA-1 and SHA-256 by default; this adapter uses SHA-256
regardless of the SDK's default. See
[authentication signatures](https://cloudinary.com/documentation/authentication_signatures).
Before deployment, verify upload, replacement and removal with the target
non-production Cloudinary account. Transport-fake tests do not verify live
credentials or account access.

`POST /users/me/avatar` takes exactly one multipart `file`. The server checks
actual bytes: static JPEG/PNG/WebP, up to 2 MiB, maximum 4096×4096. Filename and
browser MIME type are not trusted. Images are oriented, center-cropped to 512×512,
stripped of metadata and uploaded as WebP. Request streams are bounded to 2 MiB
plus 64 KiB multipart overhead before parsing. Configure the public reverse proxy
with an equivalent request-body limit. Upload returns the saved profile.
`DELETE /users/me/avatar` returns the profile with a null avatar; deleting an
already-empty avatar is safe. Removal also works without Cloudinary configuration;
owned assets that cannot be cleaned up are logged for later reconciliation.

Both writes require a verified session and matching public Origin. Errors:
413 file size,
422 invalid image/multipart, 429 too many uploads, 502 provider failure,
503 missing Cloudinary settings for uploads. Uploads are limited to 10 attempts
per user per 15 minutes before reading the body, including invalid files. This
reuses the single-process auth limiter; use shared state before adding workers.
A rejected upload or rolled-back write preserves the previous database state.
A lost commit acknowledgement can mean the new profile was saved; cleanup checks
ownership on a fresh locked transaction and defers deletion if it cannot verify.
Each upload uses a new public ID; the API deletes only ownership records it created, never a URL or
ID supplied by the browser. Cleanup is best effort: see
[ADR 0004](../docs/adr/0004-profile-avatar-storage.md) for orphan cleanup and public
asset limitations. A real provider upload requires development credentials and
is a separate integration check from local tests.

## Workspace directory, default and switcher (SCRUM-52/53/54)

Workspace preferences revision `0007` follows invitations revision `0006`.
`alembic upgrade head` also applies the subsequent channel revision `0008`.
Revision `0007` creates `workspace_preferences` with RLS enabled and no Data API
policies. A composite foreign key binds each preference to the account's workspace
membership; deleting a workspace, leaving or removing that member deletes the
preference in the same transaction. Rejoining does not revive the old selection.

- `GET /workspaces/default` returns `{"workspace_id": "uuid"}` or
  `{"workspace_id": null}` when no default is set.
- `PUT /workspaces/default` accepts exactly that shape and returns the confirmed
  selection. A null ID clears the preference. Requires a verified session and
  matching public Origin. Only the current account's membership grants access.
- Missing/revoked identity returns 401, foreign/missing Origin 403, inaccessible
  workspace 404, malformed or extra fields 422. Responses are `no-store`.
- Concurrent writes use the existing workspace/member lock order, then an account
  lock, so two selections cannot create competing preferences.

The directory at `/app/workspaces` displays name, current role, created and updated
metadata with name search and sorting. Existing creation/rename/delete/member
controls remain available. Default writes update the badge only after confirmation;
if confirmation fails, reload the preference before another write.

After successful login, the app opens the saved workspace or the directory. Session
restoration on the login welcome screen, registration and invitation deep links
retain their existing behavior. Until a workspace home/chat route is implemented,
selection opens `/app/workspaces/:workspaceId/members`.

The directory and members navigation expose a switcher with live membership-filtered
results, current/default indicators and name search. Choosing a workspace changes
the current context; it does not change the account default. Escape closes it and
returns focus. No workspace list is kept in persistent client storage.

## Private file attachments (SCRUM-86)

Messages and replies accept optional attachment_ids; a file-only message is valid.
Uploads and delivery use authenticated Cloudinary storage through the backend,
using existing server credentials. Files inherit current channel access, not a
public URL. Apply c86e0066c001 (after b80e0045c001) and schedule expired-file cleanup before rollout.
See [the contract, limits, cleanup and rollback guide](../docs/guides/file-attachments.md)
and [ADR 0007](../docs/adr/0007-private-attachments.md).

## Load testing (SCRUM-118)

`scripts/load_test.py` measures REST latency and WebSocket fan-out against a
disposable, production-like stack. It seeds memberships directly in the
database and refuses a Supabase host. See
[the load-testing guide](../docs/guides/load-testing.md) for the commands and the
2026-11-25 results.
