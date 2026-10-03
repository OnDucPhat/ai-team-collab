# SCRUM-44 implementation plan

Goal: Persist authenticated profile and avatar changes using the approved draft
PR #16 layout and PR #17 session contract.

Architecture: FastAPI feature modules, shared verified identity, PostgreSQL row
locks and Cloudinary adapter; React Router and same-origin feature API client.
Tech stack: Existing FastAPI/SQLAlchemy/React/TypeScript plus Pillow,
python-multipart and HTTPX for validated server-side image uploads.
Spec: ../specs/2026-10-01-user-profile-avatar-design.md

## Constraints and execution ruling

User authorized implementation and stacked PRs on 2026-10-03. All new tests,
test-only configuration, execution ledger and review scratch live outside Git in
/private/tmp/scrum44-tdd. No new test source is committed, no existing test is
edited, and no ignore rules are added. This user instruction overrides skill and
AGENTS.md test-placement defaults. Stage explicit production/documentation files.

## Tasks

1. Profile API: add features/profile schemas/service/router, register in main.
   Reuse get_current_user; GET and PATCH /users/me expose public fields only.
   Guard writes with Origin; trim and validate names; lock own user and commit.
   Local tests first: logged-in persisted read/update, ownership, missing/expired
   session, invalid/unknown payloads, forbidden Origin, cache control.
   Run existing backend baseline and local tests; commit API layer.
2. Avatar API: add owned UserAvatar model, 0003 migration/RLS, Pillow processing,
   signed Cloudinary HTTP adapter, upload/delete service and routes, config/docs.
   Local tests first: valid normalized output, wrong content/format/animation,
   byte/dimension limits, persisted replacement/deletion, missing configuration,
   upload failure, rollback compensation, cleanup failure and serialized updates.
   Run backend checks, migration round trip and full existing/local suites; commit.
3. Profile UI: bring approved draft layout/tokens into feature components, add
   real API client and page state, route and account navigation, /users proxy.
   Save sequential changes with explicit partial-success feedback; cancellation,
   file validation/preview lifecycle, retry/session errors, broken-image initials.
   Local tests first: real fetch-boundary behavior and accessible visible page
   states. Run existing frontend suites, lint/format/build/health. Browser verify
   1440/1024/768/390 light and dark. Commit UI layer.
4. Fresh final review: request one independent reviewer after implementation,
   resolve concrete findings with local regression tests. Verify no new tests or
   generated files in stack diffs. Push explicit branches and open three draft
   PRs with dependency links, local verification and any unverified external
   Cloudinary integration; attach PRs. Do not merge.

Review focus: cookie identity/ownership, image resource limits, Cloudinary signing
and ownership cleanup, atomic database state, partial UI saves, retry/session
handling, accessible controls and responsive layout. No new authentication flow.
