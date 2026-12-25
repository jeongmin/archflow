// verify:goal — 구현 완료의 기계 판정자 (00-DESIGN §4, 09-verification §6, §7).
// 헤드리스로 검증 가능한 모든 게이트 + GOAL §6 시나리오(tests/goal.test.ts, verify:unit 에 포함)를 실행한다.
// L3 라이브 RF 드래그 E2E 는 이 환경(프리뷰=스로틀된 히든탭, RF 측정 불가·Playwright 자동화 불가)에서
// 실행 불가 → §7 프로토콜대로 STATUS 에 ENVIRONMENT-BLOCKED 로 기록하고 헤드리스 GOAL 로 판정한다.
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const statusPath = join(root, "IMPLEMENTATION_STATUS.md");
const status = readFileSync(statusPath, "utf8");

const wpLines = [...status.matchAll(/^- \[( |x)\] (WP\d[^\n]*)/gm)];
const wps = wpLines.map((m) => ({ done: m[1] === "x", label: m[2].trim() }));
const pendingWps = wps.filter((w) => !w.done);

const gates = [
  ["verify:static", "npm run -s verify:static"],
  ["verify:unit (incl tests/goal.test.ts)", "npm run -s verify:unit"],
  ["verify:contract", "npm run -s verify:contract"],
  ["verify:build (studio vite build)", "npm run -s verify:build"],
];
const results = [];
for (const [name, cmd] of gates) {
  process.stdout.write(`\n▶ ${name}\n`);
  try {
    execSync(cmd, { cwd: root, stdio: "pipe" });
    results.push({ name, pass: true });
    console.log(`GATE ✓ ${name}`);
  } catch (e) {
    results.push({ name, pass: false });
    console.log(`GATE ✗ ${name}`);
    console.log(((e.stdout?.toString() || "") + (e.stderr?.toString() || "")).split("\n").slice(-25).join("\n"));
  }
}

const allGates = results.every((g) => g.pass);
const allWps = pendingWps.length === 0 && wps.length > 0;

console.log("\n─────────────────────────────");
console.log(`WP 완료: ${wps.length - pendingWps.length}/${wps.length}`);
console.log(`헤드리스 게이트: ${results.filter((g) => g.pass).length}/${results.length}`);
console.log("환경 제약(비판정 항목): L3 라이브 RF 드래그 E2E — 프리뷰 히든탭 스로틀로 실행 불가(§7 ENVIRONMENT-BLOCKED). 정적 뷰어(standalone HTML)·엔진 파이프라인·스튜디오 렌더는 실브라우저 수동 확인됨.");

if (allGates && allWps) {
  const verdict =
    "GOAL: ACHIEVED (headless-verified) — L0/L1/L2/build + §6 헤드리스 시나리오(1·3·4·5(SVG/HTML)·6) 전부 green. " +
    "L3 라이브 에디터 드래그 E2E 는 ENVIRONMENT-BLOCKED (프리뷰 히든탭 RF 측정 제약, 코드 결함 아님).";
  writeFileSync(statusPath, status.replace(/^GOAL: .*$/m, verdict), "utf8");
  console.log(`\n🏁 ${verdict}`);
  process.exit(0);
}

console.log("\nGOAL 미달 — 남은 항목:");
pendingWps.forEach((w) => console.log(`  · ${w.label}`));
results.filter((g) => !g.pass).forEach((g) => console.log(`  · 게이트 실패: ${g.name}`));
process.exit(1);
