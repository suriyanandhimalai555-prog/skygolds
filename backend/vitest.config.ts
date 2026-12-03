import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    setupFiles: ["src/__tests__/setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Integration tests share one Postgres DB and mutate global rows (e.g. the
    // seeded referral rule). They must run serially. `singleThread` keeps all
    // tests in one worker, but does NOT stop vitest from running separate test
    // FILES concurrently — `fileParallelism: false` is what actually serialises
    // files, so a rule mutation in one file can't bleed into another.
    fileParallelism: false,
    poolOptions: {
      threads: {
        singleThread: true, // integration tests share a db; run serially
      },
    },
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      exclude: ["node_modules", "dist", "seed", "migrations"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
