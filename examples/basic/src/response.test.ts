import { createServer } from "node:http";
import type { PgKitResponseAdapter } from "@pgkit/core";
import { createPgKitAuthPostGraphile } from "@pgkit/auth";
import { postgraphile } from "postgraphile";
import { grafserv } from "postgraphile/grafserv/node";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { describe, expect, it, vi } from "vitest";
import { nodeResponsePlugin } from "./response.js";

describe("Node HTTP response adapter", () => {
  it("delivers multiple auth cookies and rejects writes after sending headers", async () => {
    const cookies = [
      "session=one; Path=/; HttpOnly; SameSite=Lax",
      "cache=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/",
    ];
    const headers = new Headers();
    for (const cookie of cookies) headers.append("set-cookie", cookie);
    const auth = createPgKitAuthPostGraphile({
      api: {
        getSession: vi.fn(async () => ({ headers: new Headers(), response: null })),
        signOut: vi.fn(async () => ({ headers, response: { success: true } })),
      },
    } as unknown as Parameters<typeof createPgKitAuthPostGraphile>[0]);
    let observed: PgKitResponseAdapter | undefined;
    const instance = postgraphile({
      extends: [PostGraphileAmberPreset, auth.preset],
      plugins: [nodeResponsePlugin],
      grafast: {
        context(ctx) {
          observed = ctx.pgKitResponse;
          return {};
        },
      },
      grafserv: { graphqlPath: "/graphql", graphiql: false },
    });
    const server = createServer();
    try {
      await instance.createServ(grafserv).addTo(server);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
      const response = await fetch(`http://127.0.0.1:${address.port}/graphql`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "mutation { pgKitSignOut { success } }" }),
      });
      expect(await response.json()).toEqual({ data: { pgKitSignOut: { success: true } } });
      expect(response.headers.getSetCookie()).toEqual(cookies);
      expect(observed?.committed).toBe(true);
      if (!observed) throw new Error("Expected a response adapter");
      const adapter = observed;
      expect(() => adapter.setHeader("x-test", "late")).toThrow();
      expect(() => adapter.appendHeader("x-test", "late")).toThrow();
      expect(() => adapter.appendCookie("session=late")).toThrow();
    } finally {
      if (server.listening) {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
      await instance.release();
    }
  });
});
