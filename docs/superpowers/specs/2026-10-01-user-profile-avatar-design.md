# SCRUM-44: User profile and avatar

Date: 2026-10-01
Status: Design selected in conversation; written specification awaiting review.

## Intent and decisions

An authenticated collaborator can view their account, change the name teammates
see, and upload or remove an avatar. Implement both FastAPI and React, with three
stacked pull requests for review. The user selected Cloudinary and requires all
new TDD tests to remain local: never stage, commit, push, or add them to gitignore.

Sources:

- [SCRUM-44](https://6agents.atlassian.net/browse/SCRUM-44) identifies the PBI; its
  description and acceptance criteria are currently empty.
- `qlda.pdf`, Story 1.3, specifies `GET /users/me`, `PATCH /users/me`, avatar
  upload using the storage spike's provider, and profile view/edit UI.
- ADR-0001 requires FastAPI-owned persistence and cookie-based JWT authentication.
  The frontend never accesses Supabase directly. Supabase Storage is excluded.
- [SCRUM-26](https://6agents.atlassian.net/browse/SCRUM-26) recommends Cloudinary
  for a POC. Cloudinary is now selected for this feature by the repository user;
  record this scoped decision in a new ADR rather than change ADR-0001.

## User behavior

- `/profile` loads the signed-in user's name, email, and current avatar.
- Email is read-only. Name is trimmed and must contain 1–100 Unicode code points,
  matching registration. Save persists it; cancel restores the last saved value.
- Select one static JPEG, PNG, or WebP file of at most 2 MiB (2,097,152 bytes).
  Show a preview before upload and let the user cancel the selection.
- Upload and remove are explicit actions, independent of saving the name.
  Show pending state, success feedback, and actionable errors; prevent duplicate
  submissions while an operation is running.
- A missing or broken avatar displays initials derived from the display name.
- A load failure provides retry. A missing/expired session presents a session
  message and a return-to-home link. SCRUM-39 owns the sign-in screen and issuance
  of the session cookie.
- Keyboard controls, field labels, announced errors, focus visibility, and light
  and dark themes follow the existing frontend rules. Verify 1440, 1024, 768, and
  390px widths in both themes.

## HTTP contract

All profile responses contain exactly `id`, `email`, `display_name`, `avatar_url`,
`created_at`, and `updated_at`. UUIDs and timestamps use the existing FastAPI JSON
representations. Never expose password hashes or storage credentials.

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /users/me` | Session cookie | `200`, profile |
| `PATCH /users/me` | JSON containing only `display_name` | `200`, saved profile |
| `POST /users/me/avatar` | Multipart field `file` | `200`, saved profile |
| `DELETE /users/me/avatar` | No body | `200`, profile with null avatar |

Reject unknown update fields, missing names, null names, blank names, and names
over 100 code points with `422`. Reject files over 2 MiB with `413` and unsupported,
corrupt, animated, or oversized decoded images with `422`. Storage failure returns
`502` without replacing the saved avatar. Missing storage configuration returns
`503`. Removal is idempotent. Error bodies use `{"detail": "..."}` except the
existing FastAPI validation-error shape.

## Authentication boundary

`develop` has registration and database access, but no login/session verifier.
Add a small shared session-verification dependency consumed by profile routes;
keep registration in its current module. It consumes an httpOnly JWT cookie and
does not issue tokens or implement login.

- Cookie name defaults to `access_token`, configurable with `AUTH_COOKIE_NAME`.
- `JWT_SECRET_KEY` is required and has no built-in secret; require at least 32
  bytes. Fix the accepted algorithm to HS256. Require `exp` and a string `sub`
  containing a UUID. Reject expired, malformed, unsigned, or incorrectly signed
  tokens. Resolve the subject against `users`; deleted accounts receive `401`.
- Authenticate before accessing profile data or storage. An unauthenticated
  request must receive `401` without requiring database credentials.
- Cookie-authenticated writes require a matching `Origin`. Accept the request's
  own origin and explicitly configured exact `PROFILE_ALLOWED_ORIGINS`; reject
  absent or disallowed origins with `403`. Document the development origin and
  reverse-proxy settings. Do not enable broad CORS.
- Missing/invalid server authentication configuration returns `503` when a
  supplied cookie requires verification. Public `/health` stays independent.
- Document these names and claims as the integration contract for SCRUM-39.

## Avatar processing and storage

Upload through FastAPI, keeping Cloudinary credentials on the server. This is a
deliberate choice for small avatars: it validates actual file contents before
they reach the provider. Signed direct uploads remain a separate attachment flow
described in the component diagram.

Read at most 2 MiB plus one byte before processing. Detect the decoded format,
rather than trusting MIME type or filename. Bound each dimension to 4096 pixels
and total pixels to 16,777,216. Reject animation. Apply EXIF orientation, center
crop to a 512×512 avatar, remove metadata, and encode as WebP before upload.

Use a Cloudinary adapter with explicit upload/destroy operations and bounded
network timeouts. Generate a unique public ID in a feature-owned namespace;
never derive it from a filename or accept a public ID supplied by the client.
Persist only the provider's HTTPS delivery URL after a successful upload.

Add a `user_avatars` table with `user_id` as a primary/foreign key to `users.id`
and `public_id` for provider cleanup. Keep `users.avatar_url` as the established
profile field. Enable RLS on the new table, with access through FastAPI's server
database connection, consistent with the first migration.

Serialize changes to a user's avatar with a database row lock. Upload the new
asset, commit its URL and ownership metadata, then clean up the old asset. On a
database failure, roll back and attempt to remove the new asset. On removal,
clear the profile URL and ownership record, commit, then clean up the asset.
Provider cleanup is best effort: log failures without turning a committed profile
change into an apparent failure. Such failures can leave an unreferenced public
asset in Cloudinary; document this limitation and the provider cleanup procedure.

Secrets are `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and
`CLOUDINARY_API_SECRET`. Document placeholders in `.env.example`; never commit
real values or `.env` files. Missing Cloudinary credentials do not prevent the
application or name-only profile endpoints from starting.

## Frontend integration

Use the existing `app/`, `components/`, and `features/profile/` boundaries,
Tailwind theme tokens, named component exports, and Testing Library conventions.
Use React Router, already selected by ADR-0001 and introduced by open PR #13.
Keep profile API calls same-origin with credentials; configure a `/users` Vite
development proxy without forwarding the frontend health endpoint. Production
hosting must route `/users/*` to FastAPI and use an SPA fallback for `/profile`.

PR #13 owns `/register`; retain that route if it merges during this work. Integrate
both pages through the app shell without importing one feature into another.

## Local TDD and verification

Store all new test files and test-only configuration under
`/private/tmp/scrum44-tdd/`, outside the Git repository. Do not embed executable
test sources in committed documentation. Never stage or commit tests, including
changes to existing tests. Do not change `.gitignore` to hide them.

For each behavior: write a local test, observe its expected failure, implement
the smallest production change, rerun it, then refactor while green. Cover
authentication, ownership, name validation, real database persistence, upload
limits/content validation, removal, and storage/transaction failures. Frontend
tests exercise visible behavior, validation, pending states, cancellation,
retry, and session errors. External Cloudinary calls may be replaced at the
adapter boundary; use the real service and database logic beneath the routes.

Run the repository's existing frontend and backend suites and required lint,
format, build, migration, and health checks. Use a dedicated local PostgreSQL
database; never run migration round trips against shared Supabase. Browser-check
the specified viewport/theme combinations. Report a real Cloudinary upload as
unverified if no development credentials are available.

## Review stack

1. `feat/scrum44-profile-api` → `develop`: spec, JWT consumer, profile read/update,
   configuration and API documentation.
2. `feat/scrum44-avatar-api` → profile API branch: scoped storage ADR, adapter,
   image validation, ownership migration, upload/remove endpoints, documentation.
3. `feat/scrum44-profile-ui` → avatar API branch: profile route, editor, avatar
   preview/actions, API client, proxy and deployment documentation.

Each PR describes its behavior and local verification, identifies its preceding
PR, and contains only that layer's production and documentation changes. Open
draft PRs for review; do not merge them.
