#!/usr/bin/env node
// eval:corpus — 다이어그램 코퍼스에 runCheck 를 돌려 진단 개수 표를 내고, 기준선과 비교한다.
// 실행: npm run eval:corpus -- [dir …] [--update] [--baseline <path>]
//   기본 디렉터리: examples/  (fixtures/ 는 같은 파일의 사본이라 넣지 않는다. 하위 디렉터리는 보지 않는다)
//   --update: 기준선을 쓴다(기존 키 유지, 이번에 돈 파일만 덮어씀). 늘어난 칸이 있으면 --force 없이는 쓰지 않는다.
//   새 파일(기준선에 없음)은 회귀로 세지 않지만 행 끝에 W4xx 합계를 표시한다.
//   exit 0 = 늘어난 칸 없음, 1 = 늘어난 칸 있음, 2 = 사용법 오류
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "../packages/cli/src/check.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const W4_CODES = ["W401", "W402", "W403", "W404", "W405", "W406", "W407", "W408"];
const COLS = ["E", "W3xx", ...W4_CODES];

const usage = () => {
  console.error("Usage: npm run eval:corpus -- [dir …] [--update [--force]] [--baseline <path>]");
  process.exit(2);
};

// ── 인자 ─────────────────────────────────────────
const argv = process.argv.slice(2);
let update = false;
let force = false;
let baselinePath = join(root, "evals/corpus-baseline.json");
const dirs = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--update") update = true;
  else if (a === "--force") force = true;
  else if (a === "--baseline") {
    const v = argv[++i];
    if (!v) usage();
    baselinePath = resolve(v);
  } else if (a.startsWith("--")) {
    console.error(`Unknown option: ${a}`);
    usage();
  } else dirs.push(resolve(a));
}
if (dirs.length === 0) dirs.push(join(root, "examples"));

// ── 기준선 ───────────────────────────────────────
let baseline = {};
if (existsSync(baselinePath)) {
  baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
} else {
  console.log(`(no baseline: ${baselinePath}; create one with --update)\n`);
}

// ── 파일 수집 ────────────────────────────────────
const files = [];
for (const d of dirs) {
  if (!existsSync(d)) {
    console.error(`No such directory: ${d}`);
    process.exit(2);
  }
  for (const name of readdirSync(d, { withFileTypes: true })) {
    if (name.isFile() && name.name.endsWith(".arch.yaml")) files.push(join(d, name.name));
  }
}
files.sort((a, b) => basename(a).localeCompare(basename(b)));

const keys = files.map((f) => basename(f));
const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
if (dup.length) console.error(`Warning: the same file name appears in several directories (baseline keys collide): ${[...new Set(dup)].join(", ")}`);

// ── 개수 계산 ────────────────────────────────────
/** 교차 N곳의 N. 메시지 형식이 바뀌면 1로 본다. */
function crossCount(message) {
  const m = /^(\d+) edge crossing/.exec(message);
  return m ? Number(m[1]) : 1;
}

function countRow(diagnostics) {
  const row = Object.fromEntries(COLS.map((c) => [c, 0]));
  for (const d of diagnostics) {
    if (d.severity === "error") row.E++;
    if (d.code.startsWith("W3") && d.severity !== "error") row.W3xx++;
    if (W4_CODES.includes(d.code)) {
      row[d.code] += d.code === "W403" ? crossCount(d.message) : 1;
    }
  }
  return row;
}

const results = [];
let crashed = 0;
for (const f of files) {
  const key = basename(f);
  try {
    const r = await runCheck(readFileSync(f, "utf8"), {});
    results.push({ key, row: countRow(r.diagnostics) });
  } catch (e) {
    crashed++;
    console.error(`Failed: ${key}: ${e?.message ?? e}`);
    results.push({ key, row: null });
  }
}

// ── 비교 + 표 ────────────────────────────────────
let increased = 0;
let decreased = 0;
const cell = (cur, base) => {
  if (base === undefined) return String(cur);
  if (cur > base) {
    increased++;
    return `▲${cur - base}`;
  }
  if (cur < base) {
    decreased++;
    return `▼${base - cur}`;
  }
  return String(cur);
};

const table = [["file", ...COLS]];
for (const { key, row } of results) {
  if (!row) {
    table.push([key, ...COLS.map(() => "ERR")]);
    continue;
  }
  const base = baseline[key];
  const w4 = W4_CODES.reduce((sum, c) => sum + row[c], 0);
  const name = base ? key : `${key} (new, W4xx ${w4})`;
  table.push([name, ...COLS.map((c) => cell(row[c], base?.[c]))]);
}
if (results.length === 0) console.log("(no *.arch.yaml files found)");
else {
  const widths = table[0].map((_, i) => Math.max(...table.map((r) => String(r[i]).length)));
  for (const r of table) {
    console.log(r.map((v, i) => (i === 0 ? String(v).padEnd(widths[i]) : String(v).padStart(widths[i]))).join("  "));
  }
}
console.log(`\nIncreased cells: ${increased}` + (decreased ? ` (decreased: ${decreased})` : "") + (crashed ? `, failed: ${crashed}` : ""));

// ── 기준선 쓰기 ──────────────────────────────────
if (update && increased > 0 && !force) {
  console.log("The baseline was not updated because some cells increased. If that is intended, add --force");
} else if (update) {
  for (const { key, row } of results) if (row) baseline[key] = row;
  const sorted = Object.fromEntries(Object.keys(baseline).sort().map((k) => [k, baseline[k]]));
  mkdirSync(dirname(baselinePath), { recursive: true });
  writeFileSync(baselinePath, JSON.stringify(sorted, null, 2) + "\n", "utf8");
  console.log(`Baseline updated: ${baselinePath} (${results.filter((r) => r.row).length} files)`);
}

process.exit(increased > 0 || crashed > 0 ? 1 : 0);
