/**
 * Smart guides: 03-ux §4.1 *"while dragging, left/center/right and top/middle/bottom alignment lines
 * with sibling elements (red 1px) + equal spacing detection (shows a gap value label, threshold 6px)"*.
 *
 * ## The guides **snap**
 *
 * The spec sentence only says "alignment lines" and "detection", but if lines are drawn without
 * snapping positions, the user still has to line up pixels by hand, leaving the problem this feature
 * was meant to solve. draw.io and Figma both snap, and what the user asked of this repo was also
 * *"similar to those"*. So this function returns **the lines and the snapped position together**.
 *
 * ## All positions are in absolute (flow) space
 *
 * The RF adapter uses `absolute positions, no parentId` (header comment of `toReactFlow`), so during a
 * drag `node.position` and `scene.nodes[].rect` are in the same space. The parent-relative conversion
 * is done by the commit path (`planFreeMove`): this file need not know it.
 *
 * ## The threshold is in **screen** pixels
 *
 * The caller passes `6 / zoom`. Fixed in flow units, at 37% zoom (the fixture's default fit) 6 flow px
 * becomes 2.2 screen px, which a human hand cannot hit: the ground for reading the spec's "6px" in
 * screen terms.
 *
 * ## Why a pure function
 *
 * This repo has no DOM test environment (vitest `environment: "node"`). With the computation inside the
 * drag handler, nothing would guard the rules: the same style as `escapeStep`, `planAlign` and
 * `planBake`.
 */
import type { NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";

/** §4.1 default threshold (screen px). The caller divides by zoom and passes flow units. */
export const GUIDE_THRESHOLD = 6;

/** Alignment line kind on the main axis: start (left/top), center, end (right/bottom). */
export type GuideKind = "start" | "center" | "end";

export interface Guide {
  /** `"x"` = vertical line (x constant), `"y"` = horizontal line (y constant). */
  axis: "x" | "y";
  /** Coordinate of the line (main axis). */
  at: number;
  /** Segment to draw: covers all matched rectangles (cross axis). */
  from: number;
  to: number;
  kind: GuideKind;
}

export interface Spacing {
  /** Axis the gap lies on. `"x"` = horizontal gap. */
  axis: "x" | "y";
  /** Value to write on the label (integer). */
  gap: number;
  /** Start and end of the gap segment (main axis). */
  from: number;
  to: number;
  /** Cross axis coordinate at which to place the label. */
  at: number;
}

export interface GuidePlan {
  /** Snapped top-left. The input as is if nothing matched. */
  at: Vec2;
  guides: readonly Guide[];
  spacings: readonly Spacing[];
  /** Value snapped to a sibling per axis (`null` if none). Passed as `held` to the next frame. */
  held?: { x: number | null; y: number | null };
  /** Same width/height marks during resize (`planResizeGuides`). Empty during drag. */
  sizes?: readonly SizeMatch[];
}

const EMPTY: GuidePlan = { at: { x: 0, y: 0 }, guides: [], spacings: [] };

/**
 * Extra distance needed to release a snapped spot: half the threshold (3 screen px).
 *
 * If the snap and release distances are equal, every 1px tremor at that boundary bounces the node
 * between the snapped spot and the cursor spot (measured in simulation: with ±1px tremor, 49~65 bounces
 * over a 300px drag). A human hand always trembles.
 */
const RELEASE_RATIO = 0.5;

/**
 * The value to snap to this frame: chosen between new candidates and the one held last frame. `null` if
 * none. Switching to another candidate also requires it to be that much closer (the same tremor happens
 * midway between two candidates).
 */
function holdSnap(raw: number, candidate: number | null, held: number | null | undefined, threshold: number): number | null {
  if (held === null || held === undefined) return candidate;
  const slack = threshold * RELEASE_RATIO;
  const heldDist = Math.abs(held - raw);
  if (heldDist > threshold + slack) return candidate;
  return candidate !== null && Math.abs(candidate - raw) + slack < heldDist ? candidate : held;
}

/** The three candidate lines of a rect (main axis). Order is priority: equal distance, earlier wins. */
function linesOf(r: Rect, axis: "x" | "y"): readonly { kind: GuideKind; at: number }[] {
  const [lo, size] = axis === "x" ? [r.x, r.w] : [r.y, r.h];
  return [
    { kind: "start", at: lo },
    { kind: "center", at: lo + size / 2 },
    { kind: "end", at: lo + size },
  ];
}

/** Do two rectangles overlap on the cross axis? Decides whether they count as the same row/column. */
function overlapsCross(a: Rect, b: Rect, axis: "x" | "y"): boolean {
  const [aLo, aHi, bLo, bHi] =
    axis === "x" ? [a.y, a.y + a.h, b.y, b.y + b.h] : [a.x, a.x + a.w, b.x, b.x + b.w];
  return aLo < bHi && bLo < aHi;
}

/**
 * The best snap on one axis: the closest among the three lines of the moving rect × the three lines of
 * the siblings.
 *
 * At equal distance, `linesOf` order (start → center → end) wins. Determinism is needed to stop jitter:
 * with a trembling hand the snap target must not change per frame.
 */
function bestSnap(
  moving: Rect,
  siblings: readonly Rect[],
  axis: "x" | "y",
  threshold: number,
): { delta: number; kind: GuideKind } | null {
  let best: { delta: number; kind: GuideKind; dist: number } | null = null;
  for (const mine of linesOf(moving, axis)) {
    for (const sib of siblings) {
      for (const theirs of linesOf(sib, axis)) {
        const delta = theirs.at - mine.at;
        const dist = Math.abs(delta);
        if (dist > threshold) continue;
        if (best === null || dist < best.dist) best = { delta, kind: mine.kind, dist };
      }
    }
  }
  return best === null ? null : { delta: best.delta, kind: best.kind };
}

/**
 * Collects the lines that match exactly **after** snapping: what must be drawn is the "snap result", not
 * "candidates".
 *
 * Siblings sharing a line are merged into one, with the segment widened to all of them (including the
 * moving one). There is no measured evidence, but the reason is clear: three left-aligned items drawn as
 * three overlapping lines only get thicker without adding information.
 */
function guidesAt(moved: Rect, siblings: readonly Rect[], axis: "x" | "y", eps: number): Guide[] {
  const out = new Map<string, Guide>();
  for (const mine of linesOf(moved, axis)) {
    for (const sib of siblings) {
      for (const theirs of linesOf(sib, axis)) {
        if (Math.abs(theirs.at - mine.at) > eps) continue;
        const key = `${mine.kind}@${Math.round(theirs.at)}`;
        // The segment is on the cross axis: for a vertical line (axis "x") it covers the y range.
        const [mLo, mHi] = axis === "x" ? [moved.y, moved.y + moved.h] : [moved.x, moved.x + moved.w];
        const [sLo, sHi] = axis === "x" ? [sib.y, sib.y + sib.h] : [sib.x, sib.x + sib.w];
        const cur = out.get(key);
        out.set(key, {
          axis,
          at: theirs.at,
          kind: mine.kind,
          from: Math.min(cur?.from ?? Infinity, mLo, sLo),
          to: Math.max(cur?.to ?? -Infinity, mHi, sHi),
        });
      }
    }
  }
  return [...out.values()];
}

/**
 * Equal spacing: when the moving rect **has neighbors on both sides**, make the two gaps equal.
 *
 * Only this case of §4.1 "equal spacing detection" is implemented. The branch that mimics a gap from
 * elsewhere (Figma's broad definition) was left out: tucking between neighbors is what people actually
 * do, and the broad branch explodes the candidates so you cannot tell from the screen which gap was
 * chosen.
 *
 * Only siblings that overlap on the cross axis (same row/column) are considered. People do not read a
 * "gap" to something that does not overlap.
 *
 * **Two guards were removed** (the mutant sweep let both survive, so they were examined). This function
 * is called only after `bestSnap` returns `null` on that axis, meaning **not a single** line pair is
 * within the threshold. But if `gapBefore = lo(moved) - hi(before)` were within the threshold, my start
 * and its end would be within the threshold and `bestSnap` would have caught it. So on reaching here
 * **both gaps exceed the threshold**, and:
 * - `gap <= 0` is impossible (the gap is larger than the threshold)
 * - `band.length < 2` is subsumed by the later `before === undefined || after === undefined`
 */
function equalSpacing(
  moved: Rect,
  siblings: readonly Rect[],
  axis: "x" | "y",
  threshold: number,
): { delta: number; spacings: Spacing[] } | null {
  const band = siblings.filter((s) => overlapsCross(moved, s, axis));
  const lo = (r: Rect): number => (axis === "x" ? r.x : r.y);
  const hi = (r: Rect): number => (axis === "x" ? r.x + r.w : r.y + r.h);
  // The neighbor immediately left (above) and right (below) of the moving one.
  const before = band.filter((s) => hi(s) <= lo(moved)).sort((a, b) => hi(b) - hi(a))[0];
  const after = band.filter((s) => lo(s) >= hi(moved)).sort((a, b) => lo(a) - lo(b))[0];
  if (before === undefined || after === undefined) return null;
  const gapBefore = lo(moved) - hi(before);
  const gapAfter = lo(after) - hi(moved);
  // To make the two gaps equal, move by (gapAfter - gapBefore) / 2.
  const delta = (gapAfter - gapBefore) / 2;
  if (Math.abs(delta) > threshold) return null;
  const gap = Math.round((gapBefore + gapAfter) / 2);
  // Place the label at the cross axis center of the two gap segments.
  const at = axis === "x" ? moved.y + moved.h / 2 : moved.x + moved.w / 2;
  return {
    delta,
    spacings: [
      { axis, gap, from: hi(before), to: hi(before) + gap, at },
      { axis, gap, from: hi(moved) + delta, to: hi(moved) + delta + gap, at },
    ],
  };
}

/** The grid of grid snap (§4.1). [[settings]] decides the spacing. */
export interface DragGrid {
  step: number;
  /** Grid origin (absolute): parent content box for the position, so file values are multiples. */
  origin: Vec2;
  /** Where the drag started. Given only when moving within the same parent (`snapToGrid`). */
  start?: Vec2;
}

/**
 * Snaps one axis to the grid.
 *
 * **An axis moved less than half a cell stays at its start.** Auto layout nodes are usually off the
 * grid, so if y jumped to the grid on a horizontal drag, a lined-up row would go off. A 1px tremor is
 * not a move either.
 */
export function snapToGrid(v: number, step: number, origin = 0, start?: number): number {
  if (start !== undefined && Math.abs(v - start) < step / 2) return start;
  return Math.round((v - origin) / step) * step + origin;
}

/**
 * Guides + snap for one frame of a drag.
 *
 * With `disabled`, **nothing is computed** (holding `Mod` = do not assist: reassigned in R25, enforced
 * in [[Canvas]] `noAssistFrom`). An empty plan is returned, so the caller uses the position as is.
 *
 * If alignment snap matches, equal spacing **yields** on that axis: combining two different deltas
 * lands where neither matches. Alignment lines are more visible, so they take priority.
 *
 * **The grid comes last on each axis.** The intent to align with a sibling is more specific than the
 * grid, and if the sibling is off the grid both cannot be satisfied.
 *
 * **The grid is given only on drop** (the caller does not pass `grid` on frames). Snapping while
 * dragging makes the node not follow the cursor and jump cell by cell, so the screen looks shaky (user
 * feedback). On drop it moves at most half a cell.
 */
export function planSmartGuides(args: {
  moving: Rect;
  siblings: readonly Rect[];
  /** Flow units. The caller makes it from screen px ÷ zoom. */
  threshold?: number;
  disabled?: boolean;
  grid?: DragGrid;
  /** `GuidePlan.held` of the previous frame. */
  held?: { x: number | null; y: number | null } | null;
}): GuidePlan {
  const { moving, siblings, threshold = GUIDE_THRESHOLD, disabled = false, grid } = args;
  if (disabled || (siblings.length === 0 && grid === undefined)) return { ...EMPTY, at: { x: moving.x, y: moving.y } };
  const at = { x: moving.x, y: moving.y };
  const guides: Guide[] = [];
  const spacings: Spacing[] = [];
  const held: { x: number | null; y: number | null } = { x: null, y: null };
  for (const axis of ["x", "y"] as const) {
    // Alignment first: if it matches, equal spacing is not considered on this axis.
    const delta = (bestSnap(moving, siblings, axis, threshold) ?? equalSpacing(moving, siblings, axis, threshold))?.delta;
    held[axis] = holdSnap(moving[axis], delta === undefined ? null : moving[axis] + delta, args.held?.[axis], threshold);
    if (held[axis] !== null) at[axis] = held[axis];
    else if (grid !== undefined) at[axis] = snapToGrid(at[axis], grid.step, grid.origin[axis], grid.start?.[axis]);
  }
  // Fold to integers: the commit path forbids decimal positions (§10.2 "numbers are rounded").
  at.x = Math.round(at.x);
  at.y = Math.round(at.y);
  const moved: Rect = { x: at.x, y: at.y, w: moving.w, h: moving.h };
  // Collect again after rounding: if folding 0.5 shifts lines, drawn line and real spot differ.
  // eps 1 is the width that allows only that rounding error (it must differ from the threshold).
  for (const axis of ["x", "y"] as const) {
    const lines = guidesAt(moved, siblings, axis, 1);
    guides.push(...lines);
    // Equal-spacing labels are remeasured at the **placed spot**: while held, this frame may have none.
    if (held[axis] !== null && lines.length === 0) spacings.push(...(equalSpacing(moved, siblings, axis, 1)?.spacings ?? []));
  }
  return { at, guides, spacings, held };
}


/**
 * Siblings that can be guide partners: nodes **of the same parent, visible, not itself or a
 * descendant**.
 *
 * `hidden` is excluded: a red line attached to something invisible looks like magic to the user (the
 * `bakeRectOf` of #81, by contrast, had to **include** hidden, because that bakes positions while this
 * is visible guidance).
 *
 * Why descendants are excluded: dragging a container moves its children with it, so relative distances
 * do not change, and an always-on line is not information.
 */
export function guideSiblings(
  model: ResolvedModel | null,
  scene: Scene | null,
  nodeId: NodeId,
  exclude: ReadonlySet<NodeId>,
): Rect[] {
  const parentId = model?.nodes.get(nodeId)?.parentId ?? null;
  if (scene === null) return [];
  const out: Rect[] = [];
  for (const n of scene.nodes) {
    if (n.id === nodeId || exclude.has(n.id) || n.hidden) continue;
    if ((model?.nodes.get(n.id)?.parentId ?? null) !== parentId) continue;
    out.push(n.rect);
  }
  return out;
}

// ── Resize: matching width and height (§3.2) ───────────────────────────

/**
 * Size match mark: **siblings that came to have the same width (or height)** as the node being resized.
 *
 * Unlike alignment lines it cannot be shown with one line: equal width is a property of separate
 * rectangles, so each needs its own dimension line for "these are equal" to read. So a list of
 * rectangles is carried.
 */
export interface SizeMatch {
  /** `"w"` = equal width (dimension line horizontal on top), `"h"` = equal height (vertical left). */
  dim: "w" | "h";
  /** The matched value (integer). Written on the label as is. */
  value: number;
  /** Rects to draw dimension lines on; the first is the node being resized (the snapped rect). */
  rects: readonly Rect[];
}

export interface ResizeGuidePlan {
  /** Snapped rect. Input as is if nothing matched (not folded to integers: the commit rounds). */
  rect: Rect;
  sizes: readonly SizeMatch[];
  /** Value snapped to a sibling size (`null` if none). Passed as `held` to the next frame. */
  held?: { w: number | null; h: number | null };
}

/**
 * Same width/height snap for one resize frame: 03-ux §3.2 *"same W/H matching guide during resize"*.
 *
 * ## Only the **axis whose size changed**
 *
 * If dragging only the bottom handle also snapped the width because it happened to be 4px off a
 * sibling, an edge the user never touched would move. So candidates are sought only when that axis's
 * size differs from `start`.
 *
 * ## Keep the moving edge
 *
 * While dragging the left handle the right edge is fixed (RF `NodeResizer` provides it so). Pushing the
 * right edge to match the width would make the fixed edge appear to move: so if the right edge of
 * `start` equals the current right edge, move the left edge (x). The check is not an origin comparison
 * (`x !== start.x`) because on a frame where the left handle returns near its start the origins become
 * equal and the wrong edge is pushed.
 *
 * ## Never snap below the minimum size
 *
 * The commit enforces the minimum with `clampSize`. Snapping to a smaller sibling width would show
 * snapped on screen while the file records a different value: such candidates are excluded from the
 * start.
 *
 * With two candidates at equal distance, the **smaller value** wins (determinism, same reason as
 * `bestSnap`).
 *
 * ## With no sibling to snap to, the grid (§4.1)
 *
 * The **size**, not the edge position, is made a multiple of the spacing. Inside an auto parent
 * positions are ignored, so there is no grid to align edges to, but size is respected. When the
 * position is on the grid, both methods give the same result.
 */
export function planResizeGuides(args: {
  rect: Rect;
  /** Rect at resize start. Determines which axis and which edge is moving. */
  start: Rect;
  siblings: readonly Rect[];
  /** Flow units. The caller makes it from screen px ÷ zoom. */
  threshold?: number;
  disabled?: boolean;
  /** Minimum size of the commit path (`minSizeOf`). Values below it are not snapped to. */
  min?: { w: number; h: number };
  /** Grid spacing (§4.1). No grid snap without it: given only on drop, as with drag. */
  step?: number;
  /** `ResizeGuidePlan.held` of the previous frame. */
  held?: { w: number | null; h: number | null } | null;
}): ResizeGuidePlan {
  const { start, siblings, threshold = GUIDE_THRESHOLD, disabled = false, min = { w: 0, h: 0 }, step } = args;
  const rect = { ...args.rect };
  if (disabled || (siblings.length === 0 && step === undefined)) return { rect, sizes: [] };
  const sizes: SizeMatch[] = [];
  const held: { w: number | null; h: number | null } = { w: null, h: null };
  for (const dim of ["w", "h"] as const) {
    const size = rect[dim];
    if (Math.abs(size - start[dim]) < 0.5) continue; // This axis was not touched
    let best: number | null = null;
    for (const sib of siblings) {
      const v = sib[dim];
      if (v < min[dim]) continue;
      const dist = Math.abs(v - size);
      if (dist > threshold) continue;
      const bestDist = best === null ? Infinity : Math.abs(best - size);
      if (dist < bestDist || (dist === bestDist && v < best!)) best = v;
    }
    best = held[dim] = holdSnap(size, best, args.held?.[dim], threshold);
    const matched = best !== null;
    // Minimum size is enforced by the commit: going below it on the grid splits screen and file.
    if (best === null && step !== undefined) best = Math.max(min[dim], snapToGrid(size, step, 0, start[dim]));
    if (best === null) continue;
    // Which edge is fixed: if the end edge (right/bottom) is at its start, the start edge is moving.
    const pos = dim === "w" ? "x" : "y";
    const endFixed = Math.abs(rect[pos] + size - (start[pos] + start[dim])) < 0.5;
    if (endFixed) rect[pos] = rect[pos] + size - best;
    rect[dim] = best;
    if (!matched) continue; // The grid has no partner to show
    const value = best;
    sizes.push({ dim, value, rects: [rect, ...siblings.filter((s) => Math.abs(s[dim] - value) < 0.5)] });
  }
  // `rects[0]` points to the same object: if both axes snap, both see the final rect.
  return { rect, sizes, held };
}
