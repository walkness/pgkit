import type { PgKitConfig } from "./types.js";

/**
 * Define application configuration while preserving literal integration types.
 * This is a TypeScript helper, not runtime validation or integration discovery.
 */
export function definePgKitConfig<const T extends PgKitConfig>(config: T): T {
  return config;
}
