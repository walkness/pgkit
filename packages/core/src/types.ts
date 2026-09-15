/** CLI operation that requested a migration plan. */
export type MigrationCommand = "generate" | "migrate";

/** Execution details passed to each migration provider. */
export interface MigrationContext {
  /** Whether the plan will be rendered as SQL or applied to the database. */
  readonly command: MigrationCommand;

  /** Application working directory, used to resolve provider-owned files. */
  readonly cwd: string;

  /** Optional cancellation signal. Providers decide how to cancel their work. */
  readonly signal?: AbortSignal;
}

/** Options shared by SQL generation and migration execution. */
export interface MigrationOptions {
  /** Application working directory. Defaults to `process.cwd()`. */
  readonly cwd?: string;

  /** Checked before each plan and before applying a plan with changes. */
  readonly signal?: AbortSignal;
}

/**
 * One migration plan produced from the application's current configuration and
 * database state. `sql` and `apply` must describe the same changes.
 */
export interface MigrationPlan {
  /** Whether this plan contains changes that should be emitted or applied. */
  readonly hasChanges: boolean;

  /** SQL for this plan. Must be nonempty when generating a plan with changes. */
  readonly sql: string;

  /** Diagnostics surfaced to callers and printed to stderr by the CLI. */
  readonly warnings?: readonly string[];

  /** Apply this plan and release its resources, including if applying fails. */
  apply(): Promise<void>;

  /**
   * Release resources held by an unapplied plan. Orchestrators must call this
   * when they decide not to call `apply`.
   */
  discard?(): void | Promise<void>;
}

/** An integration's migration planner and its ordering dependencies. */
export interface MigrationProvider {
  /** Stable identifier used for ordering and diagnostics. */
  readonly id: string;

  /** Provider identifiers that must run before this provider. */
  readonly after?: readonly string[];

  /** Inspect current state and return a plan without applying it. */
  plan(context: MigrationContext): Promise<MigrationPlan>;
}

/** An explicitly registered integration, optionally with managed migrations. */
export interface PgKitIntegration {
  /** Unique integration identifier within the application configuration. */
  readonly id: string;

  /** Omit for application-owned schemas that PgKit must not migrate. */
  readonly migrations?: MigrationProvider;

  /** Release resources opened while loading the config (used by the CLI). */
  release?(): void | Promise<void>;
}

/** Migration-specific configuration consumed by the orchestrator and CLI. */
export interface PgKitMigrationsConfig {
  /**
   * Existing integration descriptors supplying migration plans and CLI cleanup.
   * Independent migration providers retain registration order. This is not a
   * registry of every integration used by the application.
   */
  readonly providers?: readonly PgKitIntegration[];
}

/** Configuration for PgKit tooling; application runtime setup remains separate. */
export interface PgKitConfig {
  /** Explicit migration configuration. Omit when no migrations are registered. */
  readonly migrations?: PgKitMigrationsConfig;
}

/** SQL-generation outcome for one migration provider. */
export interface GeneratedMigrationResult {
  /** Identifier of the provider that produced this result. */
  readonly id: string;

  /** Whether the provider's SQL was included in the generated output. */
  readonly hasChanges: boolean;

  /** Provider diagnostics; an empty array when there are none. */
  readonly warnings: readonly string[];
}

/** Pending SQL and provider diagnostics in dependency order. */
export interface GeneratedMigrations {
  /** SQL sections separated by blank lines; empty when no changes are pending. */
  readonly sql: string;

  /** Results for every provider, including providers with no changes. */
  readonly providers: readonly GeneratedMigrationResult[];
}

/** Migration-execution outcome for one provider. */
export interface AppliedMigrationResult {
  /** Identifier of the provider that produced this result. */
  readonly id: string;

  /** True when the provider had changes and `apply()` completed successfully. */
  readonly applied: boolean;

  /** Provider diagnostics; an empty array when there are none. */
  readonly warnings: readonly string[];
}

/** Successfully processed providers in dependency order. */
export interface AppliedMigrations {
  /** Results for every provider, including providers with no changes. */
  readonly providers: readonly AppliedMigrationResult[];
}
