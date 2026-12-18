import { postgraphile } from "postgraphile";
import { SafeError } from "postgraphile/grafast";
import { parse } from "postgraphile/graphql";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { describe, expect, it, vi } from "vitest";
import { createPostGraphileExecutor } from "./server.js";

describe("direct execution middleware", () => {
  it("closes unexpected incremental iterators before rejection", async () => {
    const closed = vi.fn();
    async function* stream() {
      try {
        yield { data: { __typename: "Query" } };
      } finally {
        closed();
      }
    }
    const iterator = stream();
    await iterator.next();
    const plugin: GraphileConfig.Plugin = {
      name: "PgKitApolloIteratorFixture",
      grafast: {
        middleware: {
          execute() {
            return iterator;
          },
        },
      },
    };
    const instance = postgraphile({ extends: [PostGraphileAmberPreset], plugins: [plugin] });
    try {
      const execute = createPostGraphileExecutor({ postgraphile: instance });
      await expect(execute({ document: parse("{ __typename }") })).rejects.toThrow(
        /Incremental GraphQL/,
      );
      expect(closed).toHaveBeenCalledOnce();
    } finally {
      await iterator.return();
      await instance.release();
    }
  });

  it("formats safe preparation failures through the preset mask", async () => {
    const plugin: GraphileConfig.Plugin = {
      name: "PgKitApolloPreparationFixture",
      grafast: {
        middleware: {
          prepareArgs() {
            throw new SafeError("application denied", { code: "APP_DENIED" });
          },
        },
      },
    };
    const instance = postgraphile({ extends: [PostGraphileAmberPreset], plugins: [plugin] });
    try {
      const result = await createPostGraphileExecutor({ postgraphile: instance })({
        document: parse("{ __typename }"),
      });
      expect(result.errors).toEqual([
        { message: "application denied", extensions: { code: "APP_DENIED" } },
      ]);
    } finally {
      await instance.release();
    }
  });
});
