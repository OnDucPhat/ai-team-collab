# AI-Powered Team Collaboration Platform

Sprint 1 foundation repository for the team collaboration platform.

## Stack

- Frontend: React, TypeScript, Vite, Tailwind CSS v4
- Backend: FastAPI (Python 3.12)
- Database: Supabase (PostgreSQL)

The stack decision is recorded in [docs/adr/0001-tech-stack.md](docs/adr/0001-tech-stack.md).

## WebSocket infrastructure

The API exposes same-origin `/ws` using the existing httpOnly session cookie.
Vite proxies WebSocket upgrades with the public Host/Origin preserved; the VPS
Caddy configuration already forwards `/ws`. Local and production startup now
enable Uvicorn's `websockets` transport with a 4 KiB inbound limit, queue size 16,
and 20-second protocol ping interval/timeout. Rebuild containers after updating
dependencies. Continue using one API worker for the in-memory room manager.

The reusable browser client reconnects with bounded backoff and restores its
selected room. Channels refresh their sidebar on authorized `channel.list_changed`
events and reconnect. Message-room authorization still defaults to deny until the
messaging integration supplies its membership adapter.
See [the protocol and integration guide](docs/guides/websocket.md).
The existing production smoke command now also checks WebSocket upgrade, origin
rejection, reconnect and logout revocation through Caddy. Its temporary services
use a private Docker bridge so the same check runs on Linux and Docker Desktop.

## Channel management (SCRUM-55)

Opening a workspace from the directory, switcher or default-workspace login lands
on `/app/workspaces/:workspaceId/channels`; selecting a channel appends its ID.
The sidebar lists joined active channels. **Browse public channels** shows
public channels the viewer can join; private channels stay hidden from non-members. Every workspace member can create a public channel; only admins and owners
can create private channels. Only a current admin or owner can rename/archive a
channel they can see. Creation gives no special management rights, and workspace
role never bypasses private membership. **View members** keeps its own `/members`
route, with a link back to Channels.

Channel names are unique without regard to case in a workspace, including archived
channels. Archiving asks for confirmation, hides the channel and preserves its
history and membership. Restore remains separate work.

Open **Members** in the channel header to see names, avatars and workspace roles.
Owners/admins can search workspace members to add and confirm removals. Members
can leave after confirmation; the last private-channel member sees a warning that
no one will retain access. Membership changes refresh affected users’ sidebars
without reload and revoke removed users’ message rooms immediately. See the
[channel membership guide](docs/guides/channel-members.md). The page supports loading/retry, session and
permission changes, and clearly distinguishes a saved change from a failed refresh
or an unconfirmed write.

This extends PR #31's create/list API with member creation, default public
visibility, duplicate-name checks, detail, rename, archive and `can_manage`.
There is no new migration: revision `0008` already contains the required columns.
Existing duplicate names are preserved. See the
[backend contract](backend/README.md#channels-scrum-55) and
[WebSocket guide](docs/guides/websocket.md#channel-list-updates-scrum-55).

SCRUM-77 adds `text`/`announcement` channel types, a server-derived `can_post`
capability and announcement labels/read-only composers. Release B enables
Owner/Admin announcement creation through the existing dialog and API; root
messages and replies enforce current Owner/Admin posting authority. See
[announcement channels](docs/guides/announcement-channels.md) for the HTTP
contract, reaction dependency and two-release rollback requirements.

Read [AGENTS.md](AGENTS.md) before you change the frontend. It lists the frontend
rules for structure, styling, tests, and Git workflow, for people and for AI coding
agents.

## AI task suggestions (SCRUM-85)

Channel members can choose **Suggest task** on a message or reply, edit the AI
draft, and explicitly create a task on the channel board. AI failures leave manual
entry available. Only the selected message is sent to the backend-configured
DeepSeek provider. AI is disabled by default; this change adds no migration.
See [the contract and configuration guide](docs/guides/ai-task-suggestions.md).

## Emoji reactions (SCRUM-79)

Root messages, replies and search results share live emoji counts and the viewer's
selected reactions. Open **Add reaction** for the full searchable picker, select
an emoji again to remove it, or use **View reactions** to inspect who reacted.
Announcement readers retain reaction access when posting is disabled. Writes use
idempotent desired states and safe retry after an uncertain response. Migration
`a79e0044c001` adds the backend-only reactions table; application rollback retains
it. The production smoke now checks reactions through Caddy as well as WebSocket
reconnect and revocation. See [the API, recovery and rollback guide](docs/guides/emoji-reactions.md).

## Member mentions and notifications

Type `@` in a channel message or reply and select a member to notify them.
Workspace **Notifications** shows unread mentions, explicit mark-as-read controls,
and links to the exact message or reply. Migration `b80e0045c001` adds optional
message annotations and the backend-only inbox; rollback retains both. See the
[API, live-delivery and migration guide](docs/guides/member-mentions.md).

## Direct messages (SCRUM-87)

Members can open **Direct messages** from the channels page to talk privately with
one person or a group of up to nine. Starting a conversation with the same people
reopens it. Conversations reuse channel storage and the message thread, so
replies, reactions, search and typing work there too, but the channel API never
lists or manages them. New messages arrive live, and conversations with unseen
messages are marked **New** in the list and on the channels page. Migration `e87d0001c001` only widens the channel type
check and adds a unique index. See
[the design, API and rollback guide](docs/guides/direct-messages.md).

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
`/auth` and `/workspaces` are proxied to `http://127.0.0.1:8000`. Set
`VITE_DEV_API_PROXY` to send them somewhere else. `GET /health` on this port
stays the frontend health check.

The development and preview servers
answer `GET` and `HEAD http://localhost:5173/health` with the build identity:

```json
{"service":"frontend","status":"ok","version":"0.1.0","builtAt":"2026-09-22T14:58:35.448Z"}
```

The build writes this payload to `dist/health.json`.

The landing page's **Sign in** and **Create workspace** links open one full-screen
authentication layout. `/login` selects the sign-in tab and `/register` selects
the create-account tab; switching tabs replaces only the card content. Registration
validates input in the browser and calls `POST /auth/register`. Login restores an
existing session on load, submits credentials without exposing the JWT to
JavaScript, and can sign out. **Forgot password?** opens the email recovery flow.
Google/Microsoft sign-in remains unavailable.

API requests use `${import.meta.env.VITE_API_BASE_URL ?? ''}/auth/...`.
Leave `VITE_API_BASE_URL` unset for same-origin requests. Pointing it at another
origin also needs CORS on the API, which the backend does not enable yet, so the
browser would block every request. Local authentication needs
the `/auth` Vite proxy supplied by PR #12 (SCRUM-31) and the backend on port 8000;
login and session requests use that same proxy.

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

Authentication middleware verifies the signed session cookie and the user before
workspace requests reach `app.core.identity.get_current_user`. No user-ID header
or browser-side identity bypass is provided.

### Edit and delete (SCRUM-47)

On `/app/workspaces`, owners and admins can choose **Edit workspace**, enter a
name, and save or cancel. Only owners see **Delete workspace**; a separate
confirmation explains that deletion is permanent and removes memberships, not
user accounts. The API enforces these permissions independently of the UI,
following ADR-0003. Failed requests leave the card/input available and explain
whether to correct the name, sign in, or refresh the list.

`PATCH /workspaces/{id}` and `DELETE /workspaces/{id}` use the existing session
cookie and same-origin protection. The `/workspaces` development proxy preserves
the public Host; deployment proxies must preserve the public Host and scheme too.
No database migration is required beyond the existing history. See the
[backend contract](backend/README.md#edit-and-delete-workspaces-scrum-47).

### Invite members (SCRUM-48)

Open **View members** from a workspace card. Owners/admins can send an email
invitation; the recipient signs in or registers with the matching email, then
accepts at `/accept-invitation`. Acceptance joins as a member and works with the
existing member-list, role-change, removal and leave controls. Links expire after
seven days and can be used once. Explicit resend replaces the previous link.

Apply migration `0006` and configure the existing SMTP settings. Local email is
captured in Mailpit; no external provider is needed for local testing. See the
[invitation contract and walkthrough](backend/README.md#workspace-invitations-scrum-48).

## Backend

Workspace members are available at `/app/workspaces/:workspaceId/members`, linked
from each workspace card. Members can view the team, and owners can change other
members' roles. Authorized users can remove members, and members can leave after
confirmation; the last owner must appoint another owner first. The page uses the
backend API and refreshes permissions after changes. See the backend README for
the API, provisional owner-removal rule and SCRUM-47/48 integration boundaries.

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
dev server proxies `/auth` to the API container and configures an HTTP-only local
session cookie. `http://localhost:5173/health` remains the frontend health check.
Register and sign in against the API with the examples in the backend README.

Postgres is not published on the host, so it does not collide with a local
database on port 5432 or with the backend test database on port 55432. Open a
shell with `docker compose exec db psql -U postgres`.

Stop the stack with `docker compose down`. `docker compose down -v` also deletes
the local database volume. After a dependency change, run `docker compose up --build`
again.

## Password reset

Open **Forgot password?** on `/login`, enter your email, then follow the emailed
link to `/reset-password` and enter/confirm a new password. The confirmation is
identical whether the email is registered or unknown. Links expire after 30
minutes, can be used once, and are replaced by a newer request. Resetting signs
out all previous sessions; sign in with the new password afterward.

Local Compose captures email in [Mailpit](http://localhost:8025). It does not send
mail to real inboxes. Start the stack with `docker compose up --build`, register
an account, request a reset, and open the captured message at that address.
Mailpit's UI and SMTP ports bind only to localhost. The image and default ports
follow the [Mailpit Docker documentation](https://mailpit.axllent.org/docs/install/docker/).

For a host-run backend, `backend/.env.example` already points at Mailpit on
`localhost:1025`; start it with `docker compose up -d mailpit`. Production sends
through Brevo SMTP; see [backend email configuration](backend/README.md#password-reset-and-email).
Follow the [real email setup guide](docs/guides/password-reset-email.md) to
configure Brevo and verify delivery to a real inbox.
Production must route `/auth/*` to the API before the SPA fallback, preserve the
public Host/scheme for same-origin validation, and serve `/forgot-password` and
`/reset-password` with `index.html`.
The `/auth` Vite proxy also preserves the browser's public Host for these checks.

## VPS staging (SCRUM-74)

Frontend and backend run at https://qldapm-aiteamcollab.duckdns.org, with Supabase
as the external PostgreSQL database. GitHub CI builds release artifacts and
deploys develop only after frontend/backend, Docker and production smoke checks
pass. PRs do not deploy. Manual CI dispatch can deploy the current develop commit
with deploy_develop=true. The server uses Caddy HTTPS, static frontend files and
a production API container; the local development Compose stack is not used.

See [the VPS runbook](docs/guides/vps-deployment.md) for bootstrap, server-only
secrets, restricted SSH, verification and application rollback. The workflow
replaces GitHub Pages deployment. [ADR-0006](docs/adr/0006-vps-hosting.md) records
the hosting decision.
Provisioning preserves verified SSH listener ports before enabling the firewall.
Auto-deployed migrations must remain compatible with the serving and previous
retained app; incompatible changes require a separate maintenance plan.

## AI provider foundation (SCRUM-68)

The backend text adapter uses DeepSeek, selected by the Tech Lead. It is disabled
by default and keeps the API key on the server. This foundation has no public AI
endpoint or conversation/task UI yet. The backend README documents configuration,
error handling and the mock/live smoke commands. The smoke command's default
mode is offline; live mode sends only a fixed synthetic prompt.
See [ADR-0005](docs/adr/0005-ai-provider-deepseek.md) for the integration boundary.

SCRUM-68 does not configure hosting; VPS staging is documented above.

## Branches

- `main` is protected. It holds release history.
- `develop` is protected. It is the integration branch.
- Cut feature branches from `develop` and merge them back through a pull request.

### Profile and avatar (SCRUM-44)

After signing in, open **My profile** from the account confirmation or workspace
navigation, or visit `/profile`. Your email is read-only. Edit your display name,
choose a JPG/PNG/WebP photo up to 2 MiB, then **Save changes**; **Cancel** restores
the saved profile. The
profile route uses the authenticated backend API and has no sample profile or
preview controls.

Name and photo save through separate requests. If the name saves but the photo
fails, the page explains that partial result and keeps the unsaved photo for
retry. Session expiry offers a sign-in link; loading failures offer retry.

Vite proxies `/users/*` to the backend, alongside `/auth` and `/workspaces`.
The `/users` proxy preserves the browser's public Host, so profile writes need
no separate origin allowlist. Production hosts must route `/users/*` to FastAPI
before the SPA fallback, serve `/profile` with `index.html`, preserve cookies and
the public Host/scheme. On the VPS, `/health` checks the backend and `/health.json`
checks the frontend artifact. Cloudinary settings
are server-only and documented in `backend/README.md`; uploads remain unavailable
until those credentials are provided.
