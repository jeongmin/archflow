import { defineConfig, searchForWorkspaceRoot } from "vite";
import react from "@vitejs/plugin-react";
import { licenses } from "./licenses.js";

// The @archflow/* workspace packages have no dist build: package.json "exports" points straight at
// "./src/index.ts" (the packages are pure TS source). Exclude them from optimizeDeps so Vite treats them
// through the esbuild/Rollup transform path like our own source rather than prebundled npm packages.
// That way editing workspace source directly (HMR) works, and the prebundle cache mismatch peculiar to
// monorepo links is avoided.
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
  // Relative, so that the folder works wherever it is copied, GitHub Pages (/archflow/) included.
  base: "./",
  plugins: [react(), licenses()],
  resolve: {
    // Do not resolve symlinks (workspace links) to real paths. It is the default, but stated explicitly so
    // that linked monorepo packages outside node_modules (sibling packages/*) are still treated as source
    // under one Vite root.
    preserveSymlinks: false,
  },
  optimizeDeps: {
    exclude: archflowPackages,
  },
  server: {
    port: 5173,
    fs: {
      // Allow access to monorepo files outside the studio root, such as examples/shop.arch.yaml (?raw).
      allow: [searchForWorkspaceRoot(process.cwd())],
    },
  },
  build: {
    outDir: "dist",
  },
});
