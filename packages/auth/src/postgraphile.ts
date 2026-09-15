import type { Auth, BetterAuthOptions } from "better-auth";
import type {} from "postgraphile/adaptors/pg";
import type {} from "postgraphile/grafserv";
import { createAuthOperations, refreshAuthSession, type SessionSettings } from "./operations.js";
import { createSchemaPlugin } from "./schema.js";
import { requestHeaders } from "./state.js";
import type {
  BetterAuthInstance,
  PgKitAuthPostGraphile,
  PgKitAuthPostGraphileOptions,
  PgKitAuthRequestState,
} from "./types.js";

declare global {
  namespace Grafast {
    interface Context {
      /** Execution-local identity, effective cookies, RLS settings, and host response. */
      pgKitAuth: PgKitAuthRequestState;
    }
  }
}

function sessionSettings(options: PgKitAuthPostGraphileOptions): SessionSettings {
  if (options.mapSessionToPgSettings) return options.mapSessionToPgSettings;

  const userIdSetting = options.userIdSetting ?? "pgkit.user_id";

  return (session) => ({
    [userIdSetting]: session?.user.id,
    role: session ? options.authenticatedRole : options.anonymousRole,
  });
}

/** Prepare each execution without replacing the application's Grafast context callback. */
function createRequestPlugin(
  auth: BetterAuthInstance,
  settingsForSession: SessionSettings,
): GraphileConfig.Plugin {
  return {
    name: "PgKitAuthRequestStatePlugin",
    after: ["PgContextPlugin"],
    grafast: {
      middleware: {
        prepareArgs(next) {
          return next.callback(async (error, args) => {
            if (error) throw error;

            const requestContext = (args.requestContext ??= {});
            const state: PgKitAuthRequestState = {
              headers: requestHeaders(requestContext),
              pgSettings: {},
              response: requestContext.pgKitResponse,
              session: null,
            };

            await refreshAuthSession(auth, state, settingsForSession);

            // Keep a single settings object: auth mutations update it in place
            // before their nested application query fields execute.
            args.contextValue.pgKitAuth = state;
            args.contextValue.pgSettings = state.pgSettings;

            return args;
          });
        },
      },
    },
  };
}

/**
 * Build an auth preset for an application-created PostGraphile 5 instance.
 * Session reads work without an HTTP response. Auth mutations require the host
 * to attach Core's `PgKitResponseAdapter` at `requestContext.pgKitResponse`.
 */
export function createPgKitAuthPostGraphile<Options extends BetterAuthOptions>(
  auth: Auth<Options>,
  options: PgKitAuthPostGraphileOptions = {},
): PgKitAuthPostGraphile {
  // Better Auth computes plugin API types through conditional intersections.
  // Erase that generic only here; the integration calls its stable core API.
  const instance = auth as unknown as BetterAuthInstance;
  const settingsForSession = sessionSettings(options);
  const operations = createAuthOperations(instance, settingsForSession);
  const plugin = createSchemaPlugin(operations, options.graphqlAuthMutations !== false);
  const requestPlugin = createRequestPlugin(instance, settingsForSession);

  return {
    preset: { plugins: [requestPlugin, plugin] },
    plugin,
  };
}

export type { PgKitAuthPostGraphile, PgKitAuthPostGraphileOptions } from "./types.js";
