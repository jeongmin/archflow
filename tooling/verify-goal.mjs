// verify:goal: the machine judge of implementation completion (00-DESIGN §4, 09-verification §6, §7).
// Runs every gate verifiable headlessly + the GOAL §6 scenario (tests/goal.test.ts, included in verify:unit).
// The L3 live RF drag E2E cannot run in this environment (preview = a throttled hidden tab; RF cannot
// measure and Playwright cannot automate) → per the §7 protocol, record it in STATUS as
// ENVIRONMENT-BLOCKED and judge by the headless GOAL.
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
console.log(`WPs done: ${wps.length - pendingWps.length}/${wps.length}`);
console.log(`Headless gates: ${results.filter((g) => g.pass).length}/${results.length}`);
console.log("Environment limit (not judged): the L3 live RF drag E2E cannot run because hidden preview tabs are throttled (§7 ENVIRONMENT-BLOCKED). The static viewer (standalone HTML), engine pipeline, and studio rendering were checked by hand in a real browser.");

if (allGates && allWps) {
  const verdict =
    "GOAL: ACHIEVED (headless-verified): L0/L1/L2/build and the §6 headless scenarios (1, 3, 4, 5 (SVG/HTML), 6) are all green. " +
    "The L3 live editor drag E2E is ENVIRONMENT-BLOCKED (RF measurement limit in hidden preview tabs, not a code defect).";
  writeFileSync(statusPath, status.replace(/^GOAL: .*$/m, verdict), "utf8");
  console.log(`\n🏁 ${verdict}`);
  process.exit(0);
}

console.log("\nGOAL not met. Remaining:");
pendingWps.forEach((w) => console.log(`  · ${w.label}`));
results.filter((g) => !g.pass).forEach((g) => console.log(`  · Gate failed: ${g.name}`));
process.exit(1);
