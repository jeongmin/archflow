// verify:pack: packs @anitoy/archflow, installs the tarball into a fresh directory outside the
// repository and runs the installed commands. Stops at the first problem.
// Run: npm run verify:pack            (needs the network for npm install)
//      npm run verify:pack -- --dir <empty directory>   (install there and keep it)
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = join(root, "packages/archflow");
const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));

const dirFlag = process.argv.indexOf("--dir");
const keep = dirFlag !== -1;
const work = keep ? resolve(process.argv[dirFlag + 1]) : mkdtempSync(join(tmpdir(), "archflow-pack-"));

const cleanup = () => { if (!keep) rmSync(work, { recursive: true, force: true }); };
function fail(message) {
  console.error(`\nverify:pack failed: ${message}`);
  cleanup();
  process.exit(1);
}
const check = (condition, message) => {
  if (!condition) fail(message);
  console.log(`  ok  ${message}`);
};
const step = (title) => console.log(`\n== ${title}`);

// Nothing of the repository may leak into the resolution of the installed package.
const env = { ...process.env };
delete env.NODE_PATH;
delete env.NODE_OPTIONS;
for (const key of Object.keys(env)) if (key.startsWith("npm_")) delete env[key];
env.PATH = env.PATH.split(":").filter((p) => !p.startsWith(root)).join(":");

function run(command, args, options = {}) {
  const r = spawnSync(command, args, { cwd: work, env, encoding: "utf8", ...options });
  if (r.error) fail(`${command} ${args.join(" ")}: ${r.error.message}`);
  return r;
}
function ok(command, args, options) {
  const r = run(command, args, options);
  if (r.status !== 0) fail(`${command} ${args.join(" ")} exited ${r.status}\n${r.stdout}${r.stderr}`);
  return r;
}

if (work === root || !relative(root, work).startsWith("..")) fail(`${work} is inside the repository`);
mkdirSync(work, { recursive: true });
if (readdirSync(work).length) fail(`${work} is not empty`);

step("pack (prepack builds)");
const [packed] = JSON.parse(
  ok("npm", ["pack", "--json", "--pack-destination", work], { cwd: pkgDir, stdio: ["ignore", "pipe", "inherit"] }).stdout,
);
for (const f of packed.files) console.log(`  ${String(f.size).padStart(9)}  ${f.path}`);
console.log(`  ${packed.filename}: ${packed.entryCount} files, ${packed.size} bytes packed, ${packed.unpackedSize} unpacked`);
const shipped = new Set(packed.files.map((f) => f.path));
for (const required of [
  "package.json", "README.md", "LICENSE", "THIRD_PARTY_NOTICES.md", "licenses/aws-icons-LICENSE",
  "dist/archflow.js", "dist/archflow-mcp.js",
]) check(shipped.has(required), `the tarball has ${required}`);

step(`install into ${work}`);
ok("npm", ["init", "-y"]);
console.log(ok("npm", ["install", "--no-audit", "--no-fund", join(work, packed.filename)]).stdout.trim());
const installed = join(work, "node_modules", pkg.name);
const bin = (name) => join(work, "node_modules/.bin", name);

step("no import of an internal package in the built output");
const internal = /(from\s*|import\s*\(?\s*|require\s*\(\s*)["']@archflow\//;
for (const file of readdirSync(join(installed, "dist"))) {
  if (!file.endsWith(".js")) continue;
  const text = readFileSync(join(installed, "dist", file), "utf8");
  if (internal.test(text)) fail(`dist/${file} imports an internal @archflow/ package`);
}
console.log("  ok  none");

step("version and help");
const versionOut = ok(bin("archflow"), ["--version"]).stdout;
console.log(versionOut.trimEnd());
check(versionOut === `archflow ${pkg.version}\n`, `--version prints archflow ${pkg.version}`);
const help = ok(bin("archflow"), ["--help"]).stdout;
console.log(help.trimEnd());
check(/^ {2}mcp {2}/m.test(help), "--help lists mcp");
check(ok(bin("archflow"), ["check", "--help"]).stdout.startsWith("Usage: archflow check"), "check --help works");
check(ok(bin("archflow"), ["mcp", "--help"]).stdout.startsWith("Usage: archflow mcp"), "mcp --help works");

step("check and export");
const input = join(work, "shop.arch.yaml");
copyFileSync(join(root, "examples/shop.en.arch.yaml"), input);
const checked = ok(bin("archflow"), ["check", "shop.arch.yaml"]);
console.log(`${checked.stdout}${checked.stderr}`.trimEnd());
check(checked.stdout === "✓ no problems found\n", "check reports no problems");

const tsx = join(root, "node_modules/.bin/tsx");
const variants = [[], ["--theme", "dark"], ["--view", "payment"]];
for (const [i, extra] of variants.entries()) {
  const out = (ext) => join(work, `out-${i}.${ext}`);
  ok(bin("archflow"), ["export", "shop.arch.yaml", "--svg", out("svg"), "--html", out("html"), "--png", out("png"), ...extra]);
  const fromSource = join(work, `source-${i}.svg`);
  ok(tsx, [join(root, "packages/cli/src/cli.ts"), "export", input, "--svg", fromSource, ...extra]);
  const label = extra.join(" ") || "(default)";
  check(
    ["svg", "html", "png"].every((ext) => statSync(out(ext)).size > 0),
    `export ${label} wrote svg ${statSync(out("svg")).size}, html ${statSync(out("html")).size}, png ${statSync(out("png")).size} bytes`,
  );
  check(readFileSync(out("svg")).equals(readFileSync(fromSource)), `SVG ${label} is byte-identical to the export from source`);
}

step("standard input");
const piped = ok(bin("archflow"), ["check", "-"], { input: readFileSync(input, "utf8") });
console.log(`${piped.stdout}${piped.stderr}`.trimEnd());
check(piped.stdout === checked.stdout, "check - reports the same as check of the file");

const RESOURCES = {
  "archflow://AGENTS.md": "AGENTS.md",
  "archflow://docs/guide/yaml.md": "docs/guide/yaml.md",
  "archflow://schema/archflow.schema.json": "schema/archflow.schema.json",
};
const DOC = `version: 1
nodes:
  - {id: user, label: User, variant: external}
  - {id: api, label: API server}
edges:
  - "user -> api : | request"
`;

for (const [command, args] of [[bin("archflow-mcp"), []], [bin("archflow"), ["mcp"]]]) {
  const name = [relative(join(work, "node_modules/.bin"), command), ...args].join(" ");
  step(`MCP over stdio: ${name}`);
  const client = new Client({ name: "verify-pack", version: "0" });
  try {
    await client.connect(new StdioClientTransport({ command, args, cwd: work, env, stderr: "inherit" }));
    const server = client.getServerVersion();
    check(server?.version === pkg.version, `initialize: ${server?.name} ${server?.version}`);
    const { tools } = await client.listTools();
    check(tools.length === 4, `tools/list: ${tools.map((t) => t.name).join(", ")}`);
    const { resources } = await client.listResources();
    check(resources.length === 3, `resources/list: ${resources.map((r) => r.uri).join(", ")}`);
    for (const [uri, file] of Object.entries(RESOURCES)) {
      const { contents } = await client.readResource({ uri });
      const text = contents[0]?.text ?? "";
      check(
        text.length > 0 && text === readFileSync(join(root, file), "utf8"),
        `resources/read ${uri}: ${text.length} characters, same as ${file}`,
      );
    }
    const file = join(work, `mcp-${args.length}.arch.yaml`);
    const written = await client.callTool({ name: "diagram_write", arguments: { file, yaml: DOC, create: true } });
    check(!written.isError && existsSync(file), "diagram_write with create: true wrote the file");
    const rendered = await client.callTool({ name: "diagram_render", arguments: { file } });
    const image = rendered.content.find((c) => c.type === "image");
    const png = Buffer.from(image?.data ?? "", "base64");
    check(!rendered.isError && png.subarray(1, 4).toString() === "PNG", `diagram_render returned a PNG of ${png.length} bytes`);
  } catch (e) {
    fail(`${name}: ${e.message}`);
  } finally {
    await client.close();
  }
}

cleanup();
console.log(`\nverify:pack passed${keep ? ` (installed in ${work})` : ""}`);
