import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { generateMigrations, migrate } from "@pgkit/core";
import { createManagedPgKitAuth } from "./index.js";

const databaseUrl = process.env.PGKIT_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;
const schemas: string[] = [];
const releaseResources: Array<() => Promise<void>> = [];

afterEach(async () => {
  try {
    await Promise.all(releaseResources.splice(0).map((release) => release()));
  } finally {
    if (databaseUrl && schemas.length > 0) {
      const pool = new Pool({ connectionString: databaseUrl });

      try {
        for (const schema of schemas.splice(0)) {
          await pool.query(`drop schema if exists "${schema}" cascade`);
        }
      } finally {
        await pool.end();
      }
    }
  }
});

function fixture(database: string = databaseUrl!) {
  const schema = `pgkit_test_${randomUUID().replaceAll("-", "")}`;
  const inspection = new Pool({ connectionString: databaseUrl });
  const options = {
    database,
    schema,
    betterAuth: {
      secret: "test-secret-that-is-at-least-32-characters",
      emailAndPassword: { enabled: true },
    },
  } as const;
  const managed = createManagedPgKitAuth(options);

  schemas.push(schema);
  releaseResources.push(
    () => inspection.end(),
    () => managed.close(),
  );

  function withNickname() {
    const changed = createManagedPgKitAuth({
      ...options,
      betterAuth: {
        ...options.betterAuth,
        user: { additionalFields: { nickname: { type: "string", required: false } } },
      },
    });
    releaseResources.push(() => changed.close());
    return changed;
  }

  return { schema, inspection, managed, withNickname };
}

describeWithPostgres("managed Better Auth migrations", () => {
  it("uses the managed identity schema when the connection URL includes options", async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set(
      "options",
      [url.searchParams.get("options"), "-c statement_timeout=1000 -c search_path=public"]
        .filter(Boolean)
        .join(" "),
    );
    const { schema, inspection, managed } = fixture(url.href);
    await migrate({ migrations: { providers: [managed.integration] } });

    const response = await managed.auth.api.signUpEmail({
      body: { name: "Ada", email: "ada@example.test", password: "password123" },
    });

    const users = await inspection.query<{ id: string }>(`select id from "${schema}"."user"`);
    expect(users.rows).toEqual([{ id: response.user.id }]);
  });

  it("generates without persistent writes and migrates real UUID identity tables", async () => {
    const { schema, inspection, managed } = fixture();
    const config = { migrations: { providers: [managed.integration] } };
    const generated = await generateMigrations(config);

    expect(generated.sql).toContain(`create schema if not exists "${schema}"`);
    expect(generated.sql).toContain('create table "user"');
    expect(generated.sql).toContain("uuid");
    expect(generated.sql).toContain("begin;");
    expect(generated.sql).toContain("select pg_advisory_xact_lock");
    expect(generated.sql).toContain("commit;");

    const absentSchema = await inspection.query(
      "select 1 from information_schema.schemata where schema_name = $1",
      [schema],
    );
    expect(absentSchema.rowCount).toBe(0);

    await migrate(config);

    const tables = await inspection.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = $1 order by table_name",
      [schema],
    );
    expect(tables.rows.map(({ table_name }) => table_name)).toEqual([
      "account",
      "session",
      "user",
      "verification",
    ]);
    expect((await migrate(config)).providers[0]?.applied).toBe(false);
  });

  it("follows configuration changes and recognizes externally applied generated SQL", async () => {
    const { managed, inspection, withNickname } = fixture();
    await migrate({ migrations: { providers: [managed.integration] } });
    const changed = withNickname();
    const config = { migrations: { providers: [changed.integration] } };
    const generated = await generateMigrations(config);

    expect(generated.sql).toContain('add column "nickname"');

    const client = await inspection.connect();
    try {
      await client.query(generated.sql);
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }

    expect((await generateMigrations(config)).sql).toBe("");
    expect((await migrate(config)).providers[0]?.applied).toBe(false);
  });

  it("fails instead of rediscovering a different schema after a direct plan was created", async () => {
    const { schema, managed, inspection, withNickname } = fixture();
    await migrate({ migrations: { providers: [managed.integration] } });
    const changed = withNickname();
    const plan = await changed.integration.migrations!.plan({
      command: "migrate",
      cwd: process.cwd(),
    });
    let applyStarted = false;

    try {
      await inspection.query(`alter table "${schema}"."user" add column "nickname" text`);
      applyStarted = true;
      await expect(plan.apply()).rejects.toThrow(/nickname|already exists/i);
    } finally {
      if (!applyStarted) await plan.discard?.();
    }
  });
});
