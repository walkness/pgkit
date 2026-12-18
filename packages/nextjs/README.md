# `@pgkit/nextjs`

PostGraphile 5 integration for Next.js App Router Route Handlers. Next owns the
HTTP process; this package starts no listener.

Requires Node.js 24 or later and peer dependencies Next.js `^16.3.4`,
PostGraphile `^5.1.5` and `@pgkit/core` from the same release. This is a pre-release
package; its public API may change before the first stable release.

It supports:

- GraphQL queries and mutations over HTTP
- streaming GraphQL responses such as `@defer` and `@stream`
- Ruru and its schema-watch server-sent event stream
- request context supplied by the application
- multiple response cookies, including `@pgkit/auth` cookies
- Next.js `output: "standalone"`

It deliberately does not support GraphQL subscriptions over WebSockets. That
requires access to the Node HTTP upgrade event and will be a separate,
opt-in custom-server integration.

## Setup

Create PostGraphile normally, extending the application preset with the Next.js
preset fragment. Then attach the Next.js Grafserv adapter through PostGraphile's
standard `createServ()` API:

```ts
// src/lib/graphql.ts
import { makeNextGrafserv, makeNextjsPreset } from "@pgkit/nextjs";
import { postgraphile } from "postgraphile";
import { makePgService } from "postgraphile/adaptors/pg";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";

const preset: GraphileConfig.Preset = {
  extends: [PostGraphileAmberPreset, makeNextjsPreset()],
  pgServices: [
    makePgService({
      connectionString: process.env.DATABASE_URL!,
      schemas: ["public"],
    }),
  ],
};

export const postgraphileInstance = postgraphile(preset);
export const graphql = postgraphileInstance.createServ(makeNextGrafserv());
```

Export the same bound handler from three visible App Router routes:

```ts
// src/app/api/graphql/route.ts
import { graphql } from "@/lib/graphql";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = graphql.handleRequest;
export const POST = graphql.handleRequest;
```

```ts
// src/app/api/graphql/events/route.ts
import { graphql } from "@/lib/graphql";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = graphql.handleRequest;
```

```ts
// src/app/api/graphql/ruru-static/[...path]/route.ts
import { graphql } from "@/lib/graphql";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = graphql.handleRequest;
```

By default the paths are `/api/graphql`, `/api/graphql/events`, and
`/api/graphql/ruru-static/`. Ruru and schema watching default to development
only. GraphQL over GET and WebSockets default to off.

The preset fragment is optional if the application already configures equivalent
Grafserv and Ruru settings. It does not wrap or instantiate PostGraphile. Keep
the configured paths aligned with the actual App Router files. This adapter is
for the Node.js runtime, not Next's Edge runtime or a static export.

### Preset options

| Option            | Default                      | Behavior                                         |
| ----------------- | ---------------------------- | ------------------------------------------------ |
| `graphqlPath`     | `/api/graphql`               | GraphQL endpoint and Ruru page path.             |
| `eventStreamPath` | `<graphqlPath>/events`       | Schema-change SSE endpoint.                      |
| `ruruStaticPath`  | `<graphqlPath>/ruru-static/` | Ruru asset prefix.                               |
| `ruru`            | `NODE_ENV === "development"` | Serve the Ruru explorer.                         |
| `schemaWatch`     | The resolved `ruru` setting  | Watch the schema and serve change notifications. |
| `graphqlOverGET`  | `false`                      | Allow GraphQL queries over GET.                  |

Paths must begin with `/` and contain no query or fragment. Trailing slashes are
removed from endpoint paths; the asset prefix retains one. The fragment sets
`websockets: false`. Application overrides follow normal Graphile preset
composition; enabling WebSockets does not give Route Handlers an upgrade hook.

The schema-watch SSE endpoint is for Ruru refresh notifications, not GraphQL
subscriptions. Incremental GraphQL responses are separate HTTP response streams.

Set paths explicitly in the preset fragment when the files use another route:

```ts
makeNextjsPreset({
  graphqlPath: "/graphql",
  eventStreamPath: "/graphql/events",
  ruruStaticPath: "/graphql/ruru-static/",
});
```

## Request context and response adapter

When creating the adapter, pass `requestContext` for application-specific request
state. This replaces the `createServ()` call in the setup example, not a second
attachment to the same PostGraphile instance:

```ts
declare global {
  namespace Grafast {
    interface RequestContext {
      traceId: string | null;
    }
  }
}

const graphql = postgraphileInstance.createServ(
  makeNextGrafserv({
    requestContext(request) {
      return { traceId: request.headers.get("x-trace-id") };
    },
  }),
);
```

Grafserv middleware can access the original `Request` through
`requestContext.pgKitNextjs.request`. The framework-neutral response interface
from `@pgkit/core` is attached separately as `requestContext.pgKitResponse`:

```ts
const { request } = requestContext.pgKitNextjs;
const response = requestContext.pgKitResponse;
response.setHeader("x-trace-id", request.headers.get("x-trace-id") ?? "unknown");
response.appendHeader("vary", "cookie");
response.appendCookie("session=abc; Path=/; HttpOnly");
```

Each request gets a fresh `NextResponseAdapter`, even if the application's
context factory supplies `pgKitResponse`. It records ordered header changes and
applies them to Grafserv's final headers when constructing the Web `Response`.
Multiple cookies remain separate. The adapter becomes `committed` at that point;
later writes throw, including writes after a streaming response begins.

`@pgkit/auth` consumes this shared interface automatically. Extend the preset
with `auth.postgraphile.preset`; no cookie callback or Next-specific auth options
are needed. Auth never inspects `pgKitNextjs` or imports Next.js.

The factory may return context synchronously or asynchronously. It augments the
existing Grafast request context rather than replacing it. NextGrafserv owns
`pgKitNextjs` and `pgKitResponse`; application values for those keys are replaced.

For lower-level use, `processWebRequest()` returns `{ result, responseAdapter }`
without committing headers. `grafservResultToResponse()` applies and commits the
adapter. That path requires the caller to supply the request signal and a stream
registration callback for cancellation and shutdown cleanup. Prefer
`handleRequest` for ordinary routes; it wires both automatically.

## Lifetime and development reloads

The application owns the PostGraphile instance. Calling
`postgraphileInstance.release()` closes Grafserv, active response streams,
schema watching, and database resources.

Creating PostGraphile at module scope starts schema work when that module is
evaluated. If development reloads create duplicate watched runtimes, keep the
complete application-owned runtime on `globalThis`:

```ts
function createGraphqlRuntime() {
  const postgraphileInstance = postgraphile(preset);
  const grafserv = postgraphileInstance.createServ(makeNextGrafserv());
  return { postgraphile: postgraphileInstance, grafserv };
}

type GraphqlRuntime = ReturnType<typeof createGraphqlRuntime>;

const globalForGraphql = globalThis as typeof globalThis & {
  pgkitGraphql?: GraphqlRuntime;
};

export const graphqlRuntime = (globalForGraphql.pgkitGraphql ??= createGraphqlRuntime());
export const graphql = graphqlRuntime.grafserv;
```

Cache the pair rather than only the PostGraphile instance: PostGraphile permits
one `createServ()` call per instance. The package does not maintain a hidden
process-wide registry or install shutdown hooks.

If the application needs request-time initialization rather than module-time
schema work, place runtime construction in an application-owned lazy accessor.
All consumers should share that same runtime. This package does not choose the
application's initialization or shutdown policy.

## Public API and source layout

- `makeNextjsPreset()` and `NextjsPresetOptions`: `preset.ts`.
- `makeNextGrafserv()`, `NextGrafserv`, and context/options types: `grafserv.ts`.
- `webRequestDigest()` and `grafservResultToResponse()`: `http.ts`.
- `NextResponseAdapter`: `response.ts`, implementing Core's shared contract.
- Stream lifecycle and the `RegisterResponseStream` type: `stream.ts`.
- `index.ts` contains only public exports.

Tests live beside their implementation. From the repository root, use FNM to
select the project's Node.js version, then run
`npm test -- packages/nextjs/src` and `npm run typecheck`.

## Future custom-server mode

A future opt-in entrypoint will attach Grafserv to a Node HTTP server and route
WebSocket upgrade events for `graphql-transport-ws` subscriptions. That mode
will be intended for self-hosted Node and container deployments. It will not
compose directly with Next's generated `output: "standalone"` server.

The Route Handler integration remains the default: applications choose the
standard Next standalone deployment path or the future custom-server WebSocket
path explicitly.
