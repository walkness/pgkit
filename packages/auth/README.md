# `@pgkit/auth`

Better Auth integration for PostGraphile 5, running inside an application-owned
Node process. It creates no HTTP listener, requires no separate auth service,
and does not assume Next.js.

This package is experimental. It targets Node 24+, PostGraphile 5, and the
dependency versions declared in [package.json](./package.json). There is no
PostGraphile 4 or legacy-library compatibility layer.

Install `@pgkit/core` from the same release alongside this package. It is
declared as an optional peer dependency.

## Responsibilities

Better Auth owns credentials, identity tables, sessions, plugins, and schema
planning. PgKit connects that instance to GraphQL, request cookies, PostgreSQL
RLS settings, and Core's explicit migration commands. The application owns
PostGraphile instantiation, HTTP transport, application tables, roles, policies,
and runtime configuration.

Use the [basic example](https://github.com/walkness/pgkit/blob/main/examples/basic/README.md) for a runnable Node HTTP
application with PostgreSQL and RLS. See [architecture and contributing](./docs/architecture.md)
for the code layout and test workflow.

## Managed Better Auth

Use managed mode when PgKit should configure Better Auth and own its database
pool. Better Auth is an internal dependency; managed mode does not require a
separate application-level Better Auth installation.

Keep configuration creation in an application-owned factory:

```ts
// src/auth.ts
import { createManagedPgKitAuth } from "@pgkit/auth";

export function createApplicationAuth() {
  return createManagedPgKitAuth({
    database: process.env.DATABASE_URL!,
    betterAuth: {
      secret: process.env.BETTER_AUTH_SECRET!,
      baseURL: process.env.AUTH_BASE_URL!,
      emailAndPassword: { enabled: true },
    },
    postgraphile: {
      anonymousRole: "app_anonymous",
      authenticatedRole: "app_user",
    },
  });
}
```

Call the factory once when initializing the application's runtime. Pass its
preset to the PostGraphile instance the application creates:

```ts
import { postgraphile } from "postgraphile";
import { makePgService } from "postgraphile/adaptors/pg";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { createApplicationAuth } from "./auth.ts";

const auth = createApplicationAuth();
const graphql = postgraphile({
  extends: [PostGraphileAmberPreset, auth.postgraphile.preset],
  pgServices: [
    makePgService({
      connectionString: process.env.DATABASE_URL!,
      schemas: ["app"],
    }),
  ],
});
```

The application must create `app`, its PostgreSQL roles, and its RLS policies.
PgKit does not generate policies or expose the identity schema automatically.
Attach a response adapter in the HTTP integration before using auth mutations.

The returned object contains:

- `auth`: the native Better Auth server instance, retaining its configured plugin types.
- `handler`: the native Better Auth HTTP handler for flows outside GraphQL.
- `postgraphile.preset`: the complete session, RLS, and GraphQL integration.
- `postgraphile.plugin`: GraphQL fields only; use the preset unless supplying auth context yourself.
- `integration`: delegated schema migrations and a pool-release hook for PgKit Core.
- `close()`: shuts down the managed pool; repeated calls await the same operation.

The pool is allocated by the factory but connects on demand. The Better Auth
instance and PostGraphile preset are initialized on first access. Configuration
is **not** lazy: an object passed to the factory has already been evaluated.
Avoid module-level configuration reads in hosts that import application modules
during production builds. The package does not supply a deferred-configuration API.

### Managed options

All native Better Auth options, including hooks, additional fields, table/column
mapping, and plugins, go in `betterAuth`. PgKit supplies `database` and forces
`advanced.database.generateId` to `"uuid"` in managed mode.

`schema` defaults to `pgkit_auth`. It must be an ASCII lowercase PostgreSQL
identifier of at most 63 characters. `database` accepts a connection URL or
`pg.PoolConfig`; the managed pool's search path targets this schema, including
when the connection URL supplies PostgreSQL options.

PostGraphile options are:

- `userIdSetting`: identity setting for RLS; defaults to `pgkit.user_id`.
- `anonymousRole` / `authenticatedRole`: PostgreSQL roles; omitted roles remain unset.
- `mapSessionToPgSettings(session)`: replaces the entire default identity/role mapping.
  Receives `null` for anonymous requests and runs again after auth mutations.
- `graphqlAuthMutations`: defaults to `true`. Setting it to `false` removes all three
  [auth mutations](#graphql-api) while keeping `pgKitSession` and RLS integration.

See [public types](https://github.com/walkness/pgkit/blob/main/packages/auth/src/types.ts) for the complete contracts. Settings come
from trusted server configuration, never from GraphQL-supplied role names.

## Application-owned Better Auth

Use external mode when the application already creates Better Auth:

```ts
import { integrateExternalBetterAuth } from "@pgkit/auth";

const integrated = integrateExternalBetterAuth({
  auth: applicationAuth,
  postgraphile: { graphqlAuthMutations: false },
});
```

It returns the original `auth` and `handler`, the same `postgraphile` integration,
and an integration identifier. It registers no migrations or release hook and
does not change schema names or ID generation. The application owns Better
Auth's dependency, configuration, migrations, and shutdown.

`createPgKitAuthPostGraphile(auth, options)` is also available when only
`{ preset, plugin }` is needed, without a PgKit Core integration descriptor.

## GraphQL API

The preset always exposes `pgKitSession`, returning session metadata and the
public identity fields, or `null` for an anonymous request. The session token
is deliberately excluded. Timestamps are ISO 8601 strings.

With mutations enabled, it also exposes:

- `pgKitSignUp(input: PgKitSignUpInput!)`
- `pgKitSignIn(input: PgKitSignInInput!)`
- `pgKitSignOut`

> [!IMPORTANT]
> **GraphQL mutation security**
>
> These mutations call `auth.api` directly. They bypass the
> [rate limits](https://better-auth.com/docs/concepts/rate-limit) and
> [CSRF checks](https://better-auth.com/docs/reference/security#csrf-protection)
> (origin and Fetch Metadata validation) built into Better Auth's HTTP endpoints.

Signup takes `name`, `email`, and `password`. Login takes `email` and `password`.
Both accept optional `rememberMe`. Sign-in/signup payloads contain `user` and
`query`; logout contains `success` and `query`.

```graphql
mutation SignIn($input: PgKitSignInInput!) {
  pgKitSignIn(input: $input) {
    user {
      id
      email
    }
    query {
      pgKitSession {
        expiresAt
        user {
          id
          emailVerified
        }
      }
      # Application-owned PostGraphile fields can be selected here too.
    }
  }
}
```

The mutation finishes its Better Auth call, delivers cookies, and updates the
same execution's session/RLS settings before its nested `query` fields run.
Signup does not guarantee an authenticated session: Better Auth configuration,
such as required email verification or disabled auto-sign-in, controls that.
Logout clears the session and replaces authenticated settings with anonymous settings.

Only the built-in identity fields are projected into GraphQL. Better Auth
additional fields do not automatically extend these types. Keep application
profiles in application-owned tables or add your own PostGraphile fields.

### Other auth flows

Password resets, email verification, social login, passwordless login,
invitations, and JWT/JWKS plugins are not wrapped by the current GraphQL API.
Configure supported flows in Better Auth and expose its native `handler` or
server API through the application. The Better Auth client is optional, not a
PgKit requirement. Native handler sessions use the same instance as GraphQL.

## Response adapter and request state

Auth mutations require `requestContext.pgKitResponse`, the framework-neutral
[`PgKitResponseAdapter`](https://github.com/walkness/pgkit/blob/main/packages/core/README.md#response-adapter) defined by Core.
The HTTP integration supplies one per request. `@pgkit/nextjs` supplies it
automatically; the [Node HTTP example](https://github.com/walkness/pgkit/blob/main/examples/basic/src/response.ts)
implements it against the host's outgoing response.

Auth verifies that the adapter exists and is uncommitted **before** invoking
Better Auth's state-changing API. It appends every complete cookie value with
`appendCookie`, preserving attributes. There is no adapter detection, cookie
callback, combined-cookie header, or single-cookie fallback in the auth package.

`contextValue.pgKitAuth` holds execution-local session state. Its effective
headers are a private copy of the incoming request. Its settings object is
shared with `contextValue.pgSettings` and updated in place after mutations.
The preset augments the prepared Grafast context; it does not replace an
application's `grafast.context` callback. Its RLS mapping owns `pgSettings`, so
include all required auth-related settings in `mapSessionToPgSettings`.

Session reads can execute without an HTTP response. Auth mutations cannot:
without a usable adapter they fail before account/session creation or logout.
Session reads deliver renewal cookies when the response is writable. Reads
without a writable response disable session renewal.

## Schema and migrations

Only managed mode registers a migration provider. Better Auth's current
configured schema remains authoritative; PgKit neither copies its migrations
nor maintains a second migration ledger.

```ts
// pgkit.config.ts
import { definePgKitConfig } from "@pgkit/core";
import { createApplicationAuth } from "./src/auth.ts";

export default definePgKitConfig({
  migrations: {
    providers: [createApplicationAuth().integration],
  },
});
```

```sh
npx pgkit generate --output migrations/auth.sql
npx pgkit migrate
```

`generate` compiles Better Auth's plan against the configured database. Schema
creation used for inspection is rolled back; no persistent schema changes are
applied. Planning still requires database access and schema-creation privileges.
The output is self-contained SQL with explicit `BEGIN`/`COMMIT` and the same
provider-specific advisory lock used by direct migration. Configure an external
SQL runner not to wrap it in a second transaction.

`migrate` locks and inspects once, then runs that exact Better Auth plan within
the same transaction. Unsafe changes rejected by Better Auth remain rejected.
Changing plugins, table mapping, or additional fields may require a new plan;
rerun the explicit migration command. Nothing migrates at application startup.

Advanced callers can use `createBetterAuthMigrationProvider({ pool, schema,
betterAuthOptions })` directly. A direct plan holds a connection and lock until
`apply()` or `discard()`; settle it promptly. Core handles this automatically.
The provider does not close the supplied pool.

Do not apply the same generated plan and direct migration concurrently. Locks
serialize execution; stale DDL may fail instead of silently rediscovering a
different plan. See [migration design](https://github.com/walkness/pgkit/blob/main/docs/database-schema-and-migrations.md).

### Application profiles

A profile table can reference the managed identity without a second identity
database. Apply application migrations after the auth schema exists:

```sql
create table app.user_profile (
  user_id uuid primary key
    references pgkit_auth."user" (id) on delete cascade,
  display_name text not null
);
```

Adjust the schema/table name if Better Auth mapping is customized. The
application owns profile provisioning and authorization; PgKit adds neither
profile triggers nor policies.

## Lifecycle

In managed mode, `auth.close()` releases PgKit's database pool. The application
owns the PostGraphile instance and any external Better Auth resources. PgKit
installs no global shutdown hooks.

## Contributing and license

See [architecture and tests](./docs/architecture.md) and the repository
[contributing guide](https://github.com/walkness/pgkit/blob/main/CONTRIBUTING.md).
Never include real credentials or application data in test fixtures or issue reports.

This package is [MIT licensed](./LICENSE). Better Auth is included as an internal
dependency; its upstream license remains applicable to its code.
