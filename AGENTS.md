# AGENTS.md

Rules for AI coding agents and human contributors in this repository. Follow every
rule. If a task conflicts with a rule, stop and ask the repository owner.

## Project

- `frontend/`: React 18, TypeScript, Vite, Tailwind CSS v4. See `README.md`.
- `backend/`: FastAPI on Python 3.12. See `backend/README.md`.
- Database: Supabase PostgreSQL, used only through the FastAPI service.
- Decisions: `docs/adr/`. Read `docs/adr/0001-tech-stack.md` before a change to the
  stack, the API, authentication, or data access.

## Architecture rules (from ADR 0001)

- The frontend never reads or writes Supabase tables, and never ships a Supabase key.
  All persistence goes through the FastAPI API.
- Database credentials, the service-role key, and JWT secrets stay in server-side
  environment variables. Never commit a `.env` file.
- Frontend and backend share only the HTTP API and the SQL schema, not code.
- Record a new stack-level decision as a new ADR in `docs/adr/`.

## Git workflow

- `main` and `develop` are protected. Never push to them directly.
- Create a branch from `develop` with the pattern `<type>/<short-name>`, for example
  `feat/landing-page` or `docs/scrum-23-erd`.
- Open a pull request into `develop`.
- Write commit messages and PR titles as Conventional Commits:
  `feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `ci:`, or `chore:`, then an
  imperative summary. You can add the Jira key, for example `(SCRUM-32)`.
- Do not add AI attribution to commits or PR descriptions: no `Co-Authored-By`
  trailer for an AI and no "Generated with" line.
- Ask the repository owner before a force push, and use `--force-with-lease`.
- Never commit generated or local files: `node_modules/`, `dist/`, `.venv/`,
  `*.tsbuildinfo`, editor folders.

## Checks before a pull request

Run the same checks as CI, and read the real exit code of each command. Do not pipe a
check into `tail`, because the pipe hides a failure.

Frontend, from `frontend/` (Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`):

```bash
npm ci
npm run format:check
npm run lint
npm test
npm run build
grep -q '"status":"ok"' dist/health.json
```

Backend, from `backend/` with the virtual environment active:

```bash
ruff check .
ruff format --check .
pytest
```

If you change a command, a script, or a CI step, update `README.md` and this file in
the same pull request.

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
- Every `<button>` states its `type`. The "Sign in" and "Create workspace" buttons
  have no action on purpose until authentication ships. Do not add links or
  handlers to them unless a task asks for it.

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

- Use Vitest with Testing Library in jsdom. Put a test next to its code as
  `*.test.tsx`. Put build and server tests in `frontend/tests/` with
  `// @vitest-environment node`.
- Query the page the way a user sees it: by role and accessible name first, then by
  text. Do not assert class names or exact markup.
- Write the test for new behavior or a bug first, run it, and see it fail for the
  right reason. Then change the code.
- For a visual change, check the page in a browser at 1440, 1024, 768, and 390px
  wide, in light and dark mode.

## Code style

- Prettier formats all frontend files and sorts Tailwind classes. Run
  `npm run format`; do not format by hand.
- Write a comment only to explain why, not what. Remove a comment that repeats
  the code.
- Keep changes in the scope of the task. Report other problems you find instead of
  fixing them in the same change.
