import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/src/**/*.test.ts", "examples/**/src/**/*.test.ts"],
    // Kysely inspects all visible schemas; another file's teardown can race it.
    fileParallelism: !process.env.PGKIT_TEST_DATABASE_URL,
  },
});
