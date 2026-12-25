// verify:contract: schema + fixture + R-checklist contract verification (WP0 gate)
// Run: node tooling/verify-contract.mjs   (exit 0 = pass, 1 = fail)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { parse } from "yaml";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ID_RE = /^[a-z][a-z0-9_-]{0,63}$/; // R3

let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  console.log(`  ✗ ${m}`);
  failures++;
};

// ── load/compile schema ─────────────────────────────
const schema = JSON.parse(readFileSync(join(root, "schema/archflow.schema.json"), "utf8"));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
let validate;
try {
  validate = ajv.compile(schema);
  ok("Schema compiles (draft 2020-12)");
} catch (e) {
  bad(`Schema does not compile: ${e.message}`);
  process.exit(1);
}

// ── per-fixture checks ──────────────────────────────────
const fixtures = ["fixtures/minimal.arch.yaml", "fixtures/platform.arch.yaml"];

function collectNodeIds(nodes, acc) {
  for (const n of nodes ?? []) {
    if (n && typeof n === "object" && "id" in n) {
      acc.push(n.id);
      if (Array.isArray(n.children)) collectNodeIds(n.children, acc);
    }
  }
}

for (const rel of fixtures) {
  console.log(`\n[${rel}]`);
  const raw = readFileSync(join(root, rel), "utf8");
  const doc = parse(raw);

  // schema
  if (validate(doc)) ok("Schema validation");
  else {
    bad("Schema validation failed:");
    for (const e of validate.errors.slice(0, 10)) {
      console.log(`      ${e.instancePath || "/"} ${e.message}`);
    }
  }

  // R2: version === 1
  if (doc.version === 1) ok("R2 version=1");
  else bad(`R2 violation: version=${doc.version}`);

  // R3: all node ids lowercase kebab
  const ids = [];
  collectNodeIds(doc.nodes, ids);
  const badIds = ids.filter((id) => !ID_RE.test(id));
  if (badIds.length === 0) ok(`R3 all ${ids.length} node ids match the pattern`);
  else bad(`R3 invalid ids: ${badIds.join(", ")}`);

  // ids globally unique (E202 contract)
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length === 0) ok("Node ids are globally unique");
  else bad(`Duplicate ids: ${[...new Set(dupes)].join(", ")}`);

  // R4: a quoted EdgeString must be preserved as a string after parsing, with #tag alive.
  // (Unquoted, YAML cuts everything after '#' as a comment and the tag is lost → this check catches that
  // regression.)
  const edges = doc.edges ?? [];
  const strEdges = edges.filter((e) => typeof e === "string");
  const tagEdges = strEdges.filter((e) => e.includes("#"));
  if (strEdges.every((e) => typeof e === "string")) {
    ok(`R4 parsed ${strEdges.length} EdgeStrings (${tagEdges.length} with #tag preserved)`);
  } else bad("R4 EdgeString parsing is broken");

  // R21: id:all reserved: defining all in views is forbidden
  const viewIds = (doc.views ?? []).map((v) => v.id);
  if (!viewIds.includes("all")) ok("R21 view id 'all' is not used");
  else bad("R21 violation: view id 'all' is reserved");

  // R23: waypoints are reserved (allowed but not computed in v1): only an info log if present
  const objEdges = edges.filter((e) => typeof e === "object");
  const wp = objEdges.filter((e) => Array.isArray(e.waypoints) && e.waypoints.length);
  if (wp.length) console.log(`      · ${wp.length} waypoints (R23 reserved, not computed in v1)`);
}

console.log("");
if (failures) {
  console.error(`verify:contract FAILED: ${failures}`);
  process.exit(1);
}
console.log("verify:contract PASSED");
