# PgKit

PgKit is a working name for an exploratory open-source project: a batteries-included application platform built around PostGraphile, PostgreSQL, and GraphQL.

The goal is to make it faster to build full-stack applications that use PostgreSQL as the core application database, PostGraphile as the generated GraphQL API layer, and ordinary web frontends as the user-facing application surface.

PgKit is intended to provide reusable application infrastructure around PostGraphile so that common product needs can be solved once and reused across projects.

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

- local development as a first-class workflow
- PostgreSQL-native data modeling
- explicit, inspectable database schema
- row-level security as the authorization foundation
- GraphQL as the primary application data interface
- modular packages that can be adopted incrementally
- bring-your-own infrastructure where practical
- clear boundaries between database schema, server behavior, and frontend helpers

## Repository structure

PgKit is organized as a Node.js monorepo. Future packages will live under `packages/` and may be published independently. Focused packages can provide individual capabilities, while higher-level preset packages can compose them into an integrated setup.

No implementation packages exist yet. Package names, boundaries, and tooling will be introduced only as concrete requirements emerge.

## Status

This project is at the initial exploration stage. The current priority is to create a minimal repository that captures the project direction and provides a clean place to develop the first concrete module.

See [Project Context](docs/project-context.md) for the current exploration areas. Choices beyond the basic Node.js workspace structure remain intentionally open.
