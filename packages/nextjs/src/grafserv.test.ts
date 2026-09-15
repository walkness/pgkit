import { buildSchema } from "postgraphile/graphql";
import { describe, expect, it } from "vitest";

import { NextGrafserv } from "./grafserv.js";
import { NextResponseAdapter } from "./response.js";

declare global {
  namespace Grafast {
    interface RequestContext {
      traceId: string | null;
    }
  }
}

describe("NextGrafserv", () => {
  it("executes GraphQL through a Web Request and Response", async () => {
    const server = new NextGrafserv({
      schema: buildSchema("type Query { greeting: String }"),
      preset: {
        grafserv: {
          graphqlPath: "/api/graphql",
          graphiql: false,
          websockets: false,
        },
      },
    });
    await server.ready();
    const { handleRequest } = server;
    const response = await handleRequest(
      new Request("https://example.test/api/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "query { __typename }" }),
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: { __typename: "Query" },
    });
    await server.release();
  });

  it("makes the request and response adapter available to middleware", async () => {
    let observedRequest: Request | undefined;
    const server = new NextGrafserv(
      {
        schema: buildSchema("type Query { greeting: String }"),
        preset: { grafserv: { graphqlPath: "/api/graphql", graphiql: false } },
      },
      {
        requestContext(request) {
          observedRequest = request;
          return {};
        },
      },
    );
    const request = new Request("https://example.test/not-found");
    const processed = await server.processWebRequest(request);

    expect(observedRequest).toBe(request);
    expect(processed.result).toBeNull();
    processed.responseAdapter.appendCookie("session=abc; Path=/");
    await server.release();
  });

  it("isolates concurrent response adapters and preserves application context", async () => {
    const observed: NextResponseAdapter[] = [];
    const suppliedResponse = new NextResponseAdapter();
    const plugin: GraphileConfig.Plugin = {
      name: "ResponseIsolationTestPlugin",
      version: "0.0.0",
      grafserv: {
        middleware: {
          async processRequest(next, { requestDigest }) {
            const ctx = requestDigest.requestContext;
            const response = ctx.pgKitResponse as NextResponseAdapter;
            if (!ctx.pgKitNextjs) throw new Error("Expected Next.js context");
            observed.push(response);
            expect(ctx.pgKitNextjs.request).toBeInstanceOf(Request);
            expect(response).not.toBe(suppliedResponse);
            response.appendCookie(`request=${ctx.pgKitNextjs.request.headers.get("x-id")}; Path=/`);
            response.setHeader("x-marker", String(ctx.traceId));
            await new Promise<void>((resolve) => setImmediate(resolve));
            return next();
          },
        },
      },
    };
    const server = new NextGrafserv(
      {
        schema: buildSchema("type Query { greeting: String }"),
        preset: {
          plugins: [plugin],
          grafserv: { graphqlPath: "/api/graphql", graphiql: false },
        },
      },
      {
        requestContext(request) {
          return {
            traceId: request.headers.get("x-id"),
            pgKitResponse: suppliedResponse,
          };
        },
      },
    );
    try {
      const responses = await Promise.all(
        ["one", "two"].map((id) =>
          server.handleRequest(
            new Request("https://example.test/not-found", {
              headers: { "x-id": id },
            }),
          ),
        ),
      );
      for (const [index, id] of ["one", "two"].entries()) {
        expect(responses[index]!.headers.getSetCookie()).toEqual([`request=${id}; Path=/`]);
        expect(responses[index]!.headers.get("x-marker")).toBe(id);
      }
      expect(observed[0]).not.toBe(observed[1]);
      expect(observed.every((response) => response.committed)).toBe(true);
      expect(suppliedResponse.committed).toBe(false);
    } finally {
      await server.release();
    }
  });

  it("streams schema-watch events over SSE", async () => {
    const server = new NextGrafserv({
      schema: buildSchema("type Query { greeting: String }"),
      preset: {
        plugins: [
          {
            name: "StreamResponseTestPlugin",
            version: "0.0.0",
            grafserv: {
              middleware: {
                processRequest(next, { requestDigest }) {
                  const response = requestDigest.requestContext.pgKitResponse;
                  if (!response) throw new Error("Expected a response adapter");
                  response.appendHeader("x-stream", "ready");
                  response.appendCookie("stream=one; Path=/");
                  return next();
                },
              },
            },
          },
        ],
        grafserv: {
          eventStreamPath: "/api/graphql/events",
          graphqlPath: "/api/graphql",
          graphiql: true,
          watch: true,
          websockets: false,
        },
      },
    });
    const response = await server.handleRequest(
      new Request("https://example.test/api/graphql/events"),
    );
    const reader = response.body!.getReader();
    const opened = await reader.read();
    const nextChunk = reader.read();
    await new Promise<void>((resolve) => setImmediate(resolve));

    server.setSchema(buildSchema("type Query { farewell: String }"));

    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("x-stream")).toBe("ready");
    expect(response.headers.getSetCookie()).toEqual(["stream=one; Path=/"]);
    expect(new TextDecoder().decode(opened.value)).toContain("event: open");
    expect(new TextDecoder().decode((await nextChunk).value)).toContain(
      "event: change\ndata: schema",
    );
    const closed = reader.read();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await server.release();
    await expect(closed).resolves.toMatchObject({ done: true });
  });
});
