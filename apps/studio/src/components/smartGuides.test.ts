/**
 * Smart guides (§4.1): alignment lines, snap, equal spacing.
 *
 * This file locks four contracts:
 * 1. **It snaps**: not only drawing lines (else the user still lines up pixels by hand).
 * 2. **The drawn lines are the snap result**, not candidates. A line off from the final spot is a lie.
 * 3. **Determinism**: if the answer changes each frame among equidistant candidates, hand tremor makes
 *    the screen jump.
 * 4. **Integer positions**: the commit path forbids decimals (§10.2).
 */
import { describe, expect, it } from "vitest";
import type { Rect } from "@archflow/core";
import { GUIDE_THRESHOLD, planResizeGuides, planSmartGuides, snapToGrid, type DragGrid } from "./smartGuides.js";

const r = (x: number, y: number, w = 100, h = 50): Rect => ({ x, y, w, h });
const plan = (moving: Rect, siblings: Rect[], opts: { threshold?: number; disabled?: boolean } = {}) =>
  planSmartGuides({ moving, siblings, ...opts });

describe("alignment snap", () => {
  it("snaps the left edge within the threshold", () => {
    const p = plan(r(103, 300), [r(100, 100)]);
    expect(p.at).toEqual({ x: 100, y: 300 });
  });

  it("does not snap outside the threshold, and draws no line", () => {
    const p = plan(r(120, 300), [r(100, 100)]);
    expect(p.at).toEqual({ x: 120, y: 300 });
    expect(p.guides).toEqual([]);
  });

  it("boundary: snaps at exactly the threshold, not at 1 beyond", () => {
    expect(plan(r(100 + GUIDE_THRESHOLD, 300), [r(100, 100)]).at.x).toBe(100);
    expect(plan(r(100 + GUIDE_THRESHOLD + 1, 300), [r(100, 100)]).at.x).toBe(100 + GUIDE_THRESHOLD + 1);
  });

  it("aligns centers too: checks all three left/center/right candidates", () => {
    // Sibling center = 200 (x 100..300), mine = 198 → +2 center snap.
    const p = plan(r(148, 300), [r(100, 100, 200, 50)]);
    expect(p.at.x).toBe(150);
  });

  /**
   * **An edge matching a center is a guide too**: Figma and draw.io do that. Below, my left edge snaps to
   * a sibling's center line (delta +1). First written as "nothing matches" and refuted.
   */
  it("catches my edge snapping to a sibling center too", () => {
    const p = plan(r(200, 300), [r(151, 100)]); // Sibling center=201, my start=200
    expect(p.at.x).toBe(201);
    expect(p.guides.find((g) => g.axis === "x")!.kind).toBe("start");
  });

  it("aligns right edges (end) too", () => {
    // Sibling end = 200. Matching my end to it gives x = 100.
    const p = plan(r(103, 300), [r(150, 100, 50, 50)]); // Sibling x=150..200
    // 47 from start (150), 3 between end (200) and my end (203) → end wins
    expect(p.at.x).toBe(100);
  });

  it("the two axes match independently", () => {
    const p = plan(r(103, 204), [r(100, 200)]);
    expect(p.at).toEqual({ x: 100, y: 200 });
  });

  it("nothing happens without siblings", () => {
    const p = plan(r(103, 300), []);
    expect(p).toEqual({ at: { x: 103, y: 300 }, guides: [], spacings: [] });
  });

  it("**holding `Mod` (disabled) skips the computation entirely**: reassigned in R25", () => {
    const p = plan(r(101, 101), [r(100, 100)], { disabled: true });
    expect(p).toEqual({ at: { x: 101, y: 101 }, guides: [], spacings: [] });
  });

  it("the threshold is injected: the caller passes the value divided by zoom", () => {
    expect(plan(r(115, 300), [r(100, 100)], { threshold: 20 }).at.x).toBe(100);
    expect(plan(r(115, 300), [r(100, 100)], { threshold: 2 }).at.x).toBe(115);
  });
});

describe("the drawn line is the snap result", () => {
  it("emits the line after snapping: it sits at the snapped position", () => {
    // Sibling x 150..190. My center (153) is closest to sibling start (150), at -3 → x = 100.
    const p = plan(r(103, 300), [r(150, 100, 40, 50)]);
    expect(p.at.x).toBe(100);
    const xs = p.guides.filter((g) => g.axis === "x");
    expect(xs).toHaveLength(1);
    expect(xs[0]!.at).toBe(150);
    expect(xs[0]!.kind).toBe("center"); // The drawn line is the one used for the snap
  });

  /**
   * **With equal widths three lines match at once**: matching the left also matches center and right. Three
   * lines are fact, not noise, and Figma shows several too. First written as 1 and refuted.
   */
  it("matching the left of an equal-width sibling shows all three lines", () => {
    const p = plan(r(103, 300), [r(100, 100)]);
    const xs = p.guides.filter((g) => g.axis === "x");
    expect(xs.map((g) => [g.kind, g.at]).sort()).toEqual([
      ["center", 150],
      ["end", 200],
      ["start", 100],
    ]);
  });

  it("the line segment covers **both** of the matched rectangles", () => {
    const p = plan(r(103, 300), [r(100, 100)]); // Sibling y 100..150, me y 300..350
    const g = p.guides.find((x) => x.axis === "x" && x.kind === "start")!;
    expect(g.from).toBe(100);
    expect(g.to).toBe(350);
  });

  it("several siblings sharing a line are merged into **one line**", () => {
    const p = plan(r(103, 500), [r(100, 100), r(100, 200), r(100, 300)]);
    const xs = p.guides.filter((g) => g.axis === "x" && g.kind === "start");
    expect(xs).toHaveLength(1);
    expect(xs[0]!.from).toBe(100); // The topmost sibling
    expect(xs[0]!.to).toBe(550); // My bottom end
  });

  it("no line on an axis that did not match", () => {
    const p = plan(r(103, 999), [r(100, 100)]);
    expect(p.guides.filter((g) => g.axis === "y")).toEqual([]);
  });
});

describe("equal spacing", () => {
  it("makes the two gaps equal when there are neighbors on both sides", () => {
    // A: 0..100, B: 300..400. The middle slot is 150..250 (gaps 50/50).
    const p = plan(r(146, 0), [r(0, 0), r(300, 0)]);
    expect(p.at.x).toBe(150);
    expect(p.spacings.map((s) => s.gap)).toEqual([50, 50]);
  });

  it("the gap label value is the actual gap", () => {
    const p = plan(r(146, 0), [r(0, 0), r(300, 0)]);
    for (const s of p.spacings) expect(s.to - s.from).toBe(s.gap);
  });

  it("applies no equal spacing outside the threshold", () => {
    const p = plan(r(120, 0), [r(0, 0), r(300, 0)]);
    expect(p.at.x).toBe(120);
    expect(p.spacings).toEqual([]);
  });

  it("**a sibling not overlapping on the cross axis is not a neighbor**: people do not read a gap there", () => {
    const p = plan(r(146, 0), [r(0, 900), r(300, 900)]);
    expect(p.at.x).toBe(146);
    expect(p.spacings).toEqual([]);
  });

  it("a neighbor on only one side is not equal spacing", () => {
    const p = plan(r(146, 0), [r(0, 0)]);
    expect(p.spacings).toEqual([]);
  });

  it("emits nothing when overlapping (gap ≤ 0)", () => {
    const p = plan(r(50, 0), [r(0, 0), r(60, 0)]);
    expect(p.spacings).toEqual([]);
  });

  /**
   * **Alignment beats equal spacing.** If they ask for different deltas they cannot be combined: combining
   * lands where neither matches. Alignment lines are more visible, so they take priority.
   */
  it("equal spacing yields when alignment matches on the same axis", () => {
    // A: 0..100 (y 0..50), B: 300..400. The middle is 150. But A's end (100) is close to my start.
    const p = plan(r(103, 0), [r(0, 0), r(300, 0)]);
    expect(p.at.x).toBe(100); // Alignment snap
    expect(p.spacings).toEqual([]); // No equal spacing emitted
  });
});

describe("holes exposed by the mutant sweep", () => {
  /**
   * **For equidistant ties the earlier candidate wins** (`linesOf` order start → center → end). With `<=`
   * the later one would win, and then as hand tremor makes the distance go back and forth the snap target
   * changes every frame: the screen jumps.
   */
  it("start wins when start and center are equidistant", () => {
    // Sibling end = 100. Moving (w=12) x=97 → start 97(+3), center 103(-3): exactly equidistant.
    const p = plan(r(97, 300, 12, 50), [r(0, 300, 100, 50)]);
    expect(p.at.x).toBe(100); // start won (center would give 94)
    expect(p.guides.find((g) => g.axis === "x")!.kind).toBe("start");
  });

  /**
   * **When both alignment and equal spacing match, they must not be summed.** Adding deltas lands where
   * neither matches. The earlier test had equal spacing outside the threshold and missed this path.
   */
  it("uses only the alignment delta even when both are within the threshold", () => {
    const p = plan(r(148, 0), [
      r(0, 0), // Equal-spacing left neighbor (0..100)
      r(300, 0), // Equal-spacing right neighbor (300..400)
      r(145, 900), // Not in the **equal-spacing band** (no cross axis overlap) but still an alignment partner
    ]);
    expect(p.at.x).toBe(145); // Alignment (-3) only
    expect(p.spacings).toEqual([]); // Equal spacing (+2) was not added
  });

  /**
   * The equal-spacing delta is `(gapAfter - gapBefore) / 2`, so an **odd difference gives half a pixel**.
   * Without rounding, decimal positions flow into the commit path (forbidden by §10.2).
   */
  it("rounds to an integer even when equal spacing yields half a pixel", () => {
    // A 0..100, moving 120..220, B 247..347 → gapBefore 20, gapAfter 27, delta 3.5
    const p = plan(r(120, 0), [r(0, 0), r(247, 0)]);
    expect(p.at.x).toBe(124);
    expect(Number.isInteger(p.at.x)).toBe(true);
  });
});

describe("invariants", () => {
  it("positions are always integers: the commit path forbids decimals (§10.2)", () => {
    const p = plan({ x: 146.4, y: 12.7, w: 100, h: 50 }, [r(0, 0), r(300, 0)]);
    expect(Number.isInteger(p.at.x)).toBe(true);
    expect(Number.isInteger(p.at.y)).toBe(true);
  });

  it("a snap never moves beyond the threshold: a node must not teleport", () => {
    const moving = r(103, 304);
    const p = plan(moving, [r(100, 100), r(500, 300)]);
    expect(Math.abs(p.at.x - moving.x)).toBeLessThanOrEqual(GUIDE_THRESHOLD + 1);
    expect(Math.abs(p.at.y - moving.y)).toBeLessThanOrEqual(GUIDE_THRESHOLD + 1);
  });

  it("the same input gives the same answer: hand tremor does not make the screen jump", () => {
    const args = { moving: r(103, 204), siblings: [r(100, 200), r(100, 200)] };
    expect(planSmartGuides(args)).toEqual(planSmartGuides(args));
  });

  it("feeding an already matched position again leaves it unchanged (idempotent)", () => {
    const once = plan(r(103, 300), [r(100, 100)]);
    const twice = plan({ ...once.at, w: 100, h: 50 }, [r(100, 100)]);
    expect(twice.at).toEqual(once.at);
  });
});

describe("same width and height on resize (§3.2, #86)", () => {
  const start = r(0, 0, 100, 50);
  const resize = (rect: Rect, siblings: Rect[], opts: { disabled?: boolean; min?: { w: number; h: number } } = {}) =>
    planResizeGuides({ rect, start, siblings, threshold: 6, ...opts });

  it("right handle: the width snaps to a sibling width and the left edge stays", () => {
    const p = resize(r(0, 0, 156, 50), [r(300, 0, 160, 80)]);
    expect(p.rect).toEqual(r(0, 0, 160, 50));
    expect(p.sizes).toEqual([{ dim: "w", value: 160, rects: [r(0, 0, 160, 50), r(300, 0, 160, 80)] }]);
  });

  it("left handle: moves x with the right edge (100) fixed", () => {
    // Dragged the left edge to -57: x=-57, w=157. Snapping to 160 gives x=-60.
    const p = resize(r(-57, 0, 157, 50), [r(300, 0, 160, 80)]);
    expect(p.rect).toEqual(r(-60, 0, 160, 50));
    expect(p.rect.x + p.rect.w).toBe(100);
  });

  it("top handle: moves y with the bottom edge fixed", () => {
    const p = resize(r(0, -28, 100, 78), [r(300, 0, 40, 80)]);
    expect(p.rect).toEqual(r(0, -30, 100, 80));
    expect(p.sizes.map((s) => s.dim)).toEqual(["h"]);
  });

  it("an untouched axis does not snap: dragging only the bottom handle must not move the width", () => {
    // Width 100 is within the threshold of sibling width 104, but the width stays at its start value.
    const p = resize(r(0, 0, 100, 120), [r(300, 0, 104, 300)]);
    expect(p.rect).toEqual(r(0, 0, 100, 120));
    expect(p.sizes).toEqual([]);
  });

  it("corner handle: both axes snap together, and both marks point at the final rect", () => {
    const p = resize(r(0, 0, 157, 83), [r(300, 0, 160, 300), r(0, 300, 40, 80)]);
    expect(p.rect).toEqual(r(0, 0, 160, 80));
    expect(p.sizes.map((s) => [s.dim, s.value, s.rects[0]])).toEqual([
      ["w", 160, r(0, 0, 160, 80)],
      ["h", 80, r(0, 0, 160, 80)],
    ]);
  });

  it("all siblings of the same width are included in the marks", () => {
    const p = resize(r(0, 0, 158, 50), [r(300, 0, 160, 10), r(600, 0, 160, 90), r(900, 0, 120, 50)]);
    expect(p.sizes[0]!.rects).toHaveLength(3);
  });

  it("stays unchanged outside the threshold", () => {
    const p = resize(r(0, 0, 150, 50), [r(300, 0, 160, 80)]);
    expect(p.rect).toEqual(r(0, 0, 150, 50));
    expect(p.sizes).toEqual([]);
  });

  it("the smaller value wins at equal distance: the answer does not change per frame", () => {
    const sibs = [r(300, 0, 164, 80), r(600, 0, 156, 80)];
    expect(resize(r(0, 0, 160, 50), sibs).rect.w).toBe(156);
    expect(resize(r(0, 0, 160, 50), [...sibs].reverse()).rect.w).toBe(156);
  });

  it("does not snap to sibling widths below the minimum: disagreeing with clampSize would mislead", () => {
    const p = resize(r(0, 0, 63, 50), [r(300, 0, 60, 80)], { min: { w: 62, h: 0 } });
    expect(p.rect.w).toBe(63);
  });

  it("does nothing when disabled (Mod held)", () => {
    const p = resize(r(0, 0, 156, 50), [r(300, 0, 160, 80)], { disabled: true });
    expect(p.rect).toEqual(r(0, 0, 156, 50));
    expect(p.sizes).toEqual([]);
  });

  it("does not mutate the input rect", () => {
    const input = r(0, 0, 156, 50);
    resize(input, [r(300, 0, 160, 80)]);
    expect(input).toEqual(r(0, 0, 156, 50));
  });
});

describe("grid snap (§4.1)", () => {
  const drag = (moving: Rect, siblings: Rect[], grid: Partial<DragGrid> = {}, disabled = false) =>
    planSmartGuides({ moving, siblings, disabled, grid: { step: 8, origin: { x: 0, y: 0 }, ...grid } });

  it("snaps to the grid even without siblings", () => {
    expect(drag(r(101, 203), []).at).toEqual({ x: 104, y: 200 });
  });

  it("the origin is the parent content box: relative positions written to the file become multiples", () => {
    const origin = { x: 16, y: 45 };
    const { at } = drag(r(101, 203), [], { origin });
    expect([(at.x - origin.x) % 8, (at.y - origin.y) % 8]).toEqual([0, 0]);
  });

  it("sibling alignment beats the grid; only unmatched axes snap to the grid", () => {
    const p = drag(r(105, 303), [r(103, 100)]);
    expect(p.at).toEqual({ x: 103, y: 304 });
    expect(p.guides.every((g) => g.axis === "x")).toBe(true); // No lines are drawn for the grid
  });

  it("an axis moved less than half a cell keeps its off-grid start: a horizontal drag does not jump y", () => {
    const start = { x: 37, y: 37 };
    expect(drag(r(90, 39), [], { start }).at).toEqual({ x: 88, y: 37 });
    expect(drag(r(90, 41), [], { start }).at.y).toBe(40);
  });

  it("holding Mod turns off the grid too", () => {
    expect(drag(r(101, 203), [], {}, true).at).toEqual({ x: 101, y: 203 });
  });

  it("spacing 1 (snap off) is the same as integer rounding", () => {
    for (const v of [10.2, 10.5, -3.6]) expect(snapToGrid(v, 1, 0, 50)).toBe(Math.round(v));
  });

  describe("resize", () => {
    const size = (rect: Rect, siblings: Rect[] = [], over: { min?: { w: number; h: number }; disabled?: boolean } = {}) =>
      planResizeGuides({ rect, start: r(0, 0, 101, 50), siblings, step: 8, ...over });

    it("rounds only the size of the touched axis to a multiple and draws no dimension line", () => {
      const p = size(r(0, 0, 131, 50));
      expect(p.rect).toEqual(r(0, 0, 128, 50));
      expect(p.sizes).toEqual([]);
    });

    it("with the left handle, the right edge stays fixed", () => {
      expect(size(r(-30, 0, 131, 50)).rect).toEqual(r(-27, 0, 128, 50));
    });

    it("a same-width sibling beats the grid", () => {
      const p = size(r(0, 0, 131, 50), [r(300, 0, 133, 80)]);
      expect(p.rect.w).toBe(133);
      expect(p.sizes).toHaveLength(1);
    });

    it("does not go below the minimum size", () => {
      expect(size(r(0, 0, 67, 50), [], { min: { w: 66, h: 0 } }).rect.w).toBe(66);
    });

    it("stays unchanged while Mod is held", () => {
      expect(size(r(0, 0, 131, 50), [], { disabled: true }).rect.w).toBe(131);
    });
  });
});

describe("does not release a snapped spot easily, so hand tremor does not bounce it", () => {
  const sib = { x: 100, y: 500, w: 60, h: 40 };
  const at = (x: number, held?: { x: number | null; y: number | null } | null) =>
    planSmartGuides({ moving: { x, y: 0, w: 60, h: 40 }, siblings: [sib], threshold: 6, held: held ?? null });

  it("stays snapped when trembling just past the snap distance (6), and releases beyond 9", () => {
    let held = at(94).held;
    expect(held?.x).toBe(100);
    for (const x of [93, 94, 92, 93, 91]) {
      const p = at(x, held);
      expect(p.at.x).toBe(100);
      expect(p.guides.length).toBeGreaterThan(0); // The line stays while snapped
      held = p.held;
    }
    expect(at(90, held).at.x).toBe(90);
    // If it was not snapped, it snaps only within 6, as before.
    expect(at(93).at.x).toBe(93);
  });

  it("stays on the first snap while trembling midway between two, and switches when clearly closer", () => {
    const two = [sib, { ...sib, x: 108 }];
    const plan = (x: number, held: { x: number | null; y: number | null } | null) =>
      planSmartGuides({ moving: { x, y: 0, w: 60, h: 40 }, siblings: two, threshold: 6, held });
    const first = plan(103, null);
    expect(first.at.x).toBe(100);
    expect(plan(105, first.held ?? null).at.x).toBe(100);
    expect(plan(107, first.held ?? null).at.x).toBe(108);
  });

  it("turning off with `Mod` releases a held snap right away", () => {
    const p = planSmartGuides({ moving: { x: 98, y: 0, w: 60, h: 40 }, siblings: [sib], disabled: true, held: { x: 100, y: null } });
    expect(p.at.x).toBe(98);
    expect(p.held ?? null).toBeNull();
  });

  it("the same applies to same-size snapping on resize", () => {
    const start = { x: 0, y: 0, w: 120, h: 40 };
    const size = (w: number, held: { w: number | null; h: number | null } | null) =>
      planResizeGuides({ rect: { ...start, w }, start, siblings: [{ x: 0, y: 300, w: 160, h: 90 }], threshold: 6, held });
    const on = size(155, null);
    expect(on.rect.w).toBe(160);
    expect(size(152, on.held ?? null).rect.w).toBe(160);
    expect(size(150, on.held ?? null).rect.w).toBe(150);
  });
});
