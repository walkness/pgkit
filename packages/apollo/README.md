# `@pgkit/apollo`

Apollo Client cache configuration and direct PostGraphile 5 execution. The
application owns its PostGraphile instance, Apollo clients, and process. PgKit
starts no listener and supplies no code generation tooling.

Requires Apollo Client `^4.3.0`, GraphQL `^16.14.2`, and RxJS `^7.8.2`. The
`@pgkit/apollo/server` entry point also requires PostGraphile `^5.1.5` and Node.js
24 or later. PostGraphile is an optional peer for browser-only consumers. There
is no dependency on Next.js or `@pgkit/nextjs`. This package is experimental.

## Schema metadata

Extend the application's existing PostGraphile preset explicitly:

```ts
import { postgraphile } from "postgraphile";
import { PgKitApolloPreset, getPostGraphileCacheMetadata } from "@pgkit/apollo/server";
import applicationPreset from "./graphile.config.js";

export const instance = postgraphile({
  extends: [applicationPreset, PgKitApolloPreset],
});

const metadata = getPostGraphileCacheMetadata(await instance.getSchema());
```

The preset records compact schema facts: Node identity and codec information,
interface/union implementations, root type names, safe singular lookup recipes,
and Graphile connection fields. It preserves final inflection, including renamed
global IDs and nested connections. It creates no database objects and leaves
execution plans intact. A type's name ending in `Connection` is insufficient to
identify it.

Metadata is JSON-compatible. Server code can use it directly. An application's
existing schema-export script can save `JSON.stringify(metadata)` to a browser
artifact. Refresh that artifact when the effective schema changes, including
application plugins. This package does not write files or generate TypeScript.
Executable schemas and resolved presets remain on the server.

For custom Graphile connections, use `registerCursorConnection` so their metadata
is recorded. Arbitrary application connections can use explicit Apollo policies
or `postGraphileConnectionPagination`.

## Cache configuration

The browser-safe root export returns options usable with Apollo's ordinary or
framework-specific cache classes:

```ts
import { ApolloClient, HttpLink, InMemoryCache } from "@apollo/client";
import { createPostGraphileCacheConfig } from "@pgkit/apollo";
import type { PostGraphileCacheMetadata } from "@pgkit/apollo";
import metadata from "./cache-metadata.json" with { type: "json" };

const client = new ApolloClient({
  cache: new InMemoryCache(createPostGraphileCacheConfig(metadata as PostGraphileCacheMetadata)),
  link: new HttpLink({ uri: "/api/graphql", credentials: "same-origin" }),
});
```

Known Node types normalize under the raw global Node ID, matching PostGraphile's
global identity across every implementing type. Select the configured Node ID
field when normalization is needed; selections without identity remain embedded.
PgKit does not add fields to operations.

Safe singular fields can return normalized objects without a network request.
Node-ID accessors use the supplied ID directly. Primary-key accessors encode the
same `[identifier, ...primaryKey]` value as PostGraphile's table Node handler.
The built-in `base64JSON`, `pipeString`, and `raw` codecs are browser-safe. If a
schema uses an application-defined codec, provide its encoder explicitly:

```ts
createPostGraphileCacheConfig(metadata, {
  nodeIdEncoders: { customCodec: (value) => encodeCustomNodeId(value) },
});
```

Primary-key readers are omitted when a Node handler has a custom identifier
shape that cannot be verified. Lookups with additional scoping arguments only
reuse an entity when the corresponding cached fields agree. Alternate unique
keys that do not contain the primary key are not indexed.

PostGraphile connections use one sparse cached collection per parent, field,
ordering, filter, tenant scope, and custom function arguments. Pagination
arguments address windows within that collection rather than creating separate
Apollo fields.

Reads always return exactly the requested window. For example, `first: 20`
never returns 40 rows merely because another page is cached. If two adjacent
20-row windows are cached, a later `first: 40` request can be satisfied without
the network. Cursor and offset requests share observations when their relationship
is known.

The response observed for one exact parent, field, and argument set remains
reusable for that same request, even when it contains fewer rows than requested
and does not establish the collection's end. That observation alone does not
cover another page size, cursor, offset, filter, ordering, parent, or scope.

The connection policy is conservative:

- `first`, `last`, `after`, `before`, and `offset` describe the requested
  window. Every other argument identifies the semantic collection.
- Forward, backward, and offset windows may arrive in any order. Known cursors
  connect segments without decoding their opaque values.
- Apart from replaying an exact observed response, a read succeeds only when the
  complete requested window is known, or a known collection boundary proves that
  fewer rows exist. Gaps and unknown cursor boundaries miss the cache.
- Nodes-only responses can connect at selected `pageInfo.startCursor` and
  `pageInfo.endCursor` boundaries. They cannot supply unselected intermediate
  cursors.
- Nullable nodes retain their positions. An evicted normalized entity makes its
  window incomplete rather than silently shortening the result.
- Connection state is JSON-compatible and survives Apollo extraction and
  restoration.
- Separate network responses are not a database snapshot. Applications still own
  mutation insertion, removal, ordering, invalidation, and refetch policy.

The same policy is available for explicitly registered or application-defined
connections:

```ts
import { postGraphileConnectionPagination } from "@pgkit/apollo";

const policy = postGraphileConnectionPagination(["condition", "orderBy"]);
```

Override policies or add cache options explicitly. Overrides merge by type and
field; an overridden field policy replaces the generated field policy entirely:

```ts
createPostGraphileCacheConfig(metadata, {
  typePolicies: {
    Query: { fields: { specialCollection: { merge: true } } },
  },
});
```

Clear or replace browser caches when identity or connection storage changes.

## Direct execution

```ts
import { createPostGraphileExecutor } from "@pgkit/apollo/server";

export const executeDocument = createPostGraphileExecutor({ postgraphile: instance });

const result = await executeDocument({
  document: MyDocument,
  variables: { id: "example" },
  requestContext: trustedRequestContext,
});
```

`TypedDocumentNode` inputs infer result and variable types regardless of their
generation tool. Plain documents also work. The executor retrieves the current
schema/preset per execution, validates the document, runs `hookArgs`, and executes
through Grafast. It preserves preset context and Grafast middleware, including
PgKit auth preparation and PostgreSQL settings. It uses neither GraphQL.js
execution nor Apollo's stock `SchemaLink`.

Validation uses a bounded cache per schema, defaulting to 100 documents.
`validationCacheSize: 0` disables it. `validationRules` adds application rules
alongside the standard rules. New schemas receive fresh validation caches.

Results preserve partial data, error paths, and public extensions. Errors use the
preset's `grafserv.maskError`, falling back to Grafserv's default mask. Returned
errors contain formatted public fields rather than original exception objects.
Apollo error policies remain application-configurable.

Direct execution runs Grafast middleware, not Grafserv HTTP middleware. Shared
authorization and execution checks belong in preset context/Grafast hooks.
HTTP parsing, request-size limits, and transport middleware do not run.

Queries and mutations are supported. Subscriptions and `@defer`/`@stream`
operations are rejected. Unexpected incremental iterators are closed before
rejection. The application owns instance release.

## Apollo direct link and host context

```ts
import { ApolloClient, InMemoryCache } from "@apollo/client";
import { createPostGraphileCacheConfig } from "@pgkit/apollo";
import { createPostGraphileRequestContext, PostGraphileDirectLink } from "@pgkit/apollo/server";

function makeRequestClient(request: Request) {
  return new ApolloClient({
    cache: new InMemoryCache(createPostGraphileCacheConfig(metadata)),
    link: new PostGraphileDirectLink({
      execute: executeDocument,
      requestContext: () => createPostGraphileRequestContext(request),
    }),
  });
}
```

The context callback receives the Apollo operation and may be synchronous or
asynchronous. PgKit does not automatically treat Apollo operation context as
authentication or PostgreSQL role settings.

The Web request helper normalizes headers and URL metadata without reading its
body. It forwards an explicitly supplied `requestContext.pgKitResponse` adapter.
Incoming cookies support session reads; auth mutations require a writable
response adapter to deliver outgoing cookies. Headers alone are insufficient.

Unsubscribing suppresses delivery and prevents execution if host context has not
finished resolving. It does not cancel an already executing database operation.

## Next.js composition

Use Apollo's official `@apollo/client-integration-nextjs` package for
`registerApolloClient`, `ApolloNextAppProvider`, and its `ApolloClient` and
`InMemoryCache` classes. Pass PgKit cache options to those classes. Share the
application's PostGraphile instance with `@pgkit/nextjs` HTTP handlers.

For an RSC direct link, application server code can supply:

```ts
import { headers } from "next/headers";

const requestContext = async () =>
  createPostGraphileRequestContext(
    new Request("https://app.example/api/graphql", { headers: await headers() }),
  );
```

Browser clients use an ordinary `HttpLink`. Server-rendered Client Components
need an absolute HTTP URL and explicit incoming authentication forwarding. PgKit
does not guess hostnames or environment variables.

Share the PostGraphile runtime across requests; scope server Apollo clients and
caches to requests through the upstream integration. RSCs cannot deliver
cookie-writing auth mutations; use a Route Handler or another host with a writable
response adapter. PgKit does not own hydration or Next fetch caching.

See [PostGraphile direct execution](https://postgraphile.org/postgraphile/5/usage-schema/)
and [Apollo's Next integration](https://www.apollographql.com/docs/react/integrations/nextjs).
