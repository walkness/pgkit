import { getMigrations } from "better-auth/db/migration";
import type { Pool } from "pg";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createBetterAuthMigrationProvider } from "./migrations.js";

vi.mock("better-auth/db/migration", () => ({ getMigrations: vi.fn() }));

const planner = vi.mocked(getMigrations);
const context = { command: "migrate", cwd: process.cwd() } as const;

beforeEach(() => {
  planner.mockReset();
});

function fixture(hasChanges = true, schemaExists = true) {
  const query = vi.fn(async (statement: string) => ({
    rows: statement.includes("information_schema.schemata") ? [{ exists: schemaExists }] : [],
  }));
  const client = { query, release: vi.fn() };
  const pool = { connect: vi.fn(async () => client) };
  const migration: Awaited<ReturnType<typeof getMigrations>> = {
    toBeCreated: [],
    toBeAdded: [],
    toBeAddedIndexes: [],
    unsafeChanges: [],
    schemaProblems: [],
    compileMigrations: vi.fn(async () => 'alter table "user" add column "nickname" text;'),
    runMigrations: vi.fn(async () => undefined),
  };

  if (hasChanges) {
    migration.toBeAdded.push({
      table: "user",
      fields: { nickname: { type: "string", required: false } },
      order: 1,
    });
  }

  planner.mockResolvedValue(migration);

  const provider = createBetterAuthMigrationProvider({
    pool: pool as unknown as Pool,
    schema: "app_identity",
    betterAuthOptions: {},
  });

  return { provider, migration, client, query };
}

describe("delegated migration plans", () => {
  it("rolls back generation and renders the same locking and transaction requirements", async () => {
    const { provider, migration, client, query } = fixture();
    const plan = await provider.plan({ ...context, command: "generate" });

    expect(planner).toHaveBeenCalledOnce();
    expect(planner.mock.calls[0]?.[1]).toEqual({ throwOnUnsafe: false });
    expect(query.mock.calls.at(-1)?.[0]).toBe("rollback");
    expect(client.release).toHaveBeenCalledOnce();
    expect(migration.runMigrations).not.toHaveBeenCalled();
    expect(plan.sql).toContain("begin;");
    expect(plan.sql).toContain("pg_advisory_xact_lock(hashtext('pgkit-auth:app_identity'))");
    expect(plan.sql).toContain('alter table "user" add column "nickname" text;');
    expect(plan.sql).toContain("commit;");
  });

  it("holds one transaction and applies the already-created Better Auth plan", async () => {
    const { provider, migration, client, query } = fixture();
    const plan = await provider.plan(context);

    expect(client.release).not.toHaveBeenCalled();
    expect(planner.mock.calls[0]?.[1]).toEqual({ throwOnUnsafe: true });
    expect(query.mock.calls[1]?.[0]).toContain("pg_advisory_xact_lock");

    await plan.apply();

    expect(planner).toHaveBeenCalledOnce();
    expect(migration.runMigrations).toHaveBeenCalledOnce();
    expect(query.mock.calls.at(-1)?.[0]).toBe("commit");
    expect(client.release).toHaveBeenCalledOnce();
    await expect(plan.apply()).rejects.toThrow("already settled");
  });

  it("rolls back discarded plans without applying them", async () => {
    const { provider, migration, client, query } = fixture();
    const plan = await provider.plan(context);

    await plan.discard?.();

    expect(migration.runMigrations).not.toHaveBeenCalled();
    expect(query.mock.calls.at(-1)?.[0]).toBe("rollback");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("releases no-op plans before returning them", async () => {
    const { provider, client } = fixture(false);
    const plan = await provider.plan(context);

    expect(plan.hasChanges).toBe(false);
    expect(plan.sql).toBe("");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("plans schema creation even when Better Auth has no table changes", async () => {
    const { provider, migration } = fixture(false, false);
    const plan = await provider.plan({ ...context, command: "generate" });

    expect(plan.hasChanges).toBe(true);
    expect(plan.sql).toContain('create schema if not exists "app_identity";');
    expect(migration.compileMigrations).not.toHaveBeenCalled();
  });

  it("rolls back a failed planner", async () => {
    const { provider, client, query } = fixture();
    const failure = new Error("planner refused the schema");
    planner.mockRejectedValueOnce(failure);

    await expect(provider.plan(context)).rejects.toThrow(failure);

    expect(query.mock.calls.at(-1)?.[0]).toBe("rollback");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rolls back a failed Better Auth migration runner", async () => {
    const { provider, migration, client, query } = fixture();
    const failure = new Error("migration failed");
    vi.mocked(migration.runMigrations).mockRejectedValueOnce(failure);
    const plan = await provider.plan(context);

    await expect(plan.apply()).rejects.toThrow(failure);

    expect(query.mock.calls.at(-1)?.[0]).toBe("rollback");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("cleans up a failed generated SQL transaction before releasing its client", async () => {
    const { provider, client, query } = fixture();
    const plan = await provider.plan({ ...context, command: "generate" });
    const failure = new Error("generated SQL failed");
    query.mockClear();
    client.release.mockClear();
    query.mockRejectedValueOnce(failure);

    await expect(plan.apply()).rejects.toThrow(failure);

    expect(query.mock.calls[0]?.[0]).toBe(plan.sql);
    expect(query.mock.calls[1]?.[0]).toBe("rollback");
    expect(client.release).toHaveBeenCalledWith(false);
  });

  it("discards the generated SQL client if rollback also fails", async () => {
    const { provider, client, query } = fixture();
    const plan = await provider.plan({ ...context, command: "generate" });
    const failure = new Error("connection lost");
    client.release.mockClear();
    query.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);

    await expect(plan.apply()).rejects.toThrow(failure);

    expect(client.release).toHaveBeenCalledWith(true);
  });
});
