import { describe, expect, it, vi } from "vitest";

import { definePgKitConfig } from "./config.js";
import { generateMigrations, migrate } from "./migrations.js";
import type { MigrationProvider, PgKitConfig } from "./types.js";

function provider(
  id: string,
  options: { after?: string[]; sql?: string; apply?: () => Promise<void> } = {},
): MigrationProvider {
  return {
    id,
    ...(options.after ? { after: options.after } : {}),
    plan: async () => ({
      hasChanges: options.sql !== undefined,
      sql: options.sql ?? "",
      apply: options.apply ?? (async () => undefined),
    }),
  };
}

describe("migration composition", () => {
  it("allows omitted or empty migration configuration", async () => {
    const configs: PgKitConfig[] = [{}, { migrations: {} }, { migrations: { providers: [] } }];

    for (const config of configs) {
      await expect(generateMigrations(config)).resolves.toEqual({ sql: "", providers: [] });
      await expect(migrate(config)).resolves.toEqual({ providers: [] });
    }
  });

  it("orders providers and emits their SQL once", async () => {
    const config = definePgKitConfig({
      migrations: {
        providers: [
          {
            id: "app",
            migrations: provider("app", { after: ["auth"], sql: "select 2;" }),
          },
          { id: "auth", migrations: provider("auth", { sql: "select 1;" }) },
        ],
      },
    });

    const result = await generateMigrations(config);

    expect(result.sql).toBe(
      "-- PgKit migration provider: auth\nselect 1;\n\n" +
        "-- PgKit migration provider: app\nselect 2;",
    );
    expect(result.providers.map(({ id }) => id)).toEqual(["auth", "app"]);
  });

  it("plans immediately before applying each provider", async () => {
    const events: string[] = [];
    const make = (id: string, after?: string[]): MigrationProvider => ({
      id,
      ...(after ? { after } : {}),
      plan: async () => {
        events.push(`plan:${id}`);
        return {
          hasChanges: true,
          sql: id,
          apply: async () => {
            events.push(`apply:${id}`);
          },
        };
      },
    });
    const config = {
      migrations: {
        providers: [
          { id: "second", migrations: make("second", ["first"]) },
          { id: "first", migrations: make("first") },
        ],
      },
    };

    await migrate(config);

    expect(events).toEqual(["plan:first", "apply:first", "plan:second", "apply:second"]);
  });

  it("rejects missing and circular dependencies", async () => {
    await expect(
      generateMigrations({
        migrations: { providers: [{ id: "a", migrations: provider("a", { after: ["b"] }) }] },
      }),
    ).rejects.toThrow("depends on missing provider: b");

    await expect(
      generateMigrations({
        migrations: {
          providers: [
            { id: "a", migrations: provider("a", { after: ["b"] }) },
            { id: "b", migrations: provider("b", { after: ["a"] }) },
          ],
        },
      }),
    ).rejects.toThrow("Circular PgKit migration dependency");
  });

  it("does not apply a no-op plan", async () => {
    const apply = vi.fn(async () => undefined);
    const discard = vi.fn(async () => undefined);
    const noop: MigrationProvider = {
      id: "noop",
      plan: async () => ({ hasChanges: false, sql: "", apply, discard }),
    };
    const result = await migrate({
      migrations: { providers: [{ id: "noop", migrations: noop }] },
    });

    expect(apply).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledOnce();
    expect(result.providers).toEqual([{ id: "noop", applied: false, warnings: [] }]);
  });

  it("discards generated plans after rendering them", async () => {
    const discard = vi.fn(async () => undefined);
    const generated: MigrationProvider = {
      id: "generated",
      plan: async () => ({
        hasChanges: true,
        sql: "select 1;",
        apply: async () => undefined,
        discard,
      }),
    };

    await generateMigrations({
      migrations: { providers: [{ id: "generated", migrations: generated }] },
    });

    expect(discard).toHaveBeenCalledOnce();
  });

  it("rejects duplicate integration and migration provider IDs", async () => {
    await expect(
      generateMigrations({ migrations: { providers: [{ id: "same" }, { id: "same" }] } }),
    ).rejects.toThrow("Duplicate PgKit integration id: same");

    await expect(
      generateMigrations({
        migrations: {
          providers: [
            { id: "first", migrations: provider("same") },
            { id: "second", migrations: provider("same") },
          ],
        },
      }),
    ).rejects.toThrow("Duplicate PgKit migration provider id: same");
  });

  it("discards a generated plan that reports changes without SQL", async () => {
    const discard = vi.fn(async () => undefined);
    const invalid: MigrationProvider = {
      id: "invalid",
      plan: async () => ({
        hasChanges: true,
        sql: " ",
        apply: async () => undefined,
        discard,
      }),
    };

    await expect(
      generateMigrations({
        migrations: { providers: [{ id: "invalid", migrations: invalid }] },
      }),
    ).rejects.toThrow("reported changes but returned no SQL");
    expect(discard).toHaveBeenCalledOnce();
  });

  it("leaves cleanup to the provider once apply starts, even if apply fails", async () => {
    const discard = vi.fn(async () => undefined);
    const failing: MigrationProvider = {
      id: "failing",
      plan: async () => ({
        hasChanges: true,
        sql: "select 1;",
        apply: async () => {
          throw new Error("Apply failed");
        },
        discard,
      }),
    };

    await expect(
      migrate({ migrations: { providers: [{ id: "failing", migrations: failing }] } }),
    ).rejects.toThrow("Apply failed");
    expect(discard).not.toHaveBeenCalled();
  });

  it("discards a plan when cancellation arrives before apply", async () => {
    const controller = new AbortController();
    const apply = vi.fn(async () => undefined);
    const discard = vi.fn(async () => undefined);
    const cancelled: MigrationProvider = {
      id: "cancelled",
      plan: async (context) => {
        expect(context.signal).toBe(controller.signal);
        controller.abort(new Error("Cancelled"));
        return { hasChanges: true, sql: "select 1;", apply, discard };
      },
    };

    await expect(
      migrate(
        { migrations: { providers: [{ id: "cancelled", migrations: cancelled }] } },
        { signal: controller.signal },
      ),
    ).rejects.toThrow("Cancelled");
    expect(apply).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledOnce();
  });
});
