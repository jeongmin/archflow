import { defineConfig, searchForWorkspaceRoot } from "vite";
import react from "@vitejs/plugin-react";

// @archflow/* 워크스페이스 패키지는 dist 빌드가 없다 — package.json "exports" 가 "./src/index.ts" 를
// 직접 가리킨다(패키지들은 순수 TS 소스). optimizeDeps 에서 제외해 Vite 가 이들을 사전 번들링된
// npm 패키지가 아니라 우리 자신의 소스처럼 esbuild/Rollup 변환 경로로 다루게 한다 — 그래야 워크스페이스
// 소스를 바로 수정했을 때(HMR)와 monorepo 링크 특유의 사전번들 캐시 불일치를 피할 수 있다.
const archflowPackages = [
  "@archflow/core",
  "@archflow/io",
  "@archflow/layout",
  "@archflow/scene",
  "@archflow/routing",
  "@archflow/react",
  "@archflow/export",
  "@archflow/icons",
];

export default defineConfig({
  plugins: [react()],
  resolve: {
    // 심링크(워크스페이스 링크)를 실제 경로로 풀지 않는다 — 기본값이지만 monorepo 링크 패키지가
    // node_modules 밖(형제 packages/*)에 있어도 하나의 Vite 루트 아래 소스로 취급되도록 명시.
    preserveSymlinks: false,
  },
  optimizeDeps: {
    exclude: archflowPackages,
  },
  server: {
    port: 5173,
    fs: {
      // examples/shop.arch.yaml (?raw) 등 studio 루트 밖 monorepo 파일 접근 허용.
      allow: [searchForWorkspaceRoot(process.cwd())],
    },
  },
  build: {
    outDir: "dist",
  },
});
