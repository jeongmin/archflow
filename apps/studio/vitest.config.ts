import { defineConfig } from "vitest/config";

// 루트 vitest.config.ts 의 include 는 packages/*/src, spikes/*/src, tests/** 만 훑는다
// (apps/* 는 대상 밖 — WP0~7 은 apps 가 없었으므로). apps/studio 는 자체 config 로
// src/**/*.test.ts 를 스캔한다. 루트 tsconfig/tsconfig.base.json 은 건드리지 않는다(작업 규칙).
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    environment: "node",
  },
});
