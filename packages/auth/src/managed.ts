import { betterAuth, type Auth, type BetterAuthOptions } from "better-auth";
import { Pool, type PoolConfig } from "pg";
import { parseIntoClientConfig } from "pg-connection-string";
import type { PgKitIntegration } from "@pgkit/core";
import { assertSchemaName, createBetterAuthMigrationProvider } from "./migrations.js";
import { createPgKitAuthPostGraphile } from "./postgraphile.js";
import type { ManagedPgKitAuth, ManagedPgKitAuthOptions, PgKitAuthPostGraphile } from "./types.js";

function poolConfig(database: string | PoolConfig, schema: string): PoolConfig {
  const { connectionString, ...poolOptions } =
    typeof database === "string" ? { connectionString: database } : database;
  // Parse once so pg cannot override our search path with URL-supplied options.
  const base = {
    ...poolOptions,
    ...(connectionString ? parseIntoClientConfig(connectionString) : {}),
  };
  const searchPath = `-c search_path=${schema},public`;

  return {
    ...base,
    options: [base.options, searchPath].filter(Boolean).join(" "),
  };
}

/**
 * Create a managed Better Auth integration with UUID identities and a dedicated
 * PostgreSQL schema. This does not apply migrations or start an HTTP listener.
 *
 * The pool is allocated immediately but connects on demand. Better Auth and the
 * PostGraphile preset are initialized on first access. Supplied configuration
 * has already been evaluated by the caller; these getters do not defer it.
 */
export function createManagedPgKitAuth<const Options extends BetterAuthOptions>(
  options: ManagedPgKitAuthOptions<Options>,
): ManagedPgKitAuth<Options> {
  const schema = options.schema ?? "pgkit_auth";
  assertSchemaName(schema);

  const pool = new Pool(poolConfig(options.database, schema));
  const configuredOptions = {
    ...options.betterAuth,
    database: pool,
    advanced: {
      ...options.betterAuth.advanced,
      database: {
        ...options.betterAuth.advanced?.database,
        generateId: "uuid" as const,
      },
    },
  } as Options;

  let authInstance: Auth<Options> | undefined;
  let postgraphileIntegration: PgKitAuthPostGraphile | undefined;
  let closePromise: Promise<void> | undefined;

  function getAuth(): Auth<Options> {
    authInstance ??= betterAuth(configuredOptions);
    return authInstance;
  }

  function getPostGraphile(): PgKitAuthPostGraphile {
    postgraphileIntegration ??= createPgKitAuthPostGraphile(getAuth(), options.postgraphile);
    return postgraphileIntegration;
  }

  function close(): Promise<void> {
    closePromise ??= pool.end();
    return closePromise;
  }

  const integration: PgKitIntegration = {
    id: "pgkit-auth",
    migrations: createBetterAuthMigrationProvider({
      pool,
      schema,
      betterAuthOptions: configuredOptions,
    }),
    release: close,
  };

  return {
    get auth() {
      return getAuth();
    },
    get handler() {
      return getAuth().handler;
    },
    get postgraphile() {
      return getPostGraphile();
    },
    integration,
    close,
  };
}
