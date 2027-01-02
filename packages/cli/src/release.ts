/**
 * What differs between running from source (tsx, in the repository) and running the published package
 * (`packages/archflow/build.mjs` bundles the sources into `dist/`): the version and the documents that
 * the MCP server serves.
 */
import { readFileSync } from "node:fs";

/** Set by the build (`define`); not defined when the sources run directly. */
declare const ARCHFLOW_RELEASE_VERSION: string | undefined;
const built = typeof ARCHFLOW_RELEASE_VERSION === "string" ? ARCHFLOW_RELEASE_VERSION : undefined;

/** Documents read at run time, by their path from the repository root. The build copies them to `dist/docs/`. */
export type DocFile = "AGENTS.md" | "docs/guide/yaml.md" | "schema/archflow.schema.json";

/** The version of the published package `@anitoy/archflow`. */
export function version(): string {
  if (built !== undefined) return built;
  const pkg = readFileSync(new URL("../../archflow/package.json", import.meta.url), "utf8");
  return (JSON.parse(pkg) as { version: string }).version;
}

export function readDoc(file: DocFile): string {
  // In the package every bundled module sits directly in dist/, next to docs/.
  const url = built === undefined
    ? new URL(`../../../${file}`, import.meta.url)
    : new URL(`./docs/${file}`, import.meta.url);
  return readFileSync(url, "utf8");
}
