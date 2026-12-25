// gen-schema — core 의 SCHEMA(SoT)로부터 루트 schema/archflow.schema.json 재생성.
// Node 25 네이티브 TS import 사용. 실행: node tooling/gen-schema.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { SCHEMA } = await import(pathToFileURL(join(root, "packages/core/src/schema.ts")).href);
const out = join(root, "schema/archflow.schema.json");
writeFileSync(out, JSON.stringify(SCHEMA, null, 2) + "\n", "utf8");
console.log(`wrote ${out}`);
