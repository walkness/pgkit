# PgKit

PgKit is a working name for an exploratory open-source project: a batteries-included application platform built around PostGraphile, PostgreSQL, and GraphQL.

The goal is to make it faster to build full-stack applications that use PostgreSQL as the core application database, PostGraphile as the generated GraphQL API layer, and ordinary web frontends as the user-facing application surface.

PgKit is intended to provide reusable application infrastructure around PostGraphile so that common product needs can be solved once and reused across projects.

PgKit is Node.js library code that runs inside processes owned and deployed by the consuming application. The default path does not require a PgKit-owned standalone service, sidecar, daemon, container, or companion runtime. Applications may use PgKit libraries in web services, workers, scheduled jobs, or intentionally separate processes when their architecture requires it.

## Install in an application

Use Node.js 24 or later. Open [Releases](https://github.com/walkness/pgkit/releases)
and copy the `npm install` command for each package you need. Installation
requires no GitHub account, token or registry configuration.

Auth and Next.js require Core from the same release. For example, this installs
Auth and Core from the release tagged `v0.1.0`. Substitute the tag and version of
the release you want.

```sh
npm install \
  https://github.com/walkness/pgkit/releases/download/v0.1.0/pgkit-core-0.1.0.tgz \
  https://github.com/walkness/pgkit/releases/download/v0.1.0/pgkit-auth-0.1.0.tgz
```

Import the packages as `@pgkit/core` and `@pgkit/auth`. npm reports an error if
the installed Core does not match the release of Auth or Next.js. See the
[package READMEs](#repository-structure) for other peer dependencies.

Commit your lockfile. To upgrade, run the install commands from the new release.

## Project direction

The project is centered on a simple idea:

> PostGraphile already provides a strong PostgreSQL-to-GraphQL foundation. PgKit explores what additional reusable modules, conventions, client helpers, and local development tooling would make that foundation feel like a complete application platform.

Areas of interest include:

- authentication and session context
- authorization patterns built around PostgreSQL row-level security
- application-aware object storage
- background jobs and scheduled work
- realtime events or subscriptions
- local development infrastructure
- frontend/client integration helpers
- reusable SQL patterns and schema conventions
- project scaffolding and developer experience

## Design principles

PgKit should be useful to developers who want PostgreSQL, GraphQL, and PostGraphile to remain central to the application architecture.

The project should emphasize:

- library-first code hosted in processes controlled by the consuming application
- local development as a first-class workflow
- PostgreSQL-native data modeling
- explicit, inspectable database schema
- row-level security as the authorization foundation
- GraphQL as the primary application data interface
- modular packages that can be adopted incrementally
- bring-your-own infrastructure where practical
- clear boundaries between database schema, server behavior, and frontend helpers

PgKit is currently designed for greenfield projects. It targets PostGraphile 5 exclusively and follows the current stable versions of its other dependencies. PostGraphile 4, deprecated APIs, legacy schemas, and historical compatibility layers are out of scope unless that policy is changed explicitly in the future.

## Repository structure

PgKit is a Node.js monorepo with packages that can be adopted independently:

- [`@pgkit/core`](packages/core/README.md): migration configuration, planning, SQL generation, execution, and the shared response adapter interface.
- [`@pgkit/auth`](packages/auth/README.md): managed or application-owned Better Auth integration, GraphQL auth fields, session context, cookie delivery, and PostgreSQL RLS settings.
- [`@pgkit/nextjs`](packages/nextjs/README.md): PostGraphile HTTP and streaming responses through Next.js App Router Route Handlers.
- [`@pgkit/apollo`](packages/apollo/README.md): schema-derived Apollo cache configuration and direct Grafast execution, independent of Next.js and code generation.

The [basic example](examples/basic/README.md) runs auth and PostGraphile in an application-owned Node HTTP process with a disposable PostgreSQL database. Build and validation tooling is shared at the repository root; see [Contributing](CONTRIBUTING.md) for setup and checks.

## Status

PgKit has its first implementation and remains experimental. Public APIs may change before a stable release; the project does not claim extensive production use.

Storage, background jobs, application event delivery, and scaffolding remain future areas. See [Project Context](docs/project-context.md) for the current scope and design constraints.

Database-owning integrations follow the [Database Schema and Migrations](docs/database-schema-and-migrations.md) architecture decision. Each provider supplies one migration plan that PgKit can either apply directly or render as SQL for the developer's existing migration system.

PostGraphile can run inside a Next.js App Router process through
[`@pgkit/nextjs`](packages/nextjs/README.md). The default integration uses Route
Handlers and preserves standalone deployment; WebSocket support is documented
as a future opt-in custom-server path in the
[Next.js integration decision](docs/nextjs-integration.md).
