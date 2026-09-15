import type {
  AppliedMigrationResult,
  AppliedMigrations,
  GeneratedMigrationResult,
  GeneratedMigrations,
  MigrationContext,
  MigrationOptions,
  MigrationProvider,
  PgKitConfig,
} from "./types.js";

function collectMigrationProviders(config: PgKitConfig): Map<string, MigrationProvider> {
  if ("integrations" in config) {
    throw new Error("PgKit config.integrations has moved to config.migrations.providers.");
  }

  const integrationIds = new Set<string>();
  const providers = new Map<string, MigrationProvider>();

  for (const integration of config.migrations?.providers ?? []) {
    if (integrationIds.has(integration.id)) {
      throw new Error(`Duplicate PgKit integration id: ${integration.id}`);
    }

    integrationIds.add(integration.id);

    if (integration.migrations) {
      const provider = integration.migrations;
      if (providers.has(provider.id)) {
        throw new Error(`Duplicate PgKit migration provider id: ${provider.id}`);
      }

      providers.set(provider.id, provider);
    }
  }

  return providers;
}

function migrationProviders(config: PgKitConfig): readonly MigrationProvider[] {
  const providers = collectMigrationProviders(config);
  const ordered: MigrationProvider[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (provider: MigrationProvider): void => {
    if (visited.has(provider.id)) return;
    if (visiting.has(provider.id)) {
      throw new Error(`Circular PgKit migration dependency involving: ${provider.id}`);
    }

    visiting.add(provider.id);

    for (const dependencyId of provider.after ?? []) {
      const dependency = providers.get(dependencyId);
      if (!dependency) {
        throw new Error(
          `PgKit migration provider ${provider.id} depends on missing provider: ${dependencyId}`,
        );
      }

      visit(dependency);
    }

    visiting.delete(provider.id);
    visited.add(provider.id);
    ordered.push(provider);
  };

  for (const provider of providers.values()) {
    visit(provider);
  }

  return ordered;
}

function context(
  command: MigrationContext["command"],
  options?: MigrationOptions,
): MigrationContext {
  return {
    command,
    cwd: options?.cwd ?? process.cwd(),
    ...(options?.signal ? { signal: options.signal } : {}),
  };
}

function normalizedSql(providerId: string, sql: string): string {
  const trimmed = sql.trim();
  if (!trimmed) return "";

  return `-- PgKit migration provider: ${providerId}\n${trimmed}`;
}

/**
 * Plan providers in dependency order and collect their pending SQL.
 * Never applies a plan. Each plan is discarded after its output is collected,
 * including when SQL validation fails. Rejects on ordering or provider errors.
 */
export async function generateMigrations(
  config: PgKitConfig,
  options?: MigrationOptions,
): Promise<GeneratedMigrations> {
  const output: string[] = [];
  const results: GeneratedMigrationResult[] = [];

  for (const provider of migrationProviders(config)) {
    options?.signal?.throwIfAborted();
    const plan = await provider.plan(context("generate", options));

    try {
      const warnings = plan.warnings ?? [];
      results.push({ id: provider.id, hasChanges: plan.hasChanges, warnings });

      if (plan.hasChanges) {
        const sql = normalizedSql(provider.id, plan.sql);
        if (!sql) {
          throw new Error(
            `PgKit migration provider ${provider.id} reported changes but returned no SQL`,
          );
        }

        output.push(sql);
      }
    } finally {
      await plan.discard?.();
    }
  }

  return { sql: output.join("\n\n"), providers: results };
}

/**
 * Plan and apply each provider immediately before moving to the next one.
 * Providers own transactions and cleanup after `apply()` starts. Unapplied
 * plans are discarded. An error stops execution but does not roll back earlier
 * providers; there is no shared transaction across integrations.
 */
export async function migrate(
  config: PgKitConfig,
  options?: MigrationOptions,
): Promise<AppliedMigrations> {
  const results: AppliedMigrationResult[] = [];

  // Plan immediately before applying each provider. A prior provider may have
  // changed the database state that a later provider introspects.
  for (const provider of migrationProviders(config)) {
    options?.signal?.throwIfAborted();
    const plan = await provider.plan(context("migrate", options));
    let applyStarted = false;

    try {
      const warnings = plan.warnings ?? [];
      if (plan.hasChanges) {
        options?.signal?.throwIfAborted();
        applyStarted = true;
        await plan.apply();
      }

      results.push({ id: provider.id, applied: plan.hasChanges, warnings });
    } finally {
      if (!applyStarted) await plan.discard?.();
    }
  }

  return { providers: results };
}
