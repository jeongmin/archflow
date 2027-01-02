import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/src/**/*.test.ts",
      "spikes/*/src/**/*.test.ts",
      "apps/*/src/**/*.test.ts",
      "tests/**/*.test.ts",
    ],
    environment: "node",
    // Some tests start several CLI processes or run hundreds of random sequences: 2 to 4 seconds on an idle
    // machine, over the default limit of 5 on a busy one. The limit is there to stop a test that hangs.
    testTimeout: 20_000,
  },
});
