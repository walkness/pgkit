# `@pgkit/core`

Shared protocols, configuration, and the migration CLI for PgKit integrations.

Requires Node.js 24 or later. This is a pre-release package; its public API may
change before the first stable release.

Core does not start an HTTP service, discover integrations, or change the
database on import. The application supplies its integrations. Migrations run
only when the application calls the migration API or invokes the CLI.

## Configuration and CLI

```ts
// pgkit.config.ts
import { definePgKitConfig } from "@pgkit/core";

export default definePgKitConfig({
  migrations: {
    providers: [],
  },
});
```

`pgkit.config.ts` configures PgKit tooling, not the application's runtime or a
complete inventory of its integrations. `migrations.providers` accepts
integration descriptors, including their migration planner and optional
CLI cleanup hook. Only integrations participating in migration commands belong
here; Next.js transport configuration remains in the application-owned
PostGraphile setup. Other migration settings can be added alongside `providers`
when needed.

```sh
npx pgkit generate > migration.sql
npx pgkit generate --output migration.sql
npx pgkit migrate
```

Both commands load the same configuration. Each integration owns its migration
planner, so PgKit can delegate to an upstream library without copying or
versioning that library's SQL. `generate` prints the plan; `migrate` applies it.

The CLI searches its working directory for the first existing file in this
order: `pgkit.config.ts`, `pgkit.config.mts`, `pgkit.config.js`,
`pgkit.config.mjs`. The config must have a default object export. Files are
imported with Node's module loader, so importing a config executes that module
and its imports. TypeScript configs must be compatible with that loader; Core
does not install a transpiler or resolve application-specific import aliases.

Use `--config <path>` (`-c`) to select a file explicitly. `--output <path>` (`-o`)
is valid only for `generate` and replaces the target file with generated SQL.
Paths are relative to the CLI working directory. Warnings go to stderr; SQL and
successful command messages go to stdout. Command errors produce exit code 1.
The CLI calls the optional `release()` hook of each descriptor listed in
`migrations.providers` on completion or failure.

`definePgKitConfig()` preserves inferred TypeScript types. It is not a runtime
validator, and `loadPgKitConfig()` checks only that the imported value is an
object. Providers and their dependencies are validated when migrations run.

## Adding an integration

An integration may expose a migration provider:

This example shows the provider contract. The application supplies the database
connection and must inspect existing schema state before returning a real plan.

```ts
import type { PgKitIntegration } from "@pgkit/core";
import { database } from "./database.js";

export const integration: PgKitIntegration = {
  id: "example",
  migrations: {
    id: "example",
    async plan() {
      const sql = "create table example (id uuid primary key);";

      return {
        hasChanges: true,
        sql,
        async apply() {
          await database.query(sql);
        },
        async discard() {
          // Optional: release resources held while this plan was open.
        },
      };
    },
  },
};
```

Use `after` when one provider depends on another. Missing dependencies, cycles,
duplicate integration IDs, and duplicate provider IDs are errors. `after`
references migration provider IDs, not integration IDs. Providers without an
ordering dependency retain their registration order.

Register migration providers only for schemas that the integration manages.
An integration for an application-owned schema should omit `migrations`.

### Planning, execution, and cleanup

- `plan()` inspects current state but must not apply changes. Its `sql` and
  `apply()` must describe the same changes.
- `generateMigrations()` collects pending SQL in dependency order. A plan with
  changes must contain nonempty SQL. Every generated plan is discarded afterward.
- `migrate()` plans immediately before applying each provider, so later planners
  see changes made by earlier providers. No-op plans are discarded, not applied.
- Once `apply()` starts, the provider owns cleanup on success and failure. Core
  calls `discard()` only for plans it does not apply.
- Providers own their transactions. A failure stops execution without rolling
  back earlier providers; there is no transaction across all integrations.

The programmatic API accepts an optional working directory and `AbortSignal`:

```ts
import { generateMigrations, migrate } from "@pgkit/core";
import config from "./pgkit.config.js";

const generated = await generateMigrations(config, { cwd: process.cwd() });
console.log(generated.sql);

const applied = await migrate(config, { signal: AbortSignal.timeout(30_000) });
console.log(applied.providers);
```

Core checks cancellation before planning and before applying changes. Providers
receive the same signal and are responsible for cancellation during their own
work. Unlike the CLI, these functions do not release the application's
integrations; the caller owns that lifecycle.

## Response adapter

HTTP integrations attach a fresh `PgKitResponseAdapter` to the existing Grafast
request context as `requestContext.pgKitResponse`:

```ts
export interface PgKitResponseAdapter {
  readonly committed: boolean;
  setHeader(name: string, value: string): void;
  appendHeader(name: string, value: string): void;
  appendCookie(serializedCookie: string): void;
}
```

`setHeader` replaces existing values case-insensitively. `appendHeader` preserves
existing values. `appendCookie` appends one complete `Set-Cookie` value without
folding multiple cookies into a comma-separated header. All mutating methods
must throw once `committed` is true. The host commits headers before streaming
starts, so consumers must finish header and cookie writes before that point.

The HTTP integration creates and owns the adapter; consumers such as auth use
only this interface. `@pgkit/nextjs` supplies it automatically. Other servers can
implement it against their own outgoing response. Core imports no Next.js or
HTTP-server implementation. The adapter does not own status, body, or streaming;
those remain the host's responsibility.

The adapter does not replace Grafast's request context. Response-less execution
may omit it; session reads work without it, while auth mutations reject the
operation before changing a session or creating an account.

## Public API and source layout

- `definePgKitConfig()` and config/integration types: `config.ts`, `types.ts`.
- `loadPgKitConfig()` and its options/result types: `load-config.ts`.
- `generateMigrations()`, `migrate()`, and migration types: `migrations.ts`,
  `types.ts`.
- `PgKitResponseAdapter` and Grafast context augmentation: `response.ts`.
- `runCli()`, `CliOptions`, and `CliIO`: the `@pgkit/core/cli` entrypoint.
- `index.ts` contains only public exports; `bin.ts` is the executable entrypoint.

Tests live beside their implementation. From the repository root, use FNM to
select the project's Node.js version, then run
`npm test -- packages/core/src` and `npm run typecheck`.
