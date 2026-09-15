import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { runCli } from "./cli.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe("PgKit CLI", () => {
  it("loads an explicit config and prints generated SQL", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "pgkit-core-test-"));
    temporaryDirectories.push(cwd);
    await writeFile(
      join(cwd, "custom.config.mjs"),
      `
        export default {
          migrations: { providers: [{
            id: "test",
            async release() {
              const { writeFile } = await import("node:fs/promises");
              await writeFile(new URL("./released.txt", import.meta.url), "released");
            },
            migrations: {
              id: "test",
              async plan() {
                return {
                  hasChanges: true,
                  sql: "select 42;",
                  async apply() {},
                };
              },
            },
          }] },
        };
      `,
    );
    const output: string[] = [];
    const errors: string[] = [];

    const exitCode = await runCli(["generate", "--config", "custom.config.mjs"], {
      cwd,
      io: {
        out: (message) => output.push(message),
        error: (message) => errors.push(message),
      },
    });

    expect(exitCode).toBe(0);
    expect(errors).toEqual([]);
    expect(output.join("\n")).toContain("select 42;");
    expect(await readFile(join(cwd, "released.txt"), "utf8")).toBe("released");
  });

  it("returns a useful error for an invalid command", async () => {
    const errors: string[] = [];
    const exitCode = await runCli(["start"], {
      io: { out: () => undefined, error: (message) => errors.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(errors[0]).toContain("Usage: pgkit <generate|migrate>");
  });

  it("writes generated SQL to --output instead of stdout", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "pgkit-core-test-"));
    temporaryDirectories.push(cwd);
    await writeFile(
      join(cwd, "pgkit.config.mjs"),
      `
        export default {
          migrations: { providers: [{
            id: "test",
            migrations: {
              id: "test",
              async plan() {
                return {
                  hasChanges: true,
                  sql: "select 42;",
                  async apply() {},
                };
              },
            },
          }] },
        };
      `,
    );
    const output: string[] = [];

    const exitCode = await runCli(["generate", "--output", "migration.sql"], {
      cwd,
      io: { out: (message) => output.push(message), error: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(await readFile(join(cwd, "migration.sql"), "utf8")).toBe(
      "-- PgKit migration provider: test\nselect 42;\n",
    );
    expect(output).toEqual([`Wrote PgKit migrations to ${join(cwd, "migration.sql")}`]);
  });

  it("rejects --output for migrate", async () => {
    const errors: string[] = [];

    const exitCode = await runCli(["migrate", "--output", "migration.sql"], {
      io: { out: () => undefined, error: (message) => errors.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(errors).toEqual(["--output is only valid with pgkit generate"]);
  });

  it("reports the renamed config field instead of silently skipping migrations", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "pgkit-core-test-"));
    temporaryDirectories.push(cwd);
    await writeFile(join(cwd, "pgkit.config.mjs"), "export default { integrations: [] };");
    const errors: string[] = [];

    const exitCode = await runCli(["generate"], {
      cwd,
      io: { out: () => undefined, error: (message) => errors.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(errors).toEqual(["PgKit config.integrations has moved to config.migrations.providers."]);
  });

  it.each(["generate", "migrate"])(
    "releases descriptors in migrations.providers when %s fails",
    async (command) => {
      const cwd = await mkdtemp(join(tmpdir(), "pgkit-core-test-"));
      temporaryDirectories.push(cwd);
      await writeFile(
        join(cwd, "pgkit.config.mjs"),
        `
          export default {
            migrations: {
              providers: [{
                id: "test",
                migrations: {
                  id: "test",
                  async plan() {
                    throw new Error("Planning failed");
                  },
                },
                async release() {
                  const { writeFile } = await import("node:fs/promises");
                  await writeFile(new URL("./released.txt", import.meta.url), "released");
                },
              }],
            },
          };
        `,
      );
      const errors: string[] = [];

      const exitCode = await runCli([command], {
        cwd,
        io: { out: () => undefined, error: (message) => errors.push(message) },
      });

      expect(exitCode).toBe(1);
      expect(errors).toEqual(["Planning failed"]);
      expect(await readFile(join(cwd, "released.txt"), "utf8")).toBe("released");
    },
  );
});
