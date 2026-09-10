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

## Application platform areas

PgKit may eventually include modules or conventions for several platform concerns.

### Auth and session context

Applications need a repeatable way to authenticate users, resolve request context, and pass trusted user/session information into PostgreSQL so RLS policies and database functions can enforce authorization.

### Storage

Applications need object storage that behaves like application infrastructure rather than raw blob storage. This includes metadata, authorization, lifecycle state, signed URLs, local development support, and database integration.

### Jobs

Applications often need background processing, scheduled work, retries, and job status that can be represented in the application data model.

### Realtime and events

Applications often need a way to notify clients when relevant data changes, jobs complete, uploads are processed, or application events occur.

### Client integration

Applications need frontend helpers that make these platform pieces straightforward to use without forcing all users into one frontend framework or GraphQL client.

## Package model

PgKit is intended to be a Node.js monorepo containing packages that can be published separately and adopted incrementally. Individual packages may address focused concerns such as authentication, authorization, storage, or framework integration. Other packages may compose those capabilities into opinionated presets for common application setups.

This model establishes how future work can be organized without deciding the final package list or the internal architecture of any package.

## Repository purpose

The initial repository should provide a clean foundation for exploring the project. It should contain concise documentation and enough structure to support future implementation work while leaving technical choices open until they are made deliberately.

At this stage, the repository does not define individual package boundaries, build or release tooling, migration tooling, supported frontend frameworks, GraphQL clients, infrastructure providers, or implementations for auth, jobs, storage, or realtime features. Those decisions should be introduced incrementally in response to concrete requirements.
