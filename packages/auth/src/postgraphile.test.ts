import type { Auth, BetterAuthOptions } from "better-auth";
import type { PgKitResponseAdapter } from "@pgkit/core";
import { postgraphile } from "postgraphile";
import { execute, hookArgs } from "postgraphile/grafast";
import { parse } from "postgraphile/graphql";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { describe, expect, it, vi } from "vitest";
import { createPgKitAuthPostGraphile } from "./postgraphile.js";
import type { PgKitAuthPostGraphileOptions } from "./types.js";

function mockAuth() {
  const headers = new Headers();
  headers.append("set-cookie", "session=one; Path=/; HttpOnly; SameSite=Lax");
  headers.append("set-cookie", "cache=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/");
  return {
    api: {
      getSession: vi.fn(async () => ({ headers: new Headers(), response: null })),
      signUpEmail: vi.fn(),
      signInEmail: vi.fn(),
      signOut: vi.fn(async () => ({ headers, response: { success: true } })),
    },
  };
}

function mockResponse(committed = false): PgKitResponseAdapter {
  return {
    committed,
    setHeader: vi.fn(),
    appendHeader: vi.fn(),
    appendCookie: vi.fn(),
  };
}

async function run(
  query: string,
  auth: ReturnType<typeof mockAuth>,
  requestContext: Partial<Grafast.RequestContext> = {},
  options: PgKitAuthPostGraphileOptions = {},
) {
  const integration = createPgKitAuthPostGraphile(
    auth as unknown as Auth<BetterAuthOptions>,
    options,
  );
  const instance = postgraphile({ extends: [PostGraphileAmberPreset, integration.preset] });
  try {
    const { schema, resolvedPreset } = await instance.getSchemaResult();
    return await execute(
      await hookArgs({
        schema,
        resolvedPreset,
        document: parse(query),
        requestContext,
      }),
    );
  } finally {
    await instance.release();
  }
}

describe("Auth response protocol", () => {
  it("reads sessions without a response adapter", async () => {
    const auth = mockAuth();
    const result = await run("{ pgKitSession { id } }", auth);
    expect(result).toMatchObject({ data: { pgKitSession: null } });
    expect(auth.api.getSession).toHaveBeenCalledOnce();
    expect(auth.api.getSession).toHaveBeenCalledWith({
      headers: expect.any(Headers),
      query: { disableRefresh: true },
      returnHeaders: true,
    });
  });

  it("forwards session-read cookies during request preparation", async () => {
    const auth = mockAuth();
    const headers = new Headers();
    headers.append("set-cookie", "session=renewed; Path=/; HttpOnly; Max-Age=60");
    headers.append("set-cookie", "cache=fresh; Path=/; HttpOnly");
    auth.api.getSession.mockResolvedValue({ headers, response: null });
    const response = mockResponse();

    const result = await run("{ pgKitSession { id } }", auth, { pgKitResponse: response });

    expect(result).toMatchObject({ data: { pgKitSession: null } });
    expect(response.appendCookie).toHaveBeenNthCalledWith(1, headers.getSetCookie()[0]);
    expect(response.appendCookie).toHaveBeenNthCalledWith(2, headers.getSetCookie()[1]);
  });

  it.each([
    'pgKitSignUp(input: { name: "Ada", email: "ada@example.test", password: "password123" }) { user { id } }',
    'pgKitSignIn(input: { email: "ada@example.test", password: "password123" }) { user { id } }',
    "pgKitSignOut { success }",
  ])("rejects %s before calling Better Auth without a response adapter", async (field) => {
    const auth = mockAuth();
    const result = await run(`mutation { ${field} }`, auth);
    expect(result).toMatchObject({
      errors: [{ message: "Authentication mutations require a PgKit response adapter." }],
    });
    expect(auth.api.signUpEmail).not.toHaveBeenCalled();
    expect(auth.api.signInEmail).not.toHaveBeenCalled();
    expect(auth.api.signOut).not.toHaveBeenCalled();
  });

  it("rejects a committed response before calling Better Auth", async () => {
    const auth = mockAuth();
    const result = await run("mutation { pgKitSignOut { success } }", auth, {
      pgKitResponse: mockResponse(true),
    });
    expect(result).toMatchObject({
      errors: [{ message: "Authentication mutations require an uncommitted response." }],
    });
    expect(auth.api.signOut).not.toHaveBeenCalled();
  });

  it("writes each cookie through a framework-independent adapter", async () => {
    const auth = mockAuth();
    const response = mockResponse();
    const result = await run(
      "mutation { pgKitSignOut { success query { pgKitSession { id } } } }",
      auth,
      { pgKitResponse: response },
    );
    expect(result).toMatchObject({
      data: { pgKitSignOut: { success: true, query: { pgKitSession: null } } },
    });
    expect(response.appendCookie).toHaveBeenNthCalledWith(
      1,
      "session=one; Path=/; HttpOnly; SameSite=Lax",
    );
    expect(response.appendCookie).toHaveBeenNthCalledWith(
      2,
      "cache=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/",
    );
    expect(response.setHeader).not.toHaveBeenCalled();
    expect(response.appendHeader).not.toHaveBeenCalled();
  });

  it("runs a custom settings mapper on preparation and after logout", async () => {
    const auth = mockAuth();
    const mapSessionToPgSettings = vi.fn(() => ({ role: "app_guest", "app.tenant_id": "test" }));

    await run(
      "mutation { pgKitSignOut { success } }",
      auth,
      { pgKitResponse: mockResponse() },
      { mapSessionToPgSettings },
    );

    expect(mapSessionToPgSettings).toHaveBeenCalledTimes(2);
    expect(mapSessionToPgSettings).toHaveBeenNthCalledWith(1, null);
    expect(mapSessionToPgSettings).toHaveBeenNthCalledWith(2, null);
  });

  it("can disable GraphQL auth flows without removing session reads", async () => {
    const integration = createPgKitAuthPostGraphile(
      mockAuth() as unknown as Auth<BetterAuthOptions>,
      {
        graphqlAuthMutations: false,
      },
    );
    const instance = postgraphile({ extends: [PostGraphileAmberPreset, integration.preset] });

    try {
      const { schema } = await instance.getSchemaResult();
      expect(schema.getQueryType()?.getFields().pgKitSession).toBeDefined();
      expect(schema.getMutationType()?.getFields().pgKitSignIn).toBeUndefined();
      expect(schema.getMutationType()?.getFields().pgKitSignUp).toBeUndefined();
      expect(schema.getMutationType()?.getFields().pgKitSignOut).toBeUndefined();
      expect(schema.getType("PgKitSignInInput")).toBeUndefined();
      expect(schema.getQueryType()?.getFields().pgKitSession?.description).toBeTruthy();
    } finally {
      await instance.release();
    }
  });
});
