# Database Schema and Migrations

This document defines how PgKit integrations own and evolve PostgreSQL objects. Future work that adds tables, functions, policies, triggers, views, types, or other database objects must follow this model.

## Decision

PgKit integrations declare migration providers for the database objects they own. A provider may be implemented by PgKit or delegated to another library such as Better Auth. Developers choose one of two workflows for applying each provider's changes:

1. `pgkit migrate` applies the providers' pending plans directly.
2. `pgkit generate` emits the same planned changes as PostgreSQL SQL for inclusion in Alembic, Graphile Migrate, Flyway, or another application-selected migration system.

Both workflows consume the same migration plan returned by the provider. Direct migration executes that plan; generation renders that plan as SQL. A provider must not maintain independent planning logic for the two workflows.

The consuming application remains free to use any migration system for application-owned objects. PgKit does not require the application to adopt Kysely, a PgKit runner, or any other migration platform for its own schema.

Migration is an explicit development or deployment action. PgKit must not apply DDL from an npm lifecycle script or automatically while starting the application. Runtime startup may perform a read-only compatibility check and fail with a clear pending-migration error.

## Current implementation

[`@pgkit/core`](../packages/core/README.md) implements migration provider registration, dependency ordering, plan cleanup, SQL generation, and direct execution. [`@pgkit/auth`](../packages/auth/README.md) implements a managed Better Auth provider using upstream schema planning and Kysely transactions. Application-owned Better Auth integrations register no migrations.

Native versioned SQL providers, the PgKit migration registry, and automatic runtime compatibility validation are future work. The examples and requirements for those features below describe their intended design, not currently exported APIs.

## Schema ownership

Every database object has exactly one owner:

- PgKit owns objects that implement a PgKit capability.
- The application owns its product schema and any application-specific bridge to PgKit.
- An upstream integration owns objects installed and migrated by that upstream project.

Two migration systems must not modify the same object. PgKit migrations must not modify application-owned schemas, and application migrations should not modify PgKit internals.

Separate migration systems and histories may safely operate in the same database when they own separate schemas. For example, Alembic may own the application schemas while `pgkit migrate` owns the PgKit schemas. These are partitioned sources of truth, not competing sources for the same objects.

When an application needs a foreign key, view, grant, or other coupling to PgKit, the application creates that bridge in its own migration history using a documented, stable PgKit interface.

### Schemas follow capabilities

Each independently installable, data-owning PgKit capability receives a fixed schema. Schemas are ownership and namespace boundaries, not a schema for every npm package.

Expected examples include:

```text
pgkit_meta       Migration and installation metadata
pgkit_auth       Authentication identities, sessions, and auth functions
pgkit_storage    Object, upload, and bucket state
pgkit_jobs       PgKit-owned job state, if required
```

Several runtime, server, and client packages may support one capability, but only one integration owns that capability's schema and migrations.

Database schemas are not sufficient security boundaries by themselves. PgKit must still define appropriate ownership, grants, row-level security, and PostGraphile exposure. A provider must target its declared schemas deterministically. PgKit-authored SQL uses fully qualified object names; a delegated provider may use another supported mechanism, such as an explicitly configured connection `search_path`, but must not depend on unspecified ambient state.

Application-specific profile data does not belong in the authentication schema. For example, `pgkit_auth` may own an account identifier and authentication lifecycle, while an application owns display names, preferences, and business attributes in its own profile table.

## Dependency boundaries

The working assumption is that PgKit schemas and application schemas have very few migration-time dependencies.

- PgKit migrations must not depend on application-owned objects.
- Application migrations may depend on documented, stable PgKit objects, but this should be uncommon.
- Dependencies between PgKit integrations must be explicit, acyclic, and one-directional.
- Circular ownership or migration dependencies are prohibited.

Without an explicit dependency, `pgkit migrate` and the application migration command may run independently against the same database. A deployment that contains a rare application migration depending on a new PgKit object must run PgKit migration first. Using that stable order for every deployment is reasonable even when most releases have no cross-schema dependency:

```sh
pgkit migrate
alembic upgrade head
```

## Integration contract

A schema-owning integration registers its migration descriptor explicitly under
`migrations.providers` in `pgkit.config.ts`. This configuration is for PgKit
tooling, not a complete runtime integration registry. The application continues
to configure and instantiate its runtime libraries separately. PgKit does not
discover integrations by scanning `node_modules`.

```ts
definePgKitConfig({
  migrations: {
    providers: [auth.integration],
  },
});
```

Future versioned providers may need additional schema and revision information. The following is a design sketch:

```ts
defineIntegration({
  id: "storage",
  schemas: ["pgkit_storage"],
  dependsOn: {
    core: "0002",
  },
  migrationProvider: storageMigrationProvider,
});
```

A native versioned SQL provider might be defined as:

```ts
defineSqlMigrationProvider({
  component: "storage",
  packageVersion: "1.4.0",
  migrations: [
    { id: "0001_initial", checksum: "sha256:...", sql: "..." },
    { id: "0002_upload_state", checksum: "sha256:...", sql: "..." },
  ],
});
```

A delegated provider adapts a library's existing planner. Managed Auth uses the current exported API:

```ts
createBetterAuthMigrationProvider({ pool, schema, betterAuthOptions });
```

The provider owns the representation from which it creates a plan. That representation may be ordered SQL migrations, Kysely operations, a desired-schema model compared with database introspection, or another deterministic mechanism. PgKit does not require every provider to use pre-authored static SQL.

Every provider must support both applying and rendering the same plan. Prefer direct execution of the plan's rendered statements. If a provider instead represents executable operations, its direct and generated paths must traverse the same immutable operation graph; separate implementations that can drift are prohibited.

Conceptually, the boundary is:

```ts
const plan = await provider.plan(context);

await plan.apply(); // Used by `pgkit migrate`
const sql = plan.sql; // Used by `pgkit generate`
await plan.discard?.(); // Releases resources when it will not be applied
```

The exact API may differ, but `apply` and `sql` must represent the already-created plan. Neither path may re-introspect the database or independently decide which changes are required. A provider that holds a connection, transaction, or lock while a plan is open must expose `discard`; PgKit calls it whenever the plan will not be applied.

For native versioned providers, migration IDs form an ordered history within a component and remain independent of package versions. Component IDs are permanent and must not be reused. The pair of component ID and migration ID identifies a migration, while the package version is diagnostic metadata.

Native SQL migrations should be embedded with their checksums in published JavaScript so they work when bundled by tools such as Next.js. Published packages may also include the original SQL for inspection. These packaging rules do not constrain a delegated provider that owns another deterministic representation.

## One migration plan, two workflows

PgKit asks each configured provider to build a deterministic migration plan from:

- the application's configured integrations
- the provider's authoritative schema or migration representation
- declared PgKit integration dependencies
- the installed state reported by the provider or an explicit offline starting state

The resulting plan is the boundary between planning and execution. It identifies the provider, owned schemas, starting and target state, ordered operations, state preconditions, transaction requirements, and a stable fingerprint when the provider can supply one.

Both `migrate` and `generate` consume this same plan object. Planning must happen once per provider invocation; the command must not ask the provider to independently rediscover changes for its direct and generated paths.

### Direct application

The direct workflow is:

```sh
pgkit migrate
```

The command:

1. Loads the application's PgKit configuration.
2. Orders configured providers using declared integration dependencies.
3. Gives each provider the configured database connection and planning context.
4. Asks each provider to validate its installed state and produce a plan.
5. Acquires the global or provider-specific locks required by that plan.
6. Creates PgKit metadata only for native providers that use it.
7. Applies each plan with its declared transaction and state-recording behavior.
8. Releases acquired resources and reports the result.

This workflow owns only PgKit schemas. It neither reads nor writes Alembic, Graphile Migrate, or other application migration histories.

### Generated SQL

The external workflow is:

```sh
pgkit generate --output migrations/20260910_pgkit.sql
```

The command asks the same providers for the same plans, renders those plans as deterministic PostgreSQL SQL, and writes the result instead of executing it. Developers place that output in their existing migration system and apply it with their normal command.

Generated output must:

- identify the provider and include its plan provenance and fingerprint when available
- contain the same ordered operations, state preconditions, locking, and state updates as direct application
- perform any explicit state update only after its schema changes succeed
- fail on an unexpected starting provider state rather than silently applying against the wrong state
- be self-contained and never import migration content from the currently installed npm package at deployment time
- state its transaction requirements clearly

Some providers, including introspection-based delegated providers, may require a database connection to produce a plan. Providers that support offline planning must require an explicit starting state rather than guessing or introducing hidden project state.

Applications may wrap the generated SQL in a native migration. For example, an Alembic revision may execute the generated SQL, while Graphile Migrate or Flyway may use it directly. PgKit need not generate every migration platform's native source format as long as its SQL output is portable between PostgreSQL migration tools. Thin convenience adapters may be added later.

### Switching workflows

Generated SQL must produce the same provider-recognized state as direct execution. A project may therefore switch between direct and external execution without creating a second history for that provider.

A planned change must be applied by exactly one workflow. Running `pgkit migrate` and an external migration concurrently for the same change is unsupported. Locking and state preconditions must cause one of them to wait or fail safely rather than execute the schema change twice.

## Provider state and migration registry

Each provider has exactly one authoritative way to determine its installed state. A native versioned PgKit provider uses the PgKit migration registry. A delegated provider may use its own migration ledger or derive state by inspecting the schema, as long as direct execution and generated SQL produce state that the provider recognizes identically.

PgKit must not add a parallel migration ledger for a delegated provider. It may retain non-authoritative diagnostics such as a plan fingerprint, but runtime and subsequent planning must consult the provider's declared state authority.

An application migration ledger may also record that an outer migration containing generated provider SQL ran. It remains authoritative for the application's migration graph, not for the provider's schema state.

For native versioned providers, the PgKit registry's initial shape should be equivalent to:

```sql
CREATE TABLE pgkit_meta.migrations (
  component       text        NOT NULL,
  migration_id    text        NOT NULL,
  checksum        text        NOT NULL,
  package_version text        NOT NULL,
  applied_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (component, migration_id)
);
```

The exact bootstrap SQL may evolve before implementation, but the native registry must identify the owning component, immutable migration ID, content checksum, and package version that supplied it.

Both workflows for a native versioned provider must reject these states:

- An applied migration has a different checksum from the packaged migration.
- A configured component contains an applied migration unknown to the installed package, meaning the database is newer than the code.
- An earlier migration is missing from the middle of an applied component history.
- A configured integration dependency is missing or below its required schema revision.
- The integration dependency graph contains a cycle.

Delegated providers must provide equivalent validation for the state model they own. PgKit must surface their unsafe, inconsistent, or unsupported state errors rather than interpreting them as an empty plan.

Native migration SQL should not rely on broad `IF NOT EXISTS` guards to conceal unexpected state. The registry determines whether a migration has run; unexpected database state should fail visibly.

Native registry records for components that are no longer configured may remain in the database and should be reported by inspection tooling rather than treated as an error. Removing an integration from configuration must never drop its schema or data automatically. If the integration is configured again, its provider validates the installed state before producing another plan.

## Runtime validation

Runtime validation is read-only. Before PostGraphile introspects the database or PgKit begins serving requests, it may ask each provider to verify that its owned schemas require no changes and are compatible with the running packages.

Validation must never apply DDL. Its failure should identify the provider and unmet or incompatible state and tell the developer to run either `pgkit migrate` or `pgkit generate` followed by the application's migration command.

Direct migration requires a connection with DDL privileges. Generated SQL uses whatever migration credential the application migration system provides. Runtime validation and ordinary operation should not require DDL privileges.

## Provider and migration policy

All providers must obey these rules:

- Operate only on schemas and objects owned by their integration.
- Produce direct and generated behavior from the same plan.
- Report unsafe or unsupported changes rather than silently omitting them.
- Declare transaction requirements and external prerequisites.
- Avoid network calls and unrelated external services while applying a plan.
- Preserve compatibility across rolling deployments with expand-and-contract changes when necessary.
- Expose database objects through PostGraphile deliberately rather than by default.

Native versioned PgKit migrations are immutable and forward-only:

- Never edit, reorder, rename, or remove a published migration.
- Correct mistakes with a new migration.
- Prefer changes that PostgreSQL can execute transactionally.
- Do not create application roles unless role ownership is explicitly added to PgKit's scope.
- Fully qualify every PgKit object reference.

Delegated providers retain their own migration semantics, including whether they use versioned migrations or schema reconciliation. A delegated provider is acceptable only if it can produce equivalent direct and generated plans and meet the ownership and safety rules above.

Non-transactional operations require an explicit plan boundary and locking design. Providers must not place them inside a transaction or silently weaken concurrency protection.

Down migrations are not required by the PgKit provider contract. Production rollback may use provider-supported reversal, a compatible application release, a corrective forward migration, or database restoration. Runtime validation must make it clear when older code cannot run against a newer schema.

## Implementation choice

Kysely is the leading implementation substrate for native PgKit providers, the direct workflow, and PgKit's internal database access. It provides a PostgreSQL dialect over `pg`, transactions, locking support, schema inspection, raw SQL execution, and a public programmatic migration API.

PgKit owns the higher-level provider contract, integration registration, dependency ordering, plan composition, generated output, runtime validation, and PgKit-specific errors. Native providers may wrap Kysely's `Migrator` or use its lower-level transaction and query APIs. Delegated providers may use their own supported planner and executor.

Kysely is an internal dependency; applications and delegated providers are not required to use it. Offline generation is a provider capability, not a universal assumption.

Before implementation is finalized, a focused prototype must verify that Kysely can support:

- migrations supplied programmatically by configured integrations
- PgKit's component-aware registry and checksum validation
- deterministic direct execution and rendering of a single native provider plan
- the required PostgreSQL locking and transaction boundaries
- read-only status inspection

If Kysely cannot meet the native-provider requirements without depending on unstable internals or duplicating migration state, PgKit should retain the same provider contract and implement that execution layer directly on `pg`.

## Required tests

Migration behavior must be tested against PostgreSQL. At minimum, tests must cover:

- direct installation into an empty database
- generated installation into an empty database
- equivalent direct and generated state transitions from the same provider plan
- a delegated introspection-based provider such as Better Auth
- a second run with nothing pending
- upgrade from every supported historical integration state through both workflows
- concurrent direct and externally generated execution attempts
- rollback and retry after a failed migration
- altered checksum detection for native versioned providers
- missing and out-of-order native migration history
- a native schema newer than its installed package
- removal and later reinstallation of a configured integration
- missing and cyclic PgKit integration dependencies
- independent Alembic and PgKit migrations against separate schemas
- runtime validation performing no DDL
