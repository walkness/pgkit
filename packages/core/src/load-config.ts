import { access } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { PgKitConfig } from "./types.js";

/** Configuration-file lookup options. */
export interface LoadPgKitConfigOptions {
  /** Directory searched for default config files. Defaults to `process.cwd()`. */
  readonly cwd?: string;

  /** Explicit filename, absolute or relative to `cwd`. Skips default discovery. */
  readonly configFile?: string;
}

/** Imported configuration and the path used to load it. */
export interface LoadedPgKitConfig {
  /** Default object export of the application's config module. */
  readonly config: PgKitConfig;

  /** Filesystem path of the imported module. */
  readonly path: string;
}

const DEFAULT_CONFIG_FILES = [
  "pgkit.config.ts",
  "pgkit.config.mts",
  "pgkit.config.js",
  "pgkit.config.mjs",
] as const;

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function isConfig(value: unknown): value is PgKitConfig {
  return typeof value === "object" && value !== null;
}

async function findConfigPath(cwd: string, configFile?: string): Promise<string> {
  if (configFile) {
    let requestedPath = configFile;
    if (!isAbsolute(requestedPath)) {
      requestedPath = resolve(cwd, requestedPath);
    }

    if (!(await exists(requestedPath))) {
      throw new Error(`PgKit config not found: ${requestedPath}`);
    }

    return requestedPath;
  }

  for (const file of DEFAULT_CONFIG_FILES) {
    const candidate = resolve(cwd, file);
    if (await exists(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `No PgKit config found in ${cwd}. Expected one of: ${DEFAULT_CONFIG_FILES.join(", ")}`,
  );
}

function configExport(imported: unknown): unknown {
  if (isConfig(imported) && "default" in imported) {
    return imported.default;
  }

  return imported;
}

/**
 * Import an application config using Node's module loader.
 * Searches `.ts`, `.mts`, `.js`, then `.mjs` unless `configFile` is supplied.
 * Importing executes the module; this function does not initialize integrations
 * separately or perform runtime validation beyond checking for an object.
 */
export async function loadPgKitConfig(
  options: LoadPgKitConfigOptions = {},
): Promise<LoadedPgKitConfig> {
  const cwd = options.cwd ?? process.cwd();
  const path = await findConfigPath(cwd, options.configFile);
  const imported: unknown = await import(pathToFileURL(path).href);
  const value = configExport(imported);

  if (!isConfig(value)) {
    throw new Error(`PgKit config must have a default object export: ${path}`);
  }

  return { config: value, path };
}
