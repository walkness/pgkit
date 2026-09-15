import { username } from "better-auth/plugins";
import { beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { createManagedPgKitAuth } from "./managed.js";

function assertManagedAuthTypes(): void {
  const managed = createManagedPgKitAuth({
    database: "postgres://example.test/app",
    betterAuth: { plugins: [username()] },
  });

  expectTypeOf(managed.auth.api.signInUsername).toBeFunction();
  expectTypeOf(managed.auth.api.isUsernameAvailable).toBeFunction();

  createManagedPgKitAuth({
    database: "postgres://example.test/app",
    betterAuth: {
      // @ts-expect-error PgKit owns the managed Better Auth database.
      database: "postgres://example.test/nested",
    },
  });
}

void assertManagedAuthTypes;

const mocks = vi.hoisted(() => ({
  configurePool: vi.fn(),
  endPool: vi.fn(async () => undefined),
  createAuth: vi.fn(() => ({ api: {}, handler: async () => new Response() })),
}));

vi.mock("better-auth", () => ({ betterAuth: mocks.createAuth }));
vi.mock("pg", () => ({
  Pool: class {
    end = mocks.endPool;

    constructor(config: unknown) {
      mocks.configurePool(config);
    }
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("managed Better Auth lifecycle", () => {
  it("initializes Better Auth and the preset only on first access", async () => {
    const managed = createManagedPgKitAuth({
      database: "postgres://example.test/app",
      betterAuth: { secret: "test-secret-that-is-at-least-32-characters" },
    });

    expect(mocks.createAuth).not.toHaveBeenCalled();
    expect(managed.integration.migrations).toBeDefined();
    expect(mocks.createAuth).not.toHaveBeenCalled();

    expect(managed.auth).toBe(managed.auth);
    expect(managed.handler).toBe(managed.auth.handler);
    expect(managed.postgraphile).toBe(managed.postgraphile);
    expect(mocks.createAuth).toHaveBeenCalledOnce();

    await managed.close();
  });

  it("preserves native options while supplying the schema pool and UUID IDs", async () => {
    const managed = createManagedPgKitAuth({
      database: {
        connectionString: "postgres://example.test/app",
        options: "-c statement_timeout=1000",
      },
      schema: "app_identity",
      betterAuth: {
        secret: "test-secret-that-is-at-least-32-characters",
        emailAndPassword: { enabled: true },
        advanced: { database: { generateId: "serial" } },
        user: { additionalFields: { nickname: { type: "string", required: false } } },
      },
    });

    void managed.auth;

    expect(mocks.configurePool).toHaveBeenCalledWith({
      host: "example.test",
      user: "",
      password: "",
      database: "app",
      options: "-c statement_timeout=1000 -c search_path=app_identity,public",
    });
    expect(mocks.createAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        database: expect.any(Object),
        emailAndPassword: { enabled: true },
        advanced: { database: { generateId: "uuid" } },
        user: { additionalFields: { nickname: { type: "string", required: false } } },
      }),
    );

    await managed.close();
  });

  it.each([
    "postgres://example.test:5433/app?options=-c%20statement_timeout%3D1000%20-c%20search_path%3Dpublic",
    {
      connectionString:
        "postgres://example.test:5433/app?options=-c%20statement_timeout%3D1000%20-c%20search_path%3Dpublic",
      options: "-c statement_timeout=2000",
      max: 5,
    },
  ])("keeps the managed schema with URL-supplied options (%j)", async (database) => {
    const managed = createManagedPgKitAuth({ database, schema: "app_identity", betterAuth: {} });
    const config = mocks.configurePool.mock.calls[0]![0] as import("pg").PoolConfig;
    const { Client } = await vi.importActual<typeof import("pg")>("pg");

    // Inspect the real driver's effective settings, without opening a connection.
    expect(new Client(config)).toMatchObject({
      connectionParameters: {
        host: "example.test",
        port: 5433,
        database: "app",
        options:
          "-c statement_timeout=1000 -c search_path=public -c search_path=app_identity,public",
      },
    });
    if (typeof database !== "string") {
      expect(config.max).toBe(5);
      expect(database.options).toBe("-c statement_timeout=2000");
    }
    await managed.close();
  });

  it("keeps pool options without a connection URL", async () => {
    const managed = createManagedPgKitAuth({
      database: { host: "example.test", database: "app", options: "-c statement_timeout=1000" },
      betterAuth: {},
    });
    expect(mocks.configurePool).toHaveBeenCalledWith({
      host: "example.test",
      database: "app",
      options: "-c statement_timeout=1000 -c search_path=pgkit_auth,public",
    });
    await managed.close();
  });

  it("shares one shutdown promise between close and Core release", async () => {
    const managed = createManagedPgKitAuth({
      database: "postgres://example.test/app",
      betterAuth: {},
    });

    const closed = managed.close();

    expect(managed.close()).toBe(closed);
    expect(managed.integration.release?.()).toBe(closed);
    await closed;
    expect(mocks.endPool).toHaveBeenCalledOnce();
  });

  it.each(["", "MixedCase", "schema.with.dot", 'unsafe"name', "x".repeat(64)])(
    "rejects invalid schema %j before allocating a pool",
    (schema) => {
      expect(() =>
        createManagedPgKitAuth({
          database: "postgres://example.test/app",
          schema,
          betterAuth: {},
        }),
      ).toThrow("Invalid Better Auth schema");

      expect(mocks.configurePool).not.toHaveBeenCalled();
    },
  );
});
