import type { BetterAuthOptions } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import type { Pool } from "pg";
import type { MigrationPlan, MigrationProvider } from "@pgkit/core";

/** Inputs for delegating schema planning to Better Auth's PostgreSQL planner. */
export interface BetterAuthMigrationProviderOptions {
  /** Existing pool. Its lifecycle remains the caller's responsibility. */
  readonly pool: Pool;

  /** Dedicated schema to inspect and migrate. Must be a lowercase PostgreSQL identifier. */
  readonly schema: string;

  /** Configured Better Auth options. The planner temporarily uses PgKit's transaction. */
  readonly betterAuthOptions: BetterAuthOptions;
}

interface InspectedPlan {
  readonly hasChanges: boolean;
  readonly betterAuthSql: string;
  readonly warnings: readonly string[];
  readonly migration: Awaited<ReturnType<typeof getMigrations>>;
}

/** Restrict interpolated schema identifiers to PostgreSQL's lowercase ASCII form. */
export function assertSchemaName(schema: string): void {
  if (schema.length > 63 || !/^[a-z_][a-z0-9_]*$/.test(schema)) {
    throw new Error(
      `Invalid Better Auth schema ${JSON.stringify(schema)}; use a lowercase PostgreSQL identifier`,
    );
  }
}

async function inspectSchema(
  transaction: Transaction<unknown>,
  options: BetterAuthMigrationProviderOptions,
  throwOnUnsafe: boolean,
): Promise<InspectedPlan> {
  const result = await sql<{ exists: boolean }>`
    select exists (
      select 1 from information_schema.schemata where schema_name = ${options.schema}
    ) as exists
  `.execute(transaction);
  const existed = result.rows[0]?.exists === true;

  // Better Auth discovers its target via search_path. Creating the schema in
  // this transaction lets it inspect a new schema; generation rolls it back.
  await sql.raw(`create schema if not exists "${options.schema}"`).execute(transaction);
  await sql.raw(`set local search_path to "${options.schema}", public`).execute(transaction);

  const migration = await getMigrations(
    {
      ...options.betterAuthOptions,
      database: { db: transaction, type: "postgres" },
    },
    { throwOnUnsafe },
  );
  const hasBetterAuthChanges =
    migration.toBeCreated.length > 0 ||
    migration.toBeAdded.length > 0 ||
    migration.toBeAddedIndexes.length > 0;

  let betterAuthSql = "";
  if (hasBetterAuthChanges) {
    betterAuthSql = await migration.compileMigrations();
  }

  return {
    hasChanges: !existed || hasBetterAuthChanges,
    betterAuthSql,
    warnings: [...migration.schemaProblems, ...migration.unsafeChanges],
    migration,
  };
}

function renderMigrationSql(schema: string, inspected: InspectedPlan): string {
  if (!inspected.hasChanges) return "";

  const statements = [
    "begin;",
    `select pg_advisory_xact_lock(hashtext('pgkit-auth:${schema}'));`,
    `create schema if not exists "${schema}";`,
  ];

  if (inspected.betterAuthSql) {
    statements.push(`set local search_path to "${schema}", public;`, inspected.betterAuthSql);
  }

  statements.push("commit;");
  return statements.join("\n\n");
}

/** Execute the rendered plan on one connection, cleaning up a failed SQL transaction. */
async function applyGeneratedSql(pool: Pool, renderedSql: string): Promise<void> {
  if (!renderedSql) return;

  const client = await pool.connect();
  let discardConnection = false;

  try {
    await client.query(renderedSql);
  } catch (error) {
    try {
      await client.query("rollback");
    } catch {
      // A disconnected or otherwise unusable client must not reenter the pool.
      discardConnection = true;
    }

    throw error;
  } finally {
    client.release(discardConnection);
  }
}

async function generatePlan(
  database: Kysely<unknown>,
  options: BetterAuthMigrationProviderOptions,
): Promise<MigrationPlan> {
  const transaction = await database.startTransaction().execute();
  let inspected: InspectedPlan;

  try {
    inspected = await inspectSchema(transaction, options, false);
  } finally {
    await transaction.rollback().execute();
  }

  const renderedSql = renderMigrationSql(options.schema, inspected);

  return {
    hasChanges: inspected.hasChanges,
    sql: renderedSql,
    warnings: inspected.warnings,
    apply: () => applyGeneratedSql(options.pool, renderedSql),
  };
}

async function migratePlan(
  database: Kysely<unknown>,
  options: BetterAuthMigrationProviderOptions,
): Promise<MigrationPlan> {
  const transaction = await database.startTransaction().execute();

  try {
    await sql`select pg_advisory_xact_lock(hashtext(${`pgkit-auth:${options.schema}`}))`.execute(
      transaction,
    );
    const inspected = await inspectSchema(transaction, options, true);

    if (!inspected.hasChanges) {
      await transaction.rollback().execute();
      return {
        hasChanges: false,
        sql: "",
        warnings: inspected.warnings,
        apply: async () => undefined,
      };
    }

    // Better Auth's executable builders are bound to this transaction. Keep it
    // and its advisory lock open until the same plan is applied or discarded.
    let settled = false;

    async function finish(apply: boolean): Promise<void> {
      if (settled) throw new Error("This PgKit migration plan is already settled");
      settled = true;

      if (!apply) {
        await transaction.rollback().execute();
        return;
      }

      try {
        await inspected.migration.runMigrations();
        await transaction.commit().execute();
      } catch (error) {
        await transaction.rollback().execute();
        throw error;
      }
    }

    return {
      hasChanges: true,
      sql: renderMigrationSql(options.schema, inspected),
      warnings: inspected.warnings,
      apply: () => finish(true),
      discard: () => finish(false),
    };
  } catch (error) {
    if (!transaction.isCommitted && !transaction.isRolledBack) {
      await transaction.rollback().execute();
    }

    throw error;
  }
}

/**
 * Delegate to Better Auth without copying or versioning its migration SQL.
 * Direct migration plans hold a transaction and lock; callers must either
 * apply or discard them. PgKit Core handles that lifecycle automatically.
 */
export function createBetterAuthMigrationProvider(
  options: BetterAuthMigrationProviderOptions,
): MigrationProvider {
  assertSchemaName(options.schema);

  const database = new Kysely<unknown>({
    dialect: new PostgresDialect({ pool: options.pool }),
  });

  return {
    id: "pgkit-auth",
    plan(context) {
      if (context.command === "migrate") return migratePlan(database, options);
      return generatePlan(database, options);
    },
  };
}
