// Builds the published package: bundles the CLI and the MCP server into dist/ and copies in the files
// that live at the repository root. Run: node packages/archflow/build.mjs (`prepack` runs it).
// The internal @archflow/* packages are bundled; third-party packages stay external and must be
// listed in `dependencies`, which this script checks against what the bundle really imports.
import { build } from "esbuild";
import { chmodSync, cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const dist = join(here, "dist");
const pkg = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));

function fail(message) {
  console.error(`build: ${message}`);
  process.exit(1);
}

for (const generated of ["dist", "licenses", "LICENSE", "THIRD_PARTY_NOTICES.md"]) {
  rmSync(join(here, generated), { recursive: true, force: true });
}

const external = Object.keys(pkg.dependencies);
const result = await build({
  absWorkingDir: root,
  entryPoints: {
    archflow: join(here, "src/archflow.ts"),
    "archflow-mcp": join(root, "packages/mcp/src/server.ts"),
  },
  outdir: dist,
  bundle: true,
  // The two commands share their code. Chunks stay flat in dist/: release.ts finds docs/ next to them.
  splitting: true,
  chunkNames: "[name]-[hash]",
  format: "esm",
  platform: "node",
  target: "node20",
  external,
  define: { ARCHFLOW_RELEASE_VERSION: JSON.stringify(pkg.version) },
  legalComments: "inline",
  metafile: true,
  logLevel: "warning",
});

const builtins = new Set(builtinModules);
const imported = new Set();
for (const output of Object.values(result.metafile.outputs)) {
  for (const { path, external: isExternal } of output.imports) {
    if (!isExternal || path.startsWith("node:") || builtins.has(path)) continue;
    const parts = path.split("/");
    imported.add(path.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]);
  }
}
const undeclared = [...imported].filter((name) => !external.includes(name));
const unused = external.filter((name) => !imported.has(name));
if (undeclared.length) fail(`the bundle imports packages that are not in dependencies: ${undeclared.join(", ")}`);
if (unused.length) fail(`dependencies that the bundle does not import: ${unused.join(", ")}`);
const bundled = Object.keys(result.metafile.inputs).filter((p) => p.includes("node_modules"));
if (bundled.length) fail(`third-party code ended up in the bundle: ${bundled.slice(0, 5).join(", ")}`);

for (const bin of Object.values(pkg.bin)) chmodSync(join(here, bin), 0o755);

const copy = (from, to) => {
  mkdirSync(dirname(join(here, to)), { recursive: true });
  cpSync(join(root, from), join(here, to));
};
// The MCP resources (DocFile in packages/cli/src/release.ts).
for (const doc of ["AGENTS.md", "docs/guide/yaml.md", "schema/archflow.schema.json"]) copy(doc, `dist/docs/${doc}`);
copy("LICENSE", "LICENSE");
copy("THIRD_PARTY_NOTICES.md", "THIRD_PARTY_NOTICES.md");
copy("packages/icons/assets/aws/LICENSE", "licenses/aws-icons-LICENSE");

console.error(`build: ${pkg.name}@${pkg.version} → ${Object.keys(result.metafile.outputs).length} files in dist/`);
