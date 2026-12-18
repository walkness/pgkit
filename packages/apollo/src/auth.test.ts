import type { PgKitResponseAdapter } from "@pgkit/core";
import { ApolloClient, InMemoryCache } from "@apollo/client";
import { postgraphile } from "postgraphile";
import { context, lambda } from "postgraphile/grafast";
import { parse } from "postgraphile/graphql";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { extendSchema } from "postgraphile/utils";
import { describe, expect, it, vi } from "vitest";
import { createPgKitAuthPostGraphile } from "../../auth/src/postgraphile.js";
import {
  createPostGraphileExecutor,
  createPostGraphileRequestContext,
  PostGraphileDirectLink,
} from "./server.js";

function fixture() {
  const user = {
    id: "user-one",
    name: "Ada",
    email: "ada@example.test",
    emailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    image: null,
  };
  const session = {
    user,
    session: {
      id: "session-one",
      userId: user.id,
      token: "token",
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  };
  const cookies = new Headers({ "set-cookie": "session=; Path=/; Max-Age=0" });
  const auth = {
    api: {
      getSession: vi.fn(async ({ headers }: { headers: Headers }) => ({
        headers: new Headers(),
        response: headers.get("cookie") === "session=one" ? session : null,
      })),
      signOut: vi.fn(async () => ({ headers: cookies, response: { success: true } })),
    },
  };
  const integration = createPgKitAuthPostGraphile(
    auth as unknown as Parameters<typeof createPgKitAuthPostGraphile>[0],
    { anonymousRole: "visitor", authenticatedRole: "member" },
  );
  const instance = postgraphile({
    extends: [PostGraphileAmberPreset, integration.preset],
    plugins: [
      extendSchema(
        {
          typeDefs: "extend type Query { identitySetting: String roleSetting: String }",
          objects: {
            Query: {
              plans: {
                identitySetting() {
                  return lambda(
                    context(),
                    (ctx) => ctx.pgSettings?.["pgkit.user_id"] ?? null,
                    true,
                  );
                },
                roleSetting() {
                  return lambda(context(), (ctx) => ctx.pgSettings?.role ?? null, true);
                },
              },
            },
          },
        },
        "PgKitApolloAuthFixture",
      ),
    ],
  });
  return { instance, auth };
}

describe("Apollo and PgKit auth composition", () => {
  it("uses host cookies and auth hooks for identity settings, with separate client caches", async () => {
    const { instance } = fixture();
    const execute = createPostGraphileExecutor({ postgraphile: instance });
    const clients = ["session=one", ""].map(
      (cookie) =>
        new ApolloClient({
          cache: new InMemoryCache(),
          link: new PostGraphileDirectLink({
            execute,
            requestContext: () =>
              createPostGraphileRequestContext(
                new Request("https://app.example/graphql", { headers: { cookie } }),
              ),
          }),
        }),
    );
    try {
      const query = parse("{ pgKitSession { user { id } } identitySetting roleSetting }");
      const results = await Promise.all(
        clients.map((client) =>
          client.query({ query, context: { pgSettings: { role: "superuser" } } }),
        ),
      );
      expect(results[0]?.data).toMatchObject({
        pgKitSession: { user: { id: "user-one" } },
        identitySetting: "user-one",
        roleSetting: "member",
      });
      expect(results[1]?.data).toMatchObject({
        pgKitSession: null,
        identitySetting: null,
        roleSetting: "visitor",
      });
    } finally {
      clients.forEach((client) => client.stop());
      await instance.release();
    }
  });

  it("rejects response-less auth mutations and delivers cookies through an explicit host adapter", async () => {
    const { instance, auth } = fixture();
    const execute = createPostGraphileExecutor({ postgraphile: instance });
    const request = new Request("https://app.example/graphql", {
      headers: { cookie: "session=one" },
    });
    const document = parse(
      "mutation { pgKitSignOut { success query { identitySetting roleSetting } } }",
    );
    try {
      const rejected = await execute({
        document,
        requestContext: createPostGraphileRequestContext(request),
      });
      expect(rejected.errors?.[0]?.message).toBe(
        "Authentication mutations require a PgKit response adapter.",
      );
      expect(auth.api.signOut).not.toHaveBeenCalled();
      const response: PgKitResponseAdapter = {
        committed: false,
        setHeader: vi.fn(),
        appendHeader: vi.fn(),
        appendCookie: vi.fn(),
      };
      const result = await execute({
        document,
        requestContext: createPostGraphileRequestContext(request, { pgKitResponse: response }),
      });
      expect(result).toMatchObject({
        data: {
          pgKitSignOut: { success: true, query: { identitySetting: null, roleSetting: "visitor" } },
        },
      });
      expect(response.appendCookie).toHaveBeenCalledWith("session=; Path=/; Max-Age=0");
    } finally {
      await instance.release();
    }
  });
});
