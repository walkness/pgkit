import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Pool } from "pg";
import { postgraphile, type PostGraphileInstance } from "postgraphile";
import { makePgService } from "postgraphile/adaptors/pg";
import { grafserv } from "postgraphile/grafserv/node";
import { context, lambda } from "postgraphile/grafast";
import { parse } from "postgraphile/graphql";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { extendSchema } from "postgraphile/utils";
import { migrate } from "@pgkit/core";
import { createManagedPgKitAuth } from "./index.js";
import { nodeResponsePlugin } from "../../../examples/basic/src/response.js";
import {
  createPostGraphileExecutor,
  createPostGraphileRequestContext,
  getPostGraphileCacheMetadata,
  PgKitApolloPreset,
} from "../../apollo/src/server.js";

declare global {
  namespace Grafast {
    interface Context {
      applicationMarker: string;
    }
  }
}

const databaseUrl = process.env.PGKIT_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

async function stopServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

describeWithPostgres("PostGraphile auth", () => {
  it("handles email/password sessions, cookies, nested queries, and RLS", async () => {
    const suffix = randomUUID().replaceAll("-", "");
    const authSchema = `pgkit_auth_${suffix}`;
    const appSchema = `pgkit_app_${suffix}`;
    const role = `pgkit_user_${suffix}`;
    const pool = new Pool({ connectionString: databaseUrl });
    const managed = createManagedPgKitAuth({
      database: databaseUrl!,
      schema: authSchema,
      betterAuth: {
        baseURL: "http://127.0.0.1",
        secret: "test-secret-that-is-at-least-32-characters",
        emailAndPassword: { enabled: true },
        session: { expiresIn: 60, updateAge: 0 },
      },
      postgraphile: {
        anonymousRole: role,
        authenticatedRole: role,
      },
    });
    let instance: PostGraphileInstance | undefined;
    let server: Server | undefined;

    try {
      // Each test owns its role and schemas, so parallel runs share no fixtures.
      await pool.query(`create role "${role}" nologin`);
      await pool.query(`grant "${role}" to current_user`);
      await pool.query(`create schema "${appSchema}"`);
      await pool.query(`grant usage on schema "${appSchema}" to "${role}"`);
      await pool.query(`create table "${appSchema}".visible (id integer primary key)`);
      await pool.query(`insert into "${appSchema}".visible values (1)`);
      await pool.query(`alter table "${appSchema}".visible enable row level security`);
      await pool.query(`grant select on "${appSchema}".visible to "${role}"`);
      await pool.query(`
        create policy authenticated_only on "${appSchema}".visible
        for select to "${role}"
        using (nullif(current_setting('pgkit.user_id', true), '') is not null)
      `);
      await migrate({ migrations: { providers: [managed.integration] } });

      const applicationContextPlugin = extendSchema(
        {
          typeDefs: "extend type Query { applicationContextMarker: String! }",
          objects: {
            Query: {
              plans: {
                applicationContextMarker() {
                  return lambda(
                    context(),
                    (value) =>
                      (value as Grafast.Context & { applicationMarker: string }).applicationMarker,
                    true,
                  );
                },
              },
            },
          },
        },
        "PgKitAuthApplicationContextTestPlugin",
      );

      instance = postgraphile({
        extends: [PostGraphileAmberPreset, managed.postgraphile.preset, PgKitApolloPreset],
        plugins: [applicationContextPlugin, nodeResponsePlugin],
        grafast: { context: () => ({ applicationMarker: "preserved" }) },
        pgServices: [makePgService({ connectionString: databaseUrl!, schemas: [appSchema] })],
        grafserv: { graphqlPath: "/graphql" },
      });
      const httpServer = createServer();
      server = httpServer;
      await instance.createServ(grafserv).addTo(httpServer);
      await new Promise<void>((resolve, reject) => {
        httpServer.once("error", reject);
        httpServer.listen(0, "127.0.0.1", () => {
          httpServer.off("error", reject);
          resolve();
        });
      });
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
      const endpoint = `http://127.0.0.1:${address.port}/graphql`;
      const executeDirect = createPostGraphileExecutor({ postgraphile: instance });
      const metadata = getPostGraphileCacheMetadata(await instance.getSchema());
      expect(metadata.node).toMatchObject({
        idField: "id",
        types: expect.arrayContaining(["Visible"]),
      });
      expect(metadata.connections.Query?.allVisibles).toContain("condition");
      const graphql = (
        query: string,
        variables?: Record<string, unknown>,
        cookie?: string,
      ): Promise<Response> =>
        fetch(endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(cookie ? { cookie } : {}),
          },
          body: JSON.stringify({ query, variables }),
        });

      const anonymousResponse = await graphql("{ allVisibles { nodes { id } } }");
      const anonymousBody = (await anonymousResponse.json()) as {
        data: { allVisibles: { nodes: unknown[] } };
      };
      expect(anonymousBody.data.allVisibles.nodes).toEqual([]);
      expect(
        await executeDirect({ document: parse("{ allVisibles { nodes { id } } }") }),
      ).toMatchObject(anonymousBody);

      const email = `ada-${suffix}@example.com`;
      const password = "correct horse battery staple";
      const response = await graphql(
        `
          mutation SignUp($input: PgKitSignUpInput!) {
            pgKitSignUp(input: $input) {
              user {
                id
                email
              }
              query {
                pgKitSession {
                  user {
                    id
                    email
                  }
                }
                allVisibles {
                  nodes {
                    id
                  }
                }
                applicationContextMarker
              }
            }
          }
        `,
        {
          input: {
            name: "Ada",
            email,
            password,
          },
        },
      );
      const body = (await response.json()) as {
        data?: {
          pgKitSignUp?: {
            user: { id: string; email: string };
            query: {
              pgKitSession: { user: { id: string; email: string } };
              allVisibles: { nodes: Array<{ id: string }> };
              applicationContextMarker: string;
            };
          };
        };
        errors?: unknown[];
      };

      expect(response.status).toBe(200);
      expect(response.headers.get("set-cookie")).toContain("better-auth.session_token=");
      expect(body.errors).toBeUndefined();
      expect(body.data?.pgKitSignUp?.query.pgKitSession.user).toEqual(body.data?.pgKitSignUp?.user);
      expect(body.data?.pgKitSignUp?.query.allVisibles.nodes).toHaveLength(1);
      expect(body.data?.pgKitSignUp?.query.applicationContextMarker).toBe("preserved");

      const setCookie = response.headers.get("set-cookie");
      if (!setCookie) throw new Error("Expected a session cookie");
      const sessionCookie = setCookie.split(";", 1)[0]!;
      const directSession = await executeDirect({
        document: parse(
          "{ pgKitSession { user { email } } allVisibles { nodes { id } } applicationContextMarker }",
        ),
        requestContext: createPostGraphileRequestContext(
          new Request(endpoint, { headers: { cookie: sessionCookie } }),
        ),
      });
      expect(directSession).toMatchObject({
        data: {
          pgKitSession: { user: { email } },
          allVisibles: { nodes: [expect.anything()] },
          applicationContextMarker: "preserved",
        },
      });
      const sessionResponse = await graphql(
        "{ pgKitSession { user { email } } }",
        undefined,
        sessionCookie,
      );
      expect(await sessionResponse.json()).toMatchObject({
        data: { pgKitSession: { user: { email } } },
      });
      expect(sessionResponse.headers.getSetCookie()).toEqual(
        expect.arrayContaining([expect.stringMatching(/session_token=.*Max-Age=60/)]),
      );

      const signOutResponse = await graphql(
        `
          mutation {
            pgKitSignOut {
              success
              query {
                pgKitSession {
                  id
                }
                allVisibles {
                  nodes {
                    id
                  }
                }
              }
            }
          }
        `,
        undefined,
        sessionCookie,
      );
      expect(await signOutResponse.json()).toMatchObject({
        data: {
          pgKitSignOut: {
            success: true,
            query: { pgKitSession: null, allVisibles: { nodes: [] } },
          },
        },
      });

      const signInResponse = await graphql(
        `
          mutation SignIn($input: PgKitSignInInput!) {
            pgKitSignIn(input: $input) {
              user {
                email
              }
              query {
                pgKitSession {
                  user {
                    email
                  }
                }
              }
            }
          }
        `,
        { input: { email, password } },
      );
      expect(signInResponse.headers.get("set-cookie")).toContain("better-auth.session_token=");
      expect(await signInResponse.json()).toMatchObject({
        data: {
          pgKitSignIn: {
            user: { email },
            query: { pgKitSession: { user: { email } } },
          },
        },
      });
    } finally {
      if (server?.listening) await stopServer(server);
      if (instance) await instance.release();
      await managed.close();
      await pool.query(`drop schema if exists "${appSchema}" cascade`);
      await pool.query(`drop schema if exists "${authSchema}" cascade`);
      await pool.query(`drop role if exists "${role}"`);
      await pool.end();
    }
  });
});
