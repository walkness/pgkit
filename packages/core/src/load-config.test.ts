import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { loadPgKitConfig } from "./load-config.js";

const temporaryDirectories: string[] = [];

async function configDirectory(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), "pgkit-config-test-"));
  temporaryDirectories.push(cwd);
  return cwd;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe("loadPgKitConfig", () => {
  it("loads the first existing default filename in discovery order", async () => {
    const cwd = await configDirectory();
    await writeFile(
      join(cwd, "pgkit.config.js"),
      "export default { migrations: { providers: [] } };",
    );
    await writeFile(join(cwd, "pgkit.config.mjs"), "export default { marker: 'later' };");

    const loaded = await loadPgKitConfig({ cwd });

    expect(loaded.path).toBe(join(cwd, "pgkit.config.js"));
    expect(loaded.config).toEqual({ migrations: { providers: [] } });
  });

  it("loads an explicit relative or absolute path instead of discovering a config", async () => {
    const cwd = await configDirectory();
    const path = join(cwd, "custom.mjs");
    await writeFile(path, "export default { migrations: { providers: [] } };");

    const relative = await loadPgKitConfig({ cwd, configFile: "custom.mjs" });
    const absolute = await loadPgKitConfig({ cwd, configFile: path });

    expect(relative.path).toBe(path);
    expect(absolute.path).toBe(path);
    expect(absolute.config).toBe(relative.config);
  });

  it("reports missing default and explicit configuration paths", async () => {
    const cwd = await configDirectory();

    await expect(loadPgKitConfig({ cwd })).rejects.toThrow(`No PgKit config found in ${cwd}`);
    await expect(loadPgKitConfig({ cwd, configFile: "missing.mjs" })).rejects.toThrow(
      `PgKit config not found: ${join(cwd, "missing.mjs")}`,
    );
  });

  it("rejects a non-object default export", async () => {
    const cwd = await configDirectory();
    await writeFile(join(cwd, "pgkit.config.mjs"), "export default null;");

    await expect(loadPgKitConfig({ cwd })).rejects.toThrow(
      "PgKit config must have a default object export",
    );
  });
});
