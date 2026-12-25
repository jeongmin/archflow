// WP0 스파이크 ① — ELK layered 성능 실측 (R38)
// 목적: "리로드 <300ms" 예산의 근거가 될 500노드 p50/p95 를 실제로 측정.
// 실행: node src/bench.mjs  (elkjs 설치 필요)
import ELK from "elkjs/lib/elk.bundled.js";
import { performance } from "node:perf_hooks";

// 결정적 PRNG (Math.random 미사용 — 재현성)
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// N 노드 / M 엣지의 layered 친화 그래프(전방 엣지 위주 → 사이클 최소)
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
    // 전방 우선(레이어 형성) — 뒤쪽 노드로 연결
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
  // 워밍업 1회 (JIT/GWT init 비용 제외)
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

console.log("ELK layered 성능 실측 (node " + process.version + ")");
console.log("case\t\tmin\tp50\tp95\tmax  (ms)");
const results = [];
for (const [n, m] of cases) {
  const r = await bench(n, m, 15);
  results.push(r);
  console.log(`${n}n/${m}e\t${r.min}\t${r.p50}\t${r.p95}\t${r.max}`);
}
console.log("\nJSON:");
console.log(JSON.stringify(results, null, 2));
