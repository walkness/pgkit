# Contributing

PgKit targets the current stable PostGraphile 5 and current stable dependency
versions. It does not maintain compatibility paths for PostGraphile 4 or legacy
dependency releases.

## Local checks

Use the Node version in `.node-version` through FNM:

```sh
fnm use
npm install
npm run check
```

All workspaces share the root Prettier, ESLint, TypeScript, and Vitest
configuration. Run validation commands from the repository root:

- `npm run format` formats the repository using `.prettierrc.json`.
- `npm run check` checks formatting, linting, types, and tests. CI runs the same command.

Before every commit, run `npm run check` from the repository root and fix all
failures. If formatting fails, run `npm run format`, then rerun `npm run check`.
Rerun the checks after any further changes before committing.

Keep validation dependencies and configuration at the root; do not add
workspace-specific formatting or linting configuration.

typescript-eslint requires the TypeScript 6 compiler API. The root
`typescript-native` dependency aliases TypeScript 7; build, clean, and typecheck
scripts invoke it explicitly. Both compiler dependencies are managed at the root.
Remove the alias when typescript-eslint supports TypeScript 7.

Tests that need PostgreSQL run when `PGKIT_TEST_DATABASE_URL` is set. The basic
example supplies a disposable database:

```sh
npm run db:up --workspace @pgkit/example-basic
PGKIT_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/pgkit_example npm run check
npm run db:down --workspace @pgkit/example-basic
```

Run `npm run build` before inspecting package output. Do not commit `dist` or
`node_modules`.

## Integration boundaries

- PgKit code runs inside an application-owned process. Do not add a standalone
  service as a default or requirement.
- Keep integrations explicit. Do not scan `node_modules` or mutate schemas at
  application startup.
- Managed upstream integrations delegate schema planning to the upstream
  library. Do not copy upstream migrations into PgKit.
- Application-owned integrations must not register migration providers for
  external schemas.
- Add unit tests for composition and conditional PostgreSQL integration tests
  for database, cookie, session, and RLS behavior.
