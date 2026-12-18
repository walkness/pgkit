# Project Context

PgKit is an exploratory effort to create a batteries-included application platform around PostGraphile.

The motivation is to preserve the strengths of a PostGraphile-based architecture while reducing the repeated plumbing required for new applications.

A typical application built with this approach might use:

- PostgreSQL as the primary application database
- PostGraphile as the generated GraphQL API layer
- PostgreSQL row-level security for authorization
- a web frontend that consumes GraphQL
- local development infrastructure that can run the core system without depending on hosted services

The broader project asks what reusable pieces would make this architecture easier to start, easier to repeat, and easier to operate across multiple applications.

## Hard constraints

### Library-first runtime model

PgKit consists primarily of Node.js libraries, presets, plugins, migrations, client helpers, and build-time tooling. Runtime code executes inside processes controlled, configured, and deployed by the consuming application, or inside its PostgreSQL database.

The default adoption path must not require:

- a PgKit-owned standalone service or control plane
- a mandatory companion daemon, sidecar, container, or runtime
- PgKit to create, deploy, or operate a service on the application's behalf

Applications may run PgKit libraries in an existing web service, an asynchronous worker, a scheduled process, or a dedicated service when that architecture is useful. Future worker or process-oriented packages may therefore be designed for separate deployment, but the consuming application remains responsible for hosting and operating them.

A package may export request handlers, middleware, worker loops, or entrypoint helpers. It must not silently start listeners or processes, and a separately deployed runtime must be an explicit application choice rather than the default requirement for using PgKit.

### Greenfield and current versions

PgKit is currently intended for greenfield projects. It targets the latest stable PostGraphile 5 release exclusively. PostGraphile 4 compatibility is out of scope.

The same policy applies to other dependencies and integrations: new work targets their current stable versions when implementation begins. PgKit does not add compatibility for deprecated APIs, legacy schemas, historical versions, or migration paths from older integrations unless that scope is explicitly adopted later.

## Application platform areas

Authentication, migration tooling, Next.js server integration, and Apollo client helpers are implemented. Storage, jobs, and application event delivery remain future areas.

### Auth and session context

Applications need a repeatable way to authenticate users, resolve request context, and pass trusted user/session information into PostgreSQL so RLS policies and database functions can enforce authorization.

[`@pgkit/auth`](../packages/auth/README.md) supplies this through Better Auth, with managed and application-owned modes, GraphQL auth fields, session cookies, and execution-local PostgreSQL settings. Applications define their own roles, profile tables, and RLS policies.

### Storage

Applications need object storage that behaves like application infrastructure rather than raw blob storage. This includes metadata, authorization, lifecycle state, signed URLs, local development support, and database integration.

### Jobs

Applications often need background processing, scheduled work, retries, and job status that can be represented in the application data model.

### Realtime and events

Applications often need a way to notify clients when relevant data changes, jobs complete, uploads are processed, or application events occur.

### Client integration

Applications need frontend helpers that make these platform pieces straightforward to use without forcing all users into one frontend framework or GraphQL client.

[`@pgkit/nextjs`](../packages/nextjs/README.md) provides the server integration for Next.js App Router Route Handlers. [`@pgkit/apollo`](../packages/apollo/README.md) provides optional, framework-independent Apollo cache configuration and direct Grafast execution. Applications can use other GraphQL clients. TypeScript code generation remains application-owned.

## Package model

PgKit is a Node.js monorepo containing packages that can be published separately and adopted incrementally. The current packages are `@pgkit/core` for shared interfaces and migration tooling, `@pgkit/auth` for authentication and session integration, `@pgkit/nextjs` for Next.js HTTP hosting, and `@pgkit/apollo` for optional Apollo integration. The basic example composes Core and Auth with an application-owned Node HTTP server.

Future packages may address storage, jobs, client helpers, or opinionated presets. Their boundaries will follow concrete application requirements.

## Database schema and migrations

Each database-owning integration supplies a migration provider for its fixed PgKit schema. The provider's direct and generated workflows derive from the same plan; PgKit does not require that plan to originate as static PgKit-authored SQL. Developers may either run PgKit's explicit migration command or render the plan as PostgreSQL SQL for their existing migration system. Runtime schema validation does not apply DDL automatically.

See [Database Schema and Migrations](database-schema-and-migrations.md) for the schema ownership rules, integration contract, direct and generated workflows, registry invariants, and implementation decision.

Core implements provider ordering, plan execution and cleanup, SQL generation, and the CLI. Managed Auth delegates schema planning to Better Auth through Kysely transactions. A native versioned PgKit migration registry and automatic runtime compatibility validation are not implemented.

## Repository purpose

The repository contains the first implementation packages, package documentation, architecture decisions, a runnable example, and shared build and validation tooling. It remains experimental while supporting application development.

TypeScript builds, Prettier, ESLint, Vitest, and PostgreSQL integration tests are configured at the root. CI runs the same validation command documented in [Contributing](../CONTRIBUTING.md). Release automation, GraphQL client selection, hosted infrastructure providers, and implementations for jobs, storage, and application realtime events remain open.
