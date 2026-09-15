# Next.js integration

PgKit's default Next.js integration uses App Router Route Handlers and Web
`Request`/`Response` objects. It runs PostGraphile in the Next.js process but
does not replace Next's HTTP server.

This choice preserves standard Next.js deployment, including
`output: "standalone"`, while supporting ordinary GraphQL HTTP requests,
incremental response streams, Ruru, and Ruru's schema-watch SSE connection.

WebSocket GraphQL subscriptions are intentionally outside the default
integration. Next Route Handlers do not provide the portable Node HTTP upgrade
hook that Grafserv's WebSocket server requires.

## Request and response boundary

Grafast retains ownership of its request context. The Next.js adapter attaches
the original Web request at `pgKitNextjs.request` and a request-scoped
`PgKitResponseAdapter` at `pgKitResponse`. Core defines the latter interface;
Next.js implements it and Auth consumes it without a Next.js dependency.

Header replacement, header appending, and separate cookie appending share this
one adapter. Next.js applies ordered changes when constructing the final
response and rejects writes after commitment. Grafserv still owns the response
status and body. Direct execution can omit the adapter for reads; auth mutations
require a writable response before any auth-side changes.

## Future path

PgKit may add a second, explicit custom-server entrypoint. It would let the
application attach both Next and Grafserv to one Node HTTP server, including
WebSocket upgrade routing and graceful shutdown. Choosing it would mean owning
that server entrypoint and giving up direct use of Next's generated standalone
server artifact.

The two modes will remain explicit rather than conditionally changing runtime
behavior:

- Route Handlers: standard Next server and standalone output; no WebSockets.
- Custom server: WebSocket subscriptions; no generated standalone server.

GraphQL subscriptions over SSE could eventually reduce this tradeoff, but
PostGraphile does not currently provide that transport. Ruru's event stream is
only a schema-change notification channel, not a GraphQL subscription channel.

See [`@pgkit/nextjs`](../packages/nextjs/README.md) for the implemented Route
Handler API.
