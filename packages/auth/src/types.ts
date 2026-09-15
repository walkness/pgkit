import type { Auth, BetterAuthOptions } from "better-auth";
import type { PoolConfig } from "pg";
import type { PgKitIntegration, PgKitResponseAdapter } from "@pgkit/core";

/**
 * The core Better Auth API used by the integration. Managed and external
 * results retain their concrete `Auth<Options>` type and plugin APIs; only
 * PgKit's internal auth operations use this base view.
 */
export type BetterAuthInstance = Auth<BetterAuthOptions>;

/** Better Auth's session and user pair, or `null` for an anonymous request. */
export type BetterAuthSession = Awaited<ReturnType<BetterAuthInstance["api"]["getSession"]>>;

/** Configuration for session context, RLS settings, and GraphQL auth fields. */
export interface PgKitAuthPostGraphileOptions {
  /** PostgreSQL setting containing the identity ID. Defaults to `pgkit.user_id`. */
  readonly userIdSetting?: string;

  /** PostgreSQL role for authenticated requests. Omit to leave the role unset. */
  readonly authenticatedRole?: string;

  /** PostgreSQL role for anonymous requests. Omit to leave the role unset. */
  readonly anonymousRole?: string;

  /**
   * Replace the default identity/role mapping with application-defined settings.
   * Receives `null` for anonymous requests and runs again after auth mutations.
   */
  readonly mapSessionToPgSettings?: (
    session: BetterAuthSession,
  ) => Record<string, string | undefined>;

  /** Expose email/password signup, login, and logout mutations. Defaults to `true`. */
  readonly graphqlAuthMutations?: boolean;
}

/** PostGraphile schema and request-context integration; starts no server. */
export interface PgKitAuthPostGraphile {
  /** Complete integration, including session preparation and GraphQL fields. */
  readonly preset: GraphileConfig.Preset;

  /**
   * GraphQL fields only. Prefer `preset`; using this plugin alone requires the
   * host to supply `Grafast.Context.pgKitAuth` and its corresponding RLS settings.
   */
  readonly plugin: GraphileConfig.Plugin;
}

/** Application configuration for a PgKit-owned Better Auth instance and pool. */
export interface ManagedPgKitAuthOptions<Options extends BetterAuthOptions> {
  /** PostgreSQL connection URL or pool configuration. PgKit creates its own pool. */
  readonly database: string | PoolConfig;

  /** Dedicated identity schema. Defaults to `pgkit_auth`; must be a lowercase identifier. */
  readonly schema?: string;

  /**
   * Native Better Auth options, including plugins and hooks. PgKit supplies the
   * database and overrides `advanced.database.generateId` with `"uuid"`.
   */
  readonly betterAuth: Options & { readonly database?: never };

  /** Session, RLS, and GraphQL configuration. Defaults to the standard auth preset. */
  readonly postgraphile?: PgKitAuthPostGraphileOptions;
}

/** Managed resources and integration points returned by `createManagedPgKitAuth`. */
export interface ManagedPgKitAuth<Options extends BetterAuthOptions> {
  /** Lazily created, native Better Auth instance with its concrete plugin types. */
  readonly auth: Auth<Options>;

  /** Native HTTP handler, for flows implemented outside the GraphQL API. */
  readonly handler: Auth<Options>["handler"];

  /** Registers delegated Better Auth migrations and pool release with PgKit Core. */
  readonly integration: PgKitIntegration;

  /** Lazily created PostGraphile integration. Does not instantiate PostGraphile. */
  readonly postgraphile: PgKitAuthPostGraphile;

  /** Close the managed pool. Repeated calls await the same shutdown operation. */
  close(): Promise<void>;
}

/** Configuration for an application-owned Better Auth instance. */
export interface ExternalPgKitAuthOptions<Options extends BetterAuthOptions> {
  /** Existing Better Auth instance. The application owns its configuration and resources. */
  readonly auth: Auth<Options>;

  /** Session, RLS, and GraphQL configuration. Defaults to the standard auth preset. */
  readonly postgraphile?: PgKitAuthPostGraphileOptions;
}

/** Integration points without database migration or resource ownership. */
export interface ExternalPgKitAuth<Options extends BetterAuthOptions> {
  /** The original, application-owned Better Auth instance. */
  readonly auth: Auth<Options>;

  /** The original Better Auth HTTP handler. */
  readonly handler: Auth<Options>["handler"];

  /** Identifies the external integration; deliberately contains no migrations or release hook. */
  readonly integration: PgKitIntegration;

  /** PostGraphile fields, session preparation, and RLS mapping for the supplied instance. */
  readonly postgraphile: PgKitAuthPostGraphile;
}

/**
 * Mutable authentication state for one GraphQL execution. Effective headers and
 * settings change after a mutation so nested fields use the new session.
 */
export interface PgKitAuthRequestState {
  /** Private copy of incoming headers, updated with cookies issued during this execution. */
  readonly headers: Headers;

  /** Shared with `contextValue.pgSettings`; mutate in place rather than replacing it. */
  readonly pgSettings: Record<string, string | undefined>;

  /** Host-owned outgoing response. Absent during response-less execution. */
  readonly response: PgKitResponseAdapter | undefined;

  /** Current session, refreshed after signup/login and cleared after logout. */
  session: BetterAuthSession;
}
