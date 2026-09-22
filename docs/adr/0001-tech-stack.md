# ADR-0001: Technology stack

| | |
|---|---|
| Status | Accepted |
| Date | 2026-09-22 |
| Deciders | Tech Lead (Ôn Đức Phát), on the team decision |
| Ticket | [SCRUM-21](https://6agents.atlassian.net/browse/SCRUM-21) |
| Related | Sprint 1 Goal v1.0, Pillar 2; `Goals.pdf`; `qlda.pdf` |

## Context

Sprint 1 of the AI-Powered Team Collaboration Platform is a foundation sprint. Feature work for workspaces, channels, messaging, tasks, and AI starts in later sprints, but those modules cannot be designed until the stack is fixed.

The work breakdown already constrains the shape of the system:

- The product is six modules (M1 Authentication through M6 AI). M1–M4 are must-have. M4 (real-time messaging, about 70 hours) depends on the WebSocket, hosting, and authentication choices made in Sprint 1.
- The API is REST, with separate frontend and backend work. Examples: `POST /auth/register`, `POST /auth/login` issuing a JWT, `POST /workspaces/:id/invitations`.
- Passwords are stored as `password_hash` and hashed with bcrypt. The login UI keeps the token in an httpOnly cookie or equivalent secure storage.
- Data is relational. Sprint 1 must produce an ERD for M1–M3 and a migration that runs from one documented command.
- The chat UI is specified against the React ecosystem (`emoji-picker-react` / `emoji-mart`).
- Sprint 1 still has to prove the stack with two flows on staging: a public landing page, and registration that persists a row.

The team decided the three platform choices below on 2026-09-22. This record is the artifact Pillar 2 asks for: stack decisions documented and justified in the repository.

## Decision

The platform is a React single-page application, a FastAPI service, and Supabase as the hosted PostgreSQL database.

| Layer | Choice | Role in this project |
|---|---|---|
| Frontend | React + TypeScript, built with Vite | Landing page and registration in Sprint 1. Later: workspace, channel, chat, and Kanban UI. |
| Backend | FastAPI on Python 3.12 | Owns every REST endpoint in the WBS, validation, password hashing, and JWT issuance. |
| Database | Supabase (PostgreSQL) | System of record for staging and shared development. Schema lives in the repo and is applied with Alembic. |

### Frontend

Use React with TypeScript, bundled by Vite, as a client-rendered SPA. Routing is React Router. The Sprint 1 screens are a public landing page and a registration form; both are static-enough that a server-rendered framework is not required.

The browser talks only to the FastAPI origin. It does not open a database connection and it does not call the Supabase client APIs for reads or writes.

### Backend

Use FastAPI. Request and response bodies are Pydantic models, which gives the input validation the registration and login stories require and publishes an OpenAPI document for QC.

Authentication stays in the API, matching Stories 1.1 and 1.2:

- `POST /auth/register` validates input, rejects a duplicate email, and stores a bcrypt `password_hash`.
- `POST /auth/login` checks that hash and issues a JWT access token.
- The browser stores the token in an httpOnly cookie. Protected routes read that cookie in FastAPI middleware.

### Database

Use a Supabase project as the hosted PostgreSQL instance. The FastAPI process connects with a server-side `DATABASE_URL` (the Postgres connection string from the Supabase project). That string, the service-role key, and the database password stay in environment variables on the server. They are never shipped in the frontend bundle.

Schema changes are Alembic revisions in this repository. A developer applies them with one command:

```bash
alembic upgrade head
```

Supabase is used as managed PostgreSQL. The following Supabase products are out of scope for this decision:

- **Supabase Auth is not used.** A second identity system would fork `password_hash` and JWT away from the WBS.
- **Supabase Realtime is not the chat transport.** M4 is a WebSocket channel owned by the API process. Which library implements that channel is [SCRUM-25](https://6agents.atlassian.net/browse/SCRUM-25).
- **Supabase Storage is not the attachment store.** File storage is [SCRUM-26](https://6agents.atlassian.net/browse/SCRUM-26).

## Alternatives considered

| Option | Why it was not chosen |
|---|---|
| React + NestJS + self-managed PostgreSQL | One language across the stack, and NestJS maps cleanly onto modules. The team chose Python and FastAPI instead, and did not want to operate a database server during Sprint 1. |
| ASP.NET Core + SignalR + SQL Server | Matches one side of the WebSocket spike, but it commits the whole backend to .NET. The team did not choose that. |
| Next.js with the Supabase client and no separate API | Removes the backend skeleton Sprint 1 has to compile and deploy, and it bypasses the bcrypt and JWT design already written into Stories 1.1 and 1.2. |
| Firebase / Firestore | The M1–M3 model is relational (users, workspaces, memberships, channels). Sprint 1 also requires a relational database and an ERD. |
| PostgreSQL in Docker only, no hosted database | Useful as a local engine, but staging still needs a reachable database for the registration demo. Supabase provides that without a separate hosting spike. |

## Consequences

**What this unlocks**

- [SCRUM-28](https://6agents.atlassian.net/browse/SCRUM-28) and [SCRUM-29](https://6agents.atlassian.net/browse/SCRUM-29) can scaffold a Vite React app and a FastAPI app, each with a health-check that returns HTTP 200.
- [SCRUM-30](https://6agents.atlassian.net/browse/SCRUM-30) can provision the Supabase project and land the first Alembic migration.
- [SCRUM-23](https://6agents.atlassian.net/browse/SCRUM-23) can draw the M1–M3 ERD against PostgreSQL types.
- Frontend and backend work split along the WBS (React tasks vs FastAPI tasks) without a shared runtime.

**What the team must respect**

- Two languages: TypeScript in `frontend/`, Python in `backend/`. Shared contracts are the HTTP API and the SQL schema, not a shared package.
- The frontend never uses the Supabase anon key to read or write tables. All persistence goes through FastAPI, so authorization stays in one place.
- SignalR is not a candidate anymore. [SCRUM-25](https://6agents.atlassian.net/browse/SCRUM-25) chooses between Socket.IO (`python-socketio` beside FastAPI) and a native FastAPI WebSocket. That choice does not reopen the backend language.
- Free-tier Supabase quotas are a known Sprint 1 risk (Goals.pdf risk register: free-tier hosting). The Tech Lead keeps a fallback Postgres connection string so the same Alembic history can run against another PostgreSQL 15+ instance if the project is paused or over quota.
- Docker Compose for local development runs the frontend and the API. They connect to the Supabase `DATABASE_URL`. Offline work uses the Supabase local stack or any PostgreSQL 15+ instance and the same `alembic upgrade head` command. The migration history does not diverge per environment.
- AI features (M6) are a later sprint. This ADR does not select an LLM provider.

## Confirmation

This record is the Sprint 1 stack decision. It becomes the endorsed baseline when the team accepts it in the Sprint Review architecture walkthrough. Changes after that need a new ADR; this one is not edited in place.
