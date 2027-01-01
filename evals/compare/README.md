---
tags: [project/archflow, category/eval, feature/layout, type/benchmark]
created: 2026-12-20
updated: 2027-01-01
status: active
type: benchmark
summary: A rerunnable comparison benchmark that draws one order-path scenario in Archflow, Mermaid and D2 and measures first-draft diagnostics (W403, W404) and how far existing boxes move across three edits
---

# Archflow · Mermaid · D2 comparison benchmark

Rerun this benchmark whenever you change the layout engine, to check both whether first-draft quality improved and whether edit stability is preserved. The scenario is "order path and fill flow", with 12 leaf boxes, 4 groups and 15 labeled lines.

```bash
python3 evals/compare/run.py /tmp/archflow-compare
```

If D2 (`brew install d2`) or the Mermaid CLI (`MMDC=<path to mmdc>`) is missing, that tool is skipped and only Archflow is measured. To make Mermaid use the system Chrome, also pass `MMDC_PUPPETEER=<puppeteer.json>`.

## Files

| File | Contents |
|---|---|
| `scenario/trade-first.arch.yaml` | The first Archflow source the AI wrote (no outer band). Judge the effect of engine improvements with this file |
| `scenario/trade.arch.yaml` | The final version after two fixes based on the diagnostics (outer band + row, bidirectional lines) |
| `scenario/trade.mmd`, `scenario/trade.d2` | Final Mermaid and D2 versions with the same content |
| `run.py` | Rendering, applying the three edits, measuring SVG coordinates |

## What is measured

- **Test 1**: Archflow `check` diagnostics. W403 is the number of line crossings and W404 the number of label overlaps. Mermaid and D2 have no diagnostics, so compare the PNGs in the output folder by eye.
- **Test 2**: apply, in turn, adding a web client (E1), inserting an order queue between the order service and Bybit REST (E2), and deleting the Telegram notification (E3). At each step, report how far the centers of unchanged leaf boxes moved, as a % of the diagram width, and count the boxes that moved more than 20px.
- **archflow-pinned**: the auto layout result is recorded as leaf `position`s, with position sync moved below the gateway. It reproduces a document that a person has arranged in the editor.

## Results of 2026-12-20

The engine changed in three stages. "Improvement 1" is the commit (`0cb40fb`) that made cross-group lines count in the upper-level layout, and "Improvement 2" is an iterative layout that looks at the actual positions of outer boxes and lays out the inside of each group again.

| Item | Before (`dd517fb`) | Improvement 1 | Improvement 2 |
|---|---|---|---|
| Test 1: W403 / W404 of the first source | 22 / 6 | 13 / 2 | 5 / 2 |
| Test 1: W403 / W404 of the final version | 6 / 0 | 5 / 3 | 9 / 2 |
| W403 / W404 across the 67-file corpus (`eval:corpus`) | 126 / 59 | 78 / 52 | 76 / 54 |
| Test 2: archflow-pinned movement | 0 at every step | 0 at every step | 0 at every step |
| Test 2: boxes moved in archflow-first (E1·E2·E3) | (not measured) | 0·0·10 | 6·3·2 |

Test 2 results for the other tools on the same day are as follows (average movement %, number of boxes moved). Archflow is at Improvement 2.

| Tool | E1 | E2 | E3 |
|---|---|---|---|
| Mermaid 12.2.0 (dagre) | 11.6%, 12/12 | 11.3%, 12/12 | 6.0%, 11/11 |
| D2 0.12.0 (ELK) | 1.9%, 9/12 | 11.2%, 12/12 | 10.3%, 11/11 |
| Archflow band | 2.2%, 4/12 | 1.9%, 4/12 | 0.0%, 0/11 |
| Archflow pinned | 0, 0/12 | 0, 0/12 | 0, 0/11 |

These figures were measured with Korean labels. The scenario now uses English labels: the Archflow figures come out the same, while D2 differs slightly because its boxes follow the label width (2.0%, 12.1% and 11.2% on a rerun on 2026-12-25).

> [!note] What the engine improvements do
> Improvement 1: counts cross-group lines in the upper-level layout (`layout.ts` `edgesAmong`), breaks cycles in document order (`cycleBreaking: MODEL_ORDER`), and places new boxes in a partially pinned group next to the pinned boxes they connect to (`anchorShift`).
> Improvement 2: reads the positions of outside counterparts from the 1st-pass layout result, passes them to the ELK run inside each group as ghost nodes in the first and last layers, and lays out again (`outsideGhosts`). It repeats until the result stops changing (measured 3 to 4 times, at most 6), and layout takes 40–80ms per document.

> [!note] Verdict on Improvement 2
> For documents without positions, the number of boxes that move during an edit went up from 0 to 2–6, because the inside placement now follows the outside positions. Still, the crossings in the first draft dropped from 13 to 5, so it is on by default, favoring a result that reads well. Documents placed by a person are not affected.
> The crossings in the final version went up from 5 to 9 because the document pins the data group between the server and the external services with `band + row`, so lines to the outside go around the data group.
> In this case `check` raises W408 (lines skip over siblings because of the row order), and removing `mode: row` as the hint says brings crossings down from 9 to 5 and label overlaps from 2 to 1.

> [!warning] Limitations
> There is only one scenario, and the same AI wrote the sources for all three tools. Do not generalize from one improved number; read it together with the real-diagram results of `npm run eval:corpus`.

## Results of 2027-01-01: even packing inside groups

Groups whose boxes connect outside them are now packed by `packages/layout/src/pack.ts` instead of by ELK (see [[04-architecture]] §1.3). "Space" is the canvas area divided by the summed area of the leaf boxes.

| Item | Before | After |
|---|---|---|
| `trade-first`: canvas, space, W403 / W404 | 1364×888, 7.51, 5 / 2 | 1364×848, 7.17, 6 / 2 |
| `trade`: canvas, space, W403 / W404 | 1600×592, 5.87, 9 / 2 | 1600×584, 5.79, 4 / 4 |
| Test 2: archflow-first moved (E1·E2·E3) | 6·3·2 | 4·2·2 |
| Test 2: archflow-band moved (E1·E2·E3) | 4·4·0 | 4·4·0 |
| Test 2: archflow-pinned movement | 0 at every step | 0 at every step |

What remains in `trade-first` is the height of its last layer: the external services (4 boxes) and the data group (2 boxes) are both one step after the server, so a layered layout stacks them.

## Related Documents

- [[prompts]]: 8 fixed prompts that measure how well an AI draws from scratch
- [[03-ux]]: the bake contract and edit stability policy
