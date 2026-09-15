import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { loadPgKitConfig, type LoadedPgKitConfig } from "./load-config.js";
import { generateMigrations, migrate } from "./migrations.js";
import type { MigrationCommand } from "./types.js";

/** Line-oriented output hooks for the CLI. */
export interface CliIO {
  /** Write SQL and successful command output, normally to stdout. */
  out(message: string): void;

  /** Write provider warnings and command errors, normally to stderr. */
  error(message: string): void;
}

/** Application directory and output overrides for embedded CLI execution. */
export interface CliOptions {
  /** Working directory for config and output paths. Defaults to `process.cwd()`. */
  readonly cwd?: string;

  /** Output hooks. Defaults to process stdout and stderr. */
  readonly io?: CliIO;
}

interface ParsedArgs {
  command: MigrationCommand;
  configFile?: string;
  outputFile?: string;
}

const defaultIO: CliIO = {
  out: (message) => process.stdout.write(`${message}\n`),
  error: (message) => process.stderr.write(`${message}\n`),
};

function usage(): string {
  return [
    "Usage: pgkit <generate|migrate> [--config <path>] [--output <path>]",
    "",
    "  generate  Print pending SQL, or write it with --output",
    "  migrate   Apply pending migrations",
  ].join("\n");
}

function parseArgs(args: readonly string[]): ParsedArgs {
  const [command, ...rest] = args;
  if (command !== "generate" && command !== "migrate") {
    throw new Error(usage());
  }

  const parsed: ParsedArgs = { command };

  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];
    if (argument === "--config" || argument === "-c") {
      const value = rest[index + 1];
      if (!value) throw new Error(`${argument} requires a path`);
      parsed.configFile = value;
      index += 1;
      continue;
    }

    if (argument === "--output" || argument === "-o") {
      const value = rest[index + 1];
      if (!value) throw new Error(`${argument} requires a path`);
      parsed.outputFile = value;
      index += 1;
      continue;
    }

    throw new Error(`Unknown argument: ${argument}\n\n${usage()}`);
  }

  if (command === "migrate" && parsed.outputFile) {
    throw new Error("--output is only valid with pgkit generate");
  }

  return parsed;
}

/**
 * Execute the migration CLI without exiting the process.
 * Returns 0 on success or 1 for command errors. Loaded integrations are released
 * in either case; an integration cleanup failure rejects the returned promise.
 */
export async function runCli(args: readonly string[], options?: CliOptions): Promise<number> {
  const io = options?.io ?? defaultIO;
  const executionOptions: { cwd?: string } = {};
  if (options?.cwd) {
    executionOptions.cwd = options.cwd;
  }

  let loadedConfig: LoadedPgKitConfig | undefined;

  try {
    const parsed = parseArgs(args);
    const configOptions: { cwd?: string; configFile?: string } = {
      ...executionOptions,
    };
    if (parsed.configFile) {
      configOptions.configFile = parsed.configFile;
    }

    loadedConfig = await loadPgKitConfig(configOptions);
    const { config, path } = loadedConfig;

    if (parsed.command === "generate") {
      const generated = await generateMigrations(config, executionOptions);

      for (const provider of generated.providers) {
        for (const warning of provider.warnings) {
          io.error(`[${provider.id}] ${warning}`);
        }
      }

      if (parsed.outputFile) {
        const outputPath = resolve(options?.cwd ?? process.cwd(), parsed.outputFile);
        let sql = generated.sql;
        if (sql) {
          sql += "\n";
        }

        await writeFile(outputPath, sql, "utf8");
        io.out(`Wrote PgKit migrations to ${outputPath}`);
      } else if (generated.sql) {
        io.out(generated.sql);
      }

      return 0;
    }

    const applied = await migrate(config, executionOptions);

    for (const provider of applied.providers) {
      for (const warning of provider.warnings) {
        io.error(`[${provider.id}] ${warning}`);
      }

      io.out(`${provider.applied ? "Applied" : "No changes"}: ${provider.id}`);
    }

    io.out(`PgKit migrations complete (${path})`);
    return 0;
  } catch (error) {
    io.error(error instanceof Error ? error.message : String(error));
    return 1;
  } finally {
    if (loadedConfig) {
      await Promise.all(
        (loadedConfig.config.migrations?.providers ?? []).map((integration) =>
          integration.release?.(),
        ),
      );
    }
  }
}
