# Auth package structure and tests

## Code layout

The public entrypoint is [index.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/index.ts). Implementation modules
separate resource ownership, GraphQL planning, and execution-local state:

| Module                                                                                                     | Responsibility                                                                   |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [types.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/types.ts)                         | Public options, return types, and request-state contracts                        |
| [managed.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/managed.ts)                     | Managed pool, native Better Auth configuration, lazy instance access, shutdown   |
| [external.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/external.ts)                   | Application-owned instance integration, without migrations or shutdown ownership |
| [postgraphile.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/postgraphile.ts)           | Preset composition, session preparation, and RLS mapping                         |
| [schema-definition.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/schema-definition.ts) | GraphQL types, inputs, fields, and introspection descriptions                    |
| [schema.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/schema.ts)                       | Grafast field plans and explicit optional-mutation composition                   |
| [operations.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/operations.ts)               | Better Auth calls, response preflight, shared session reads and renewal cookies  |
| [state.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/state.ts)                         | Effective request cookies, response delivery, and in-place RLS settings updates  |
| [migrations.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/migrations.ts)               | Better Auth planning/compiler/runner delegation and transaction lifecycle        |

Private helpers stay private to these modules. Public exports belong in the
entrypoint, with their contracts documented in JSDoc and usage in the README.
Tests are colocated as `*.test.ts`; the package build excludes them.

## Boundaries to preserve

The application creates PostGraphile and owns its HTTP response. Auth consumes
Core's `PgKitResponseAdapter`; it must not inspect framework-specific context or
accumulate adapters. The host attaches one adapter per request. Missing or
committed adapters must fail before a state-changing Better Auth call.

Better Auth owns credentials and sessions. PgKit does not duplicate credential
validation, identity storage, or the native client API. New GraphQL flows should
invoke the appropriate Better Auth API and update the same execution's context.

Effective cookie headers are copied from the incoming request. Cookie values
issued by an auth mutation or session renewal are forwarded verbatim to the response and made
available to subsequent auth calls in that execution. The RLS settings object
is updated in place because existing Grafast consumers already reference it.
Do not create a parallel settings object or mutate the host's original request.

Request preparation and post-mutation refresh use the same session-read helper.
It forwards renewal cookies when the response is writable and disables session
renewal when no writable response is available.

The schema builder uses ordinary conditional composition for optional fields.
Keep schema text separate from execution code, and keep auth side effects out
of GraphQL serialization helpers. Avoid nested ternaries and conditional
spreads containing entire operation implementations.

## Migration lifecycle

The migration provider uses Kysely's controlled transaction API so transaction
ownership is explicit rather than coordinated by deferred promises.

Generation inspects inside a transaction and always rolls it back. It captures
Better Auth's compiled statements and renders them with transaction boundaries,
the provider lock, and a schema-specific local search path.

Direct planning takes the same advisory lock before inspection. Better Auth's
executable builders are bound to that transaction, so the transaction remains
open until the returned plan is applied or discarded. `apply` runs the original
builders and commits; `discard` rolls back. A plan is settled once. No-op plans
release their connection before returning. Core orchestrates this lifecycle.

Do not re-introspect inside `apply`, copy Better Auth migration SQL, add a
parallel ledger, or register migrations for application-owned Better Auth.
Generated plan execution must roll back on failure before releasing a pooled
client; discard the client if rollback itself fails.

## Local checks

Use the repository-pinned Node version through FNM, from the repository root:

```sh
fnm use
npm run check
npm run build
```

The auth-only suite is also available through Vitest's file filter:

```sh
npm test -- packages/auth/src
```

Unit tests cover managed lifecycle and UUID configuration, external resource
ownership, connection URL options, response preflight, cookie preservation, optional schema fields,
custom settings mapping, and delegated plan cleanup. Migration lifecycle tests
use the real Kysely transaction code with a mock PostgreSQL client and mock
Better Auth planner; they do not replace the database integration tests.
Session renewal tests use Better Auth's native memory adapter to verify cookie
delivery during reads and after login, including reads without a writable response.

## PostgreSQL integration tests

Database tests run when `PGKIT_TEST_DATABASE_URL` is set. Use a disposable
database: tests create schemas, roles, and policies and remove their test schemas and role.
They must not target a production or shared application database.

When a test database is configured, Vitest runs test files sequentially. Kysely
introspects all visible schemas, so another test file's schema teardown can
otherwise race that inspection.

The [basic example](https://github.com/walkness/pgkit/blob/main/examples/basic/README.md) provides PostgreSQL:

```sh
npm run db:up --workspace @pgkit/example-basic
PGKIT_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/pgkit_example npm run check
npm run db:down --workspace @pgkit/example-basic
```

[migrations.integration.test.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/migrations.integration.test.ts) verifies
rollback-only generation, real Better Auth tables and UUID columns, configuration
changes, runtime schema targeting with URL-supplied options, and failure rather than re-planning if the database changes after a
direct plan was created.

[postgraphile.integration.test.ts](https://github.com/walkness/pgkit/blob/main/packages/auth/src/postgraphile.integration.test.ts)
exercises signup/login/logout over Node HTTP, session renewal cookies, preserved
application context, and nested queries under authenticated/anonymous RLS.

Before proposing a change, check emitted declarations and package contents:

```sh
npm pack --dry-run --workspace @pgkit/auth
```

Do not ship tests, test fixtures, build-state files, or credentials in the
published package. Follow the repository [contributing guide](https://github.com/walkness/pgkit/blob/main/CONTRIBUTING.md).
