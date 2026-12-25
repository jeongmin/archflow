// gen-schema: regenerates the root schema/archflow.schema.json from core's SCHEMA (SoT).
// Uses Node 25 native TS import. Run: node tooling/gen-schema.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { SCHEMA } = await import(pathToFileURL(join(root, "packages/core/src/schema.ts")).href);
const out = join(root, "schema/archflow.schema.json");
writeFileSync(out, JSON.stringify(SCHEMA, null, 2) + "\n", "utf8");
console.log(`wrote ${out}`);
