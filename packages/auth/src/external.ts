import type { BetterAuthOptions } from "better-auth";
import { createPgKitAuthPostGraphile } from "./postgraphile.js";
import type { ExternalPgKitAuth, ExternalPgKitAuthOptions } from "./types.js";

/**
 * Integrate an application-owned Better Auth instance without taking ownership
 * of its tables, migrations, configuration, or database resources.
 */
export function integrateExternalBetterAuth<const Options extends BetterAuthOptions>(
  options: ExternalPgKitAuthOptions<Options>,
): ExternalPgKitAuth<Options> {
  return {
    auth: options.auth,
    handler: options.auth.handler,
    integration: { id: "pgkit-auth-external" },
    postgraphile: createPgKitAuthPostGraphile(options.auth, options.postgraphile),
  };
}
