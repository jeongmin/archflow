import { defineConfig } from "vitest/config";

// The include of the root vitest.config.ts scans only packages/*/src, spikes/*/src and tests/**
// (apps/* is out of scope, since WP0~7 had no apps). apps/studio scans src/**/*.test.ts with its own
// config. The root tsconfig/tsconfig.base.json are not touched (working rule).
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    environment: "node",
  },
});
