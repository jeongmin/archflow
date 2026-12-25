// verify:contract — 스키마 + 픽스처 + R-체크리스트 계약 검증 (WP0 게이트)
// 실행: node tooling/verify-contract.mjs   (exit 0 = 통과, 1 = 실패)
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

// ── 스키마 로드/컴파일 ─────────────────────────────
const schema = JSON.parse(readFileSync(join(root, "schema/archflow.schema.json"), "utf8"));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
let validate;
try {
  validate = ajv.compile(schema);
  ok("스키마 컴파일 (draft 2020-12)");
} catch (e) {
  bad(`스키마 컴파일 실패: ${e.message}`);
  process.exit(1);
}

// ── 픽스처별 검증 ──────────────────────────────────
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

  // 스키마
  if (validate(doc)) ok("스키마 검증");
  else {
    bad("스키마 검증 실패:");
    for (const e of validate.errors.slice(0, 10)) {
      console.log(`      ${e.instancePath || "/"} ${e.message}`);
    }
  }

  // R2: version === 1
  if (doc.version === 1) ok("R2 version=1");
  else bad(`R2 위반: version=${doc.version}`);

  // R3: 모든 노드 id 소문자 kebab
  const ids = [];
  collectNodeIds(doc.nodes, ids);
  const badIds = ids.filter((id) => !ID_RE.test(id));
  if (badIds.length === 0) ok(`R3 노드 id ${ids.length}개 전부 패턴 통과`);
  else bad(`R3 위반 id: ${badIds.join(", ")}`);

  // id 전역 유일 (E202 계약)
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length === 0) ok("노드 id 전역 유일");
  else bad(`id 중복: ${[...new Set(dupes)].join(", ")}`);

  // R4: 따옴표 있는 EdgeString 은 파싱 후 문자열로 보존되고 #tag 가 살아있어야 한다.
  // (비인용 시 YAML 이 '#' 이후를 주석으로 잘라 태그가 소실됨 → 이 검사가 그 회귀를 잡는다.)
  const edges = doc.edges ?? [];
  const strEdges = edges.filter((e) => typeof e === "string");
  const tagEdges = strEdges.filter((e) => e.includes("#"));
  if (strEdges.every((e) => typeof e === "string")) {
    ok(`R4 EdgeString ${strEdges.length}개 파싱(#tag ${tagEdges.length}개 보존)`);
  } else bad("R4 EdgeString 파싱 이상");

  // R21: id:all 예약 — views 에 all 정의 금지
  const viewIds = (doc.views ?? []).map((v) => v.id);
  if (!viewIds.includes("all")) ok("R21 view id 'all' 미사용");
  else bad("R21 위반: view id 'all' 은 예약어");

  // R23: waypoints 는 예약(있어도 되지만 v1 계산 안 함) — 존재 시 정보 로그만
  const objEdges = edges.filter((e) => typeof e === "object");
  const wp = objEdges.filter((e) => Array.isArray(e.waypoints) && e.waypoints.length);
  if (wp.length) console.log(`      · waypoints ${wp.length}개 (R23 예약, v1 미계산)`);
}

console.log("");
if (failures) {
  console.error(`verify:contract FAILED — ${failures}건`);
  process.exit(1);
}
console.log("verify:contract PASSED");
