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

## Development packages

Run `npm run pack:packages` to build all four packages in a clean directory and
save them to `dist/0.0.0-dev.0/`. Auth and Next.js declare Core as an optional
peer dependency, so install Core from the same build alongside them. Run this
from a consuming app to try Auth locally.

```sh
npm install \
  /path/to/pgkit/dist/0.0.0-dev.0/pgkit-core-0.0.0-dev.0.tgz \
  /path/to/pgkit/dist/0.0.0-dev.0/pgkit-auth-0.0.0-dev.0.tgz
```

Core is optional only so that npm never fetches it from the registry while
PgKit is distributed as release files. Make it a required peer when the packages
are published to npm.

Run `npm run test:packages` to build and install the packages in a temporary app,
check that the app has a single Core and the declaration files, load the public
entry points and run the CLI. The `private` fields prevent accidental registry publication.

## Publish a release

1. Tag the commit you want to release and push the tag. Use a tag such as
   `v0.1.0-rc.1` for a prerelease.

   ```sh
   git tag v0.1.0
   git push origin v0.1.0
   ```

2. Wait for [CI](https://github.com/walkness/pgkit/actions/workflows/ci.yml) to
   build and test the tagged commit. It creates a draft release with all four
   packages attached and install commands in the notes. A prerelease tag marks
   the draft as a pre-release.
3. Open [Releases](https://github.com/walkness/pgkit/releases), edit the draft,
   add your release notes above the install commands and click **Publish release**.

The tag supplies the package version, without the initial `v`. To test the same
version locally, run `PGKIT_VERSION=0.1.0 npm run test:packages`.

The repository has release immutability turned on, so a published release and
its tag cannot change. To fix a published release, tag a new version. Until you
publish, rerunning the workflow from Actions replaces the draft's packages and
keeps its notes. The workflow requires a public repository.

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
