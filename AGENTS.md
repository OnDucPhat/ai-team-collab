# AGENTS.md

Frontend rules for AI coding agents and human contributors. They cover the code in
`frontend/`. Follow every rule. If a task conflicts with a rule, stop and ask the
repository owner.

## Project

- `frontend/`: React 18, TypeScript, Vite, Tailwind CSS v4. See `README.md`.
- Decisions: `docs/adr/`. Read `docs/adr/0001-tech-stack.md` before a change to the
  frontend stack, authentication, or data access.

## Architecture rules (from ADR 0001)

- The frontend never reads or writes Supabase tables, and never ships a Supabase key.
  All persistence goes through the backend HTTP API.
- The frontend shares no code with the backend. The only contract is the HTTP API.
- Preserve the public Host in the `/auth` and `/users` development proxies so
  the backend can validate same-origin writes.
- Never commit a `.env` file.
- Record a new frontend stack decision as a new ADR in `docs/adr/`.

## Git workflow

- `main` and `develop` are protected. Never push to them directly.
- Create a branch from `develop` with the pattern `<type>/<short-name>`, for example
  `feat/landing-page` or `fix/menu-focus`.
- Open a pull request into `develop`.
- Write commit messages and PR titles as Conventional Commits:
  `feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `ci:`, or `chore:`, then an
  imperative summary. You can add the Jira key, for example `(SCRUM-32)`.
- Keep Superpowers plans, specs, and execution notes outside Git.
- Never commit generated or local files: `node_modules/`, `dist/`, `*.tsbuildinfo`,
  editor folders.

## Checks before a pull request

Run the same checks as CI, and read the real exit code of each command. Do not pipe a
check into `tail`, because the pipe hides a failure.

Run them from `frontend/` with Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`:

```bash
npm ci
npm run format:check
npm run lint
npm test
npm run build
grep -q '"status":"ok"' dist/health.json
```

If you change a command, a script, or a CI step, update `README.md` and this file in
the same pull request.

## VPS deployment checks (SCRUM-74)

- Deployment is authorized for the VPS; frontend/backend share HTTPS and the
  database stays on Supabase. Follow docs/guides/vps-deployment.md.
- CI runs `python -m unittest discover -s deployment/tests`,
  `ruff check --isolated --select E,F,I,UP deployment`, and
  `ruff format --check deployment`. It builds deployment/Dockerfile.backend and
  runs `bash deployment/tests/smoke.sh IMAGE` with disposable PostgreSQL and a
  built frontend in bundle/frontend. Never run these database tests on Supabase.
- Auto-deploy only develop after all CI jobs pass. Manual deployment always
  builds the current develop commit. Do not deploy PR/fork application code.
- Keep credentials on the VPS or in encrypted GitHub secrets; pin SSH host keys.
  Update the root-owned receiver separately from application release bundles.
- Provisioning must confirm and allow every active SSH listening port before
  enabling UFW. Do not assume a fresh VPS listens on port 24700. Abort if the
  current SSH connection port cannot be confirmed or an allow rule fails.
- Every migration in an automatic deployment must remain compatible with the
  currently serving app and the previous retained app used for rollback. Include
  compatibility evidence in the migration PR. Use expand/contract across releases;
  destructive or incompatible changes require a separate maintenance plan and
  must not enter this automatic deployment path. Backup is not proof of rollback
  compatibility; application rollback never automatically downgrades the database.

## Frontend structure

```
frontend/src/
  app/                  App shell. Only this layer imports features.
  components/           Shared UI (Button, BrandMark, Icon). No feature imports.
  features/<feature>/   One folder per feature: components/, data, types, tests.
  lib/                  Shared helpers, for example cn().
  testing/              Test setup.
  index.css             The only stylesheet: Tailwind theme and base layer.
  main.tsx              Entry point.
```

- Dependencies flow one way: `components/` and `lib/` → `features/` → `app/`.
  A feature never imports from another feature.
- Import across folders with the `@/` alias, for example `@/components/Button`.
  Use relative imports inside a feature.
- Do not add barrel (`index.ts`) files.
- Keep nesting at 4 folders or fewer under `src/`.

## Components and types

- Write function components with named exports. One exported component per file.
  Name the file after the component in PascalCase.
- Name the props type of an exported component `<Component>Props`.
- Keep static content and sample data in `.ts` files next to the feature, and check
  them with `satisfies`, for example `as const satisfies readonly ProductFeature[]`.
- Put a type next to the code that uses it. Move it to a shared file only when a
  second folder needs it.
- Every `<button>` states its `type`. "Create workspace" links to `/register`.
- "Sign in" links to `/login`. Password recovery uses `/forgot-password` and
  `/reset-password` through the backend API. Google/Microsoft sign-in stays
  unavailable until a task adds its backend contracts.

## Styling (Tailwind CSS v4)

- Style with Tailwind utility classes. Do not add `.css` files or CSS Modules.
- `src/index.css` holds the theme. Use its tokens before an arbitrary value:
  - Colors: `ink`, `muted`, `nav`, `paper`, `cobalt`, `cobalt-deep`,
    `accent-text`, `periwinkle`, `line`.
  - Fonts: `font-sans`, `font-display`.
  - Breakpoints: `xs` (361px), `sm` (561px), `md` (901px).
- Add a token to `index.css` when a value repeats or changes with the color scheme.
- Write classes mobile-first: unprefixed classes for the smallest screen, then `xs:`,
  `sm:`, and `md:`.
- Dark mode follows `prefers-color-scheme`. The color tokens switch on their own;
  use `dark:` only for a value without a token.
- Merge a `className` prop and conditional classes with `cn()` from `@/lib/cn`.
- Use an arbitrary value (`w-[min(1120px,91vw)]`) only for a one-off value. Write
  spaces as `_`.
- The product previews are light-theme mockups. They keep their own colors in both
  color schemes.
- Decorative ribbons and other graphics must never sit under text, at any viewport
  width.

## Accessibility

- Meet WCAG AA: 4.5:1 contrast for text, 3:1 for focus rings and other non-text UI.
  Check both color schemes.
- Mark decorative SVGs `aria-hidden="true"`. Give each product preview
  `role="img"` and an `aria-label`.
- Keep the visible keyboard focus ring from `index.css`.
- ESLint runs the `jsx-a11y` rules. Fix the code, not the rule.

## Tests

- Commit feature and regression tests with the changes they verify.

- Use Vitest with Testing Library in jsdom. Put a test next to its code as
  `*.test.tsx`. Put build and server tests in `frontend/tests/` with
  `// @vitest-environment node`.
- Query the page the way a user sees it: by role and accessible name first, then by
  text. Do not assert class names or exact markup.
- Write the test for new behavior or a bug first, run it, and see it fail for the
  right reason. Then change the code.
- For a visual change, check the page in a browser at 1440, 1024, 768, and 390px
  wide, in light and dark mode.

## Backend AI provider checks (SCRUM-68)

- DeepSeek credentials stay in the backend environment; never in Git, frontend
  variables, logs, PR bodies or Jira comments.
- From `backend/`, run `pytest tests/test_ai_provider.py tests/test_ai_smoke.py`
  for provider regressions. `python -m app.features.ai.smoke` is an offline mock
  check. `python -m app.features.ai.smoke --live` makes one billable synthetic
  request using configured server environment variables; CI uses only mocks.
- Future AI routes must verify channel access before sending real context.
  Provider integration does not grant permission to access conversations or create tasks.

## WebSocket infrastructure checks

- Follow ADR-0002 and docs/guides/websocket.md. Reuse session verification and the
  channel REST membership check; room authorization defaults to deny until that
  contract is integrated. Never accept browser-supplied identity or publish events
  submitted by a socket client.
- Local and production Uvicorn startup use `--ws websockets --ws-max-size 4096
  --ws-max-queue 16 --ws-ping-interval 20 --ws-ping-timeout 20`. Keep these aligned
  when changing either startup command, and retain a single production worker.
- Backend `pytest` includes socket connect/reconnect, authorization and revocation
  regressions. Frontend `npm test` includes client reconnect and real Vite upgrade
  proxy tests. `bash deployment/tests/smoke.sh IMAGE` also checks WebSockets through
  the production Caddy proxy using the image's installed transport dependency.
  The smoke services use a private Docker bridge, with loopback-only published ports.
  The production smoke also adds/removes a reaction over HTTP, verifies its room
  invalidation through Caddy, and reloads the canonical reaction snapshot.

## Code style

- Prettier formats all frontend files and sorts Tailwind classes. Run
  `npm run format`; do not format by hand.
- Write a comment only to explain why, not what. Remove a comment that repeats
  the code.
- Keep changes in the scope of the task. Report other problems you find instead of
  fixing them in the same change.
