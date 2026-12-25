---
tags:
  - project/archflow
  - category/spike
  - feature/diagram-editor
created: 2026-07-24
updated: 2026-07-24
status: measured
type: spike-result
summary: WP0 ELK performance measurement: 500-node/800-edge layered p50 527ms, p95 635ms (over the 300ms guideline). R38 budget reset; R37 scoped execution, worker and last-good mitigations settled
---

# Spike ①: ELK 500-node performance measurement (R38)

> Criterion (09 §2): "the TBD in the §5 budget table is replaced by measured values". → Replaced, as below.

## Measurement environment
- node v25.9.0, elkjs 0.9.3 (`elk.bundled.js`, GWT-compiled JS, **runs synchronously on the main thread**)
- Algorithm `elk.algorithm=layered`, direction RIGHT, `nodeNodeBetweenLayers=80`, `spacing.nodeNode=48`
- Deterministic graph (mulberry32 seed), 15 measured runs after 1 warm-up. Source: `spikes/elk/src/bench.mjs`

## Results (ms)

| Size | min | **p50** | **p95** | max |
|------|-----|---------|---------|-----|
| 100n / 160e | 65.6 | 105.1 | 220.7 | 220.7 |
| 250n / 400e | 174.5 | 238.0 | 289.9 | 289.9 |
| **500n / 800e** | 388.5 | **527.5** | **635.0** | 635.0 |
| 800n / 1300e | 687.2 | 1016.1 | 1165.4 | 1165.4 |

## Interpretation: over the 300ms guideline (R38 triggered)

> [!warning] Global layered on 500 nodes has p50 527ms, which **exceeds the upper guideline (300ms) of 00-DESIGN R38**.
> Break-even: **p50 238ms / p95 290ms at ~250 nodes**, so around 250 nodes is the practical limit of a 300ms budget.

These figures are the cost of "rearranging the whole diagram on every reload". But R37 forbids that path:

## Adopted decision (budget reset)

1. **Run ELK scoped to subtrees without coordinates only** (R37 reaffirmed). In source-of-truth documents most nodes have `position` (placed by a person), and nodes without coordinates number a few to a few dozen per container. A global 500-node rearrangement happens only on "the very first run after AI generated a large batch without coordinates".
2. **Reset performance budget (fixes the TBD in the 09 §5 table)**:
   | Nodes without coordinates | Budget (reload → render) | UX |
   |---|---|---|
   | ≤ 250 | **300ms** | synchronous |
   | 251–500 | **650ms** | keep last-good + spinner after 300ms |
   | > 500 | best-effort | spinner + "large auto layout" banner, keep last-good |
3. **Run elkjs off the main thread in a Web Worker** (studio, WP8). The figures above are synchronous main-thread values, so with a worker **latency is the same but UI frames are not blocked** → independent of the 55fps pan/zoom gate (09 §5).
4. **The adopted option constants** are fixed in one place in the layout package (R36 `layoutFingerprint`): the 4 options above + `elk.layered.considerModelOrder=NODES_AND_EDGES` (respects the array order hint).
5. If it stays over 300ms, follow the R38 procedure: **keep the last-good render + spinner**; a banner suggesting coordinate baking steers toward skipping ELK from the next reload.

## Contract handed to the layout package
- Detect option changes with a `layoutFingerprint(options)` hash → invalidates goldens.
- `layout(subtree)` keeps siblings with coordinates fixed (interactive), places only the nodes without coordinates, then **forcibly overwrites with the original coordinates + AABB push-apart** (R36, processing order = document order).

## Related Documents
- [[00-DESIGN]] R36·R37·R38 · [[09-verification]] §5 performance gate · [[spike-rf-hit]]
