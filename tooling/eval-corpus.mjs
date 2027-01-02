#!/usr/bin/env node
// eval:corpus: runs runCheck over a diagram corpus, prints a diagnostic count table and compares it
// with a baseline.
// Run: npm run eval:corpus -- [dir …] [--update] [--baseline <path>]
//   Default directory: examples/  (fixtures/ is not included since it copies the same files. No subdirectories)
//   --update: writes the baseline (keeps existing keys, overwrites only files run now). Without --force it
//             does not write if any cell increased.
//   A new file (not in the baseline) does not count as a regression, but its W4xx total is shown at the
//   end of the row.
//   exit 0 = no cell increased, 1 = some cell increased, 2 = usage error
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "../packages/cli/src/check.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const W4_CODES = ["W401", "W402", "W403", "W404", "W405", "W406", "W407", "W408", "W409", "W410", "W411", "W412"];
const COLS = ["E", "W3xx", ...W4_CODES];

const usage = () => {
  console.error("Usage: npm run eval:corpus -- [dir …] [--update [--force]] [--baseline <path>]");
  process.exit(2);
};

// ── arguments ─────────────────────────────────────────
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

// ── baseline ───────────────────────────────────────
let baseline = {};
if (existsSync(baselinePath)) {
  baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
} else {
  console.log(`(no baseline: ${baselinePath}; create one with --update)\n`);
}

// ── collect files ────────────────────────────────────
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

// ── count ────────────────────────────────────
/** The N in "N crossings". If the message format changes, counted as 1. */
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

// ── compare + table ────────────────────────────────────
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

// ── write baseline ──────────────────────────────────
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
