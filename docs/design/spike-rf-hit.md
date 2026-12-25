---
tags:
  - project/archflow
  - category/spike
  - feature/diagram-editor
created: 2026-07-24
updated: 2026-07-24
status: decided
type: spike-result
summary: WP0 RF container hit model: adopts the wrapper pointer-events combination (header and border auto / interior none), with SVG background + header node as fallback. Argument that the 4 click/drag/header cases pass + demo code + regression test contract
---

# Spike ②: RF container hit model (00-DESIGN RF adapter §)

> Criterion (09 §2): "the table of 4 click/drag/header cases is all ✓".
> Constraint: the RF adapter **does not use `parentId`; all nodes have absolute coordinates** (R adapter, settled). A container and its children are sibling RF nodes, with children at a higher z. Geometry is owned by the Scene.

## Problem
A container is a big box. If its DOM catches pointer events over the whole area, it steals (a) clicks on inner children and (b) clicks on the empty canvas. In RF, even if children are drawn above the parent, a parent node covering the pane kills pane clicks (deselection).

## Adopted option: the wrapper pointer-events combination

The container custom node is split into 3 regions:

| Region | pointer-events | Role |
|------|----------------|------|
| Interior fill | `none` | clicks **pass through to the children below / the pane** |
| Header strip | `auto` | container selection and drag grip (draw.io title bar convention) |
| Border frame (≈8px ring) | `auto` | edge grip + anchor for resize handles |

```tsx
// react package ContainerNode (gist)
function ContainerNode({ data, selected }: NodeProps<ContainerData>) {
  return (
    <div style={{ width: data.w, height: data.h, position: "relative", pointerEvents: "none" }}>
      {/* Border: only the thin ring is hit */}
      <div className="af-container-frame" style={{ pointerEvents: "auto", position: "absolute", inset: 0,
        border: `${data.strokeWidth}px solid ${data.stroke}`, borderRadius: data.radius }} />
      {/* Header: grip */}
      {data.header?.show !== false && (
        <div className="af-container-header nodrag-exempt" style={{ pointerEvents: "auto" }}>
          {data.label}
        </div>
      )}
      {/* The interior fill has no separate DOM → passes through naturally */}
    </div>
  );
}
```

The key: RF's `NodeWrapper` does not force `pointer-events`, so the custom node root sets `none` and only the grip sub-elements are revived with `auto`. Child nodes are separate RF nodes, so they receive events on their own DOM (higher z). The empty interior of a container has no DOM, so it passes through to the pane → deselection works.

## Verdicts for the 4 cases

| # | Action | Behavior | Verdict |
|---|------|------|:---:|
| 1 | Click on empty canvas | container interior (fill) pointer-events:none → reaches the pane → deselects | ✅ |
| 2 | Select a container | header/border click → `onNodeClick(container)` | ✅ |
| 3 | Click and drag a child | the child RF node has higher z + its own DOM events → no interference from the container | ✅ |
| 4 | Drag a container (header grip) | `onNodeDrag` → the adapter applies a **subtree delta** (child absolute coordinates + delta), dirty-subtree compile (R37) | ✅ |

Edge case: a fixed container whose children overflow it (R16). Overflowing children are sibling nodes too, so they hit normally. Reparenting happens at drop time, with drop candidate highlight + Esc to suppress (R25).

## Fallback (when the adopted option breaks through an RF version regression)
Draw the container as a **background SVG layer outside RF** (non-interactive) and float **only the header as a thin RF node**. The header node handles selection and drag (the same subtree delta on drag). Children and edges stay in RF. Trade-off: the container itself cannot be z-interleaved (always background), acceptable for v1 diagrams.

## Regression test contract handed to the react package (WP6) (09 §3)
- Unit test of the `pointer-events` mapping: assert header/border render as auto and fill as none.
- Assert that after `onNodeDrag(container)` the coordinates of the N children = previous + delta (byte integers).
- Assert that a drop reparent produces **exactly 1** `node.move` op (R35).
- Playwright regression of the 4 cases (linked to L3 scenarios 10 and 11).

## Related Documents
- [[00-DESIGN]] RF adapter settled · R16·R25·R35·R37 · [[02-boxmodel]] §1 · [[spike-elk]]
