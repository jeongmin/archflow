// WP0 spike ①: measured ELK layered performance (R38)
// Goal: actually measure p50/p95 at 500 nodes, the basis for the "reload <300ms" budget.
// Run: node src/bench.mjs  (needs elkjs installed)
import ELK from "elkjs/lib/elk.bundled.js";
import { performance } from "node:perf_hooks";

// deterministic PRNG (no Math.random, for reproducibility)
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// layered-friendly graph with N nodes / M edges (mostly forward edges → minimal cycles)
function buildGraph(n, m, seed = 42) {
  const rand = mulberry32(seed);
  const children = [];
  for (let i = 0; i < n; i++) {
    children.push({ id: `n${i}`, width: 160, height: 84 });
  }
  const edges = [];
  const seen = new Set();
  let guard = 0;
  while (edges.length < m && guard < m * 20) {
    guard++;
    const a = Math.floor(rand() * n);
    // forward first (forms layers): connect to a later node
    const span = 1 + Math.floor(rand() * Math.min(12, n - a - 1 || 1));
    const b = Math.min(n - 1, a + span);
    if (a === b) continue;
    const key = `${a}->${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ id: `e${edges.length}`, sources: [`n${a}`], targets: [`n${b}`] });
  }
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.layered.spacing.nodeNodeBetweenLayers": "80",
      "elk.spacing.nodeNode": "48",
    },
    children,
    edges,
  };
}

function pct(sorted, p) {
  if (sorted.length === 0) return NaN;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function bench(n, m, runs) {
  const elk = new ELK();
  const durs = [];
  // 1 warm-up run (excludes JIT/GWT init cost)
  await elk.layout(buildGraph(n, m, 1));
  for (let i = 0; i < runs; i++) {
    const g = buildGraph(n, m, 100 + i);
    const t0 = performance.now();
    await elk.layout(g);
    durs.push(performance.now() - t0);
  }
  durs.sort((a, b) => a - b);
  return {
    nodes: n,
    edges: m,
    runs,
    min: +durs[0].toFixed(1),
    p50: +pct(durs, 50).toFixed(1),
    p95: +pct(durs, 95).toFixed(1),
    max: +durs[durs.length - 1].toFixed(1),
  };
}

const cases = [
  [100, 160],
  [250, 400],
  [500, 800],
  [800, 1300],
];

console.log("ELK layered benchmark (node " + process.version + ")");
console.log("case\t\tmin\tp50\tp95\tmax  (ms)");
const results = [];
for (const [n, m] of cases) {
  const r = await bench(n, m, 15);
  results.push(r);
  console.log(`${n}n/${m}e\t${r.min}\t${r.p50}\t${r.p95}\t${r.max}`);
}
console.log("\nJSON:");
console.log(JSON.stringify(results, null, 2));
