/**
 * `autoInsertionIndex`: the insertion index of a drop into an auto-placed container (02-boxmodel §39,
 * §132).
 *
 * If this path is wrong, **document order silently goes wrong**. Diagnostics cannot catch it:
 * `dispatch` does not rerun validate, so W303 does not appear either, and the resulting YAML is always
 * valid. So the only verification is "give coordinates and assert the index numerically".
 *
 * Coordinates are derived from the **measured rects** of the fixture (midpoint ± 1px). With absolute
 * constants the test would die for no reason as soon as the fixture moved by one step, and the
 * contract here is not absolute position but "before/after relative to the midpoint". The two cases
 * the backlog names as regression criteria (left of the first child → 0, right of the last child →
 * child count) are also pinned with measured absolute values.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { Rect, ResolvedModel, Scene } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "../store/editorStore.js";
import { autoInsertionIndex, containerAt, dropPreviewAt, dropTargetAt, insertionAt, isOutside } from "./insertionIndex.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function storeOf(source: string) {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
  await store.load(source);
  const { model, scene, diagnostics } = store.getState();
  const errs = diagnostics.filter((d) => d.severity === "error");
  if (errs.length) throw new Error("document error: " + JSON.stringify(errs));
  return { store, model, scene };
}

const rectOf = (scene: Scene | null, id: string): Rect => scene!.nodes.find((n) => n.id === id)!.rect;
const midX = (r: Rect) => r.x + r.w / 2;
const midY = (r: Rect) => r.y + r.h / 2;

/** One drop inside a parent: the off-axis coordinate is fixed at the parent's centre. */
const idxAt = (model: ResolvedModel | null, scene: Scene | null, parentId: string, x: number, y: number) =>
  autoInsertionIndex({ model, scene, parentId, point: { x, y } });

describe("autoInsertionIndex: row (fixture svcs, gap 20)", () => {
  it("splits every boundary between siblings by comparing main axis midpoints", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // series/channels/wishlist/clips have w=160, gap 20 → midpoints 180 apart. The origin (x of the first child)
    // is set by the upper layout, so it is not hard-coded: that spot used to die for no reason every
    // time the engine moved the container.
    const kids = ["series", "channels", "wishlist", "clips"].map((id) => rectOf(scene, id));
    const mids = kids.map(midX);
    const o = kids[0]!.x;
    expect(mids).toEqual([o + 80, o + 260, o + 440, o + 620]);
    const y = midY(kids[0]!);

    // Just left of each midpoint → **before** that sibling (= its index)
    mids.forEach((m, i) => expect(idxAt(model, scene, "svcs", m - 1, y)).toBe(i));
    // Just right of each midpoint → **after** that sibling
    mids.forEach((m, i) => expect(idxAt(model, scene, "svcs", m + 1, y)).toBe(i + 1));
  });

  it("backlog regression criteria: left of the first child is 0, right of the last is the child count", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const svcs = rectOf(scene, "svcs");
    const first = rectOf(scene, "series");
    const last = rectOf(scene, "clips");
    const y = midY(first);

    // Further left than the left edge of the first child (inside the parent padding)
    expect(idxAt(model, scene, "svcs", first.x - 1, y)).toBe(0);
    expect(idxAt(model, scene, "svcs", svcs.x + 1, y)).toBe(0);
    // Further right than the right edge of the last child
    expect(idxAt(model, scene, "svcs", last.x + last.w + 1, y)).toBe(4);
    expect(idxAt(model, scene, "svcs", svcs.x + svcs.w - 1, y)).toBe(4);
  });

  it("exactly on a midpoint goes after that sibling", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const first = rectOf(scene, "series");
    expect(idxAt(model, scene, "svcs", midX(first), midY(first))).toBe(1);
  });

  it("ignores the cross axis: dropping on the header strip or padding gives the same index", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const svcs = rectOf(scene, "svcs");
    const x = midX(rectOf(scene, "channels")) + 1; // → index 2
    const child = rectOf(scene, "channels");
    expect(idxAt(model, scene, "svcs", x, midY(child))).toBe(2);
    expect(idxAt(model, scene, "svcs", x, svcs.y + 2)).toBe(2); // Header strip
    expect(idxAt(model, scene, "svcs", x, svcs.y + svcs.h - 2)).toBe(2); // Bottom padding
  });
});

describe("autoInsertionIndex: column (fixture live-captions, gap 28)", () => {
  it("the main axis is y, so wobbling x does not wobble the index", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const kids = ["apigw", "lambda", "caption"].map((id) => rectOf(scene, id));
    const mids = kids.map(midY);
    // The calculation only holds if monotonically increasing
    expect(mids[0]!).toBeLessThan(mids[1]!);
    expect(mids[1]!).toBeLessThan(mids[2]!);

    const parent = rectOf(scene, "live-captions");
    mids.forEach((m, i) => {
      expect(idxAt(model, scene, "live-captions", midX(kids[i]!), m - 1)).toBe(i);
      expect(idxAt(model, scene, "live-captions", midX(kids[i]!), m + 1)).toBe(i + 1);
      // Pushing x to the parent's left or right end gives the same answer
      expect(idxAt(model, scene, "live-captions", parent.x + 1, m - 1)).toBe(i);
      expect(idxAt(model, scene, "live-captions", parent.x + parent.w - 1, m - 1)).toBe(i);
    });
  });
});

const GRID_DOC = `version: 1
meta: {title: grid}
nodes:
  - id: gp
    label: gp
    variant: container
    layout: {mode: grid, cols: 2, gap: 10}
    children:
      - {id: g1, label: g1}
      - {id: g2, label: g2}
      - {id: g3, label: g3}
      - {id: g4, label: g4}
      - {id: g5, label: g5}
`;

describe("autoInsertionIndex: grid (cols 2, 5 children → the last row is not full)", () => {
  it("picks the row first, then compares x midpoints within it (row-major)", async () => {
    const { model, scene } = await storeOf(GRID_DOC);
    const g = ["g1", "g2", "g3", "g4", "g5"].map((id) => rectOf(scene, id));
    // Premise: items in one row have identical y, and there are 3 rows
    expect(g[0]!.y).toBe(g[1]!.y);
    expect(g[2]!.y).toBe(g[3]!.y);
    expect(new Set(g.map((r) => r.y)).size).toBe(3);

    // Row 0: before g1 / between g1 and g2 / after g2
    expect(idxAt(model, scene, "gp", midX(g[0]!) - 1, midY(g[0]!))).toBe(0);
    expect(idxAt(model, scene, "gp", midX(g[0]!) + 1, midY(g[0]!))).toBe(1);
    expect(idxAt(model, scene, "gp", midX(g[1]!) + 1, midY(g[1]!))).toBe(2);
    // Row 1: before g3 / between g3 and g4 / after g4
    expect(idxAt(model, scene, "gp", midX(g[2]!) - 1, midY(g[2]!))).toBe(2);
    expect(idxAt(model, scene, "gp", midX(g[2]!) + 1, midY(g[2]!))).toBe(3);
    expect(idxAt(model, scene, "gp", midX(g[3]!) + 1, midY(g[3]!))).toBe(4);
    // Row 2 (partial): before g5 is 4, after it is 5 (= child count, append)
    expect(idxAt(model, scene, "gp", midX(g[4]!) - 1, midY(g[4]!))).toBe(4);
    expect(idxAt(model, scene, "gp", midX(g[4]!) + 1, midY(g[4]!))).toBe(5);
  });

  it("a drop above or below the rows falls into the first or last row", async () => {
    const { model, scene } = await storeOf(GRID_DOC);
    const g = ["g1", "g2", "g3", "g4", "g5"].map((id) => rectOf(scene, id));
    const gp = rectOf(scene, "gp");
    // Above the first row (header strip) → read as row 0
    expect(idxAt(model, scene, "gp", midX(g[0]!) - 1, gp.y + 1)).toBe(0);
    expect(idxAt(model, scene, "gp", midX(g[1]!) + 1, gp.y + 1)).toBe(2);
    // Below the last row → read as the last row
    expect(idxAt(model, scene, "gp", midX(g[4]!) + 1, gp.y + gp.h - 1)).toBe(5);
  });

  it("the gap between rows splits at the midpoint: upper half to the upper row, lower to the lower", async () => {
    const { model, scene } = await storeOf(GRID_DOC);
    const g = ["g1", "g2", "g3", "g4", "g5"].map((id) => rectOf(scene, id));
    const bottom0 = g[0]!.y + g[0]!.h;
    const top1 = g[2]!.y;
    expect(bottom0).toBeLessThan(top1); // Premise: there is a gap between rows
    const sep = (bottom0 + top1) / 2;
    const x = midX(g[1]!) + 1; // Right end of each row

    expect(idxAt(model, scene, "gp", x, sep - 1)).toBe(2); // End of row 0
    expect(idxAt(model, scene, "gp", x, sep + 1)).toBe(4); // End of row 1
  });
});

describe("isOutside: the predicate shared by the dragleave guard and the container candidate filter (#37)", () => {
  const r: Rect = { x: 10, y: 20, w: 100, h: 50 };

  it("a point inside is false", () => {
    expect(isOutside(r, { x: 60, y: 45 })).toBe(false);
  });

  it("a point on the border is **inside**, so a drag along an edge does not flicker", () => {
    for (const p of [
      { x: 10, y: 20 }, // Top left
      { x: 110, y: 70 }, // Bottom right
      { x: 10, y: 45 }, // Left edge
      { x: 60, y: 70 }, // Bottom edge
    ]) {
      expect(isOutside(r, p), JSON.stringify(p)).toBe(false);
    }
  });

  it("is true 1px outside in each of the four directions", () => {
    expect(isOutside(r, { x: 9, y: 45 })).toBe(true);
    expect(isOutside(r, { x: 111, y: 45 })).toBe(true);
    expect(isOutside(r, { x: 60, y: 19 })).toBe(true);
    expect(isOutside(r, { x: 60, y: 71 })).toBe(true);
  });

  it("NaN does not count as outside: the caller (containerAt) guards against it first", () => {
    // All comparisons are false, so it becomes "inside". That is why containerAt cuts non-finite first.
    expect(isOutside(r, { x: Number.NaN, y: Number.NaN })).toBe(false);
    expect(containerAtIsNullForNaN()).toBe(true);
  });
});

/** The partner of the test above: also pins that the finiteness guard really is in `containerAt`. */
function containerAtIsNullForNaN(): boolean {
  const scene = { nodes: [] } as unknown as Scene;
  return containerAt(scene, null, { x: Number.NaN, y: 0 }) === null;
}

describe("dropPreviewAt: insertion line geometry (#37)", () => {
  it("row: for each index the line stands in the middle of the gap between siblings", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const kids = ["series", "channels", "wishlist", "clips"].map((id) => rectOf(scene, id));
    // w=160, gap 20 → sibling x 180 apart. The origin o (x of the first child) is set by the upper
    // layout, so values are relative to it (absolute values broke twice: the 2026-09-17 default
    // adjustment and the 2026-12-20 cross-container edge change).
    const o = kids[0]!.x;
    expect(kids.map((r) => r.x - o)).toEqual([0, 180, 360, 540]);
    const y = midY(kids[0]!);

    const lineAt = (x: number) => dropPreviewAt({ model, scene, point: { x: o + x, y } }).line;

    // index 0: **left edge** of the first child
    expect(lineAt(12)).toMatchObject({ axis: "x", pos: o });
    // index 1: between the right edge of series (+160) and the left edge of channels (+180) = +170
    expect(lineAt(112)).toMatchObject({ axis: "x", pos: o + 170 });
    // index 2: between +340 and +360 = +350
    expect(lineAt(312)).toMatchObject({ axis: "x", pos: o + 350 });
    // index 3: between +520 and +540 = +530
    expect(lineAt(512)).toMatchObject({ axis: "x", pos: o + 530 });
    // index 4 (last): **right edge** of the last child (+700)
    expect(lineAt(702)).toMatchObject({ axis: "x", pos: o + 700 });
  });

  it("row: the cross axis extent of the line is the siblings' bbox (not the parent content box)", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const kids = ["series", "channels", "wishlist", "clips"].map((id) => rectOf(scene, id));
    const top = Math.min(...kids.map((r) => r.y));
    const bottom = Math.max(...kids.map((r) => r.y + r.h));
    const line = dropPreviewAt({ model, scene, point: { x: midX(kids[1]!), y: midY(kids[0]!) } }).line!;
    expect({ from: line.from, to: line.to }).toEqual({ from: top, to: bottom });
    // Must be narrower than the parent: the parent includes padding and header
    const svcs = rectOf(scene, "svcs");
    expect(line.from).toBeGreaterThan(svcs.y);
    expect(line.to).toBeLessThan(svcs.y + svcs.h);
  });

  it("column: the main axis is y, so it becomes a horizontal bar", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const kids = ["apigw", "lambda", "caption"].map((id) => rectOf(scene, id));
    const x = midX(kids[0]!);
    const line = dropPreviewAt({ model, scene, point: { x, y: midY(kids[0]!) + 1 } }).line!;
    expect(line.axis).toBe("y");
    // index 1: between the bottom edge of apigw and the top edge of lambda
    expect(line.pos).toBe((kids[0]!.y + kids[0]!.h + kids[1]!.y) / 2);
    // The cross axis is the x bbox of the siblings
    expect(line.from).toBe(Math.min(...kids.map((r) => r.x)));
    expect(line.to).toBe(Math.max(...kids.map((r) => r.x + r.w)));
  });

  it("grid: the line covers **only that row**, so it does not look like it goes into another", async () => {
    const { model, scene } = await storeOf(GRID_DOC);
    const g = ["g1", "g2", "g3", "g4", "g5"].map((id) => rectOf(scene, id));
    // Insert after g3 within row 1 (g3, g4)
    const line = dropPreviewAt({ model, scene, point: { x: midX(g[2]!) + 1, y: midY(g[2]!) } }).line!;
    expect(line.axis).toBe("x");
    expect(line.pos).toBe((g[2]!.x + g[2]!.w + g[3]!.x) / 2);
    // The cross axis extent is limited to row 1: it does not cover row 0 (g1) or row 2 (g5)
    expect(line.from).toBe(g[2]!.y);
    expect(line.to).toBe(g[2]!.y + g[2]!.h);
    expect(line.from).toBeGreaterThan(g[0]!.y);
    expect(line.to).toBeLessThan(g[4]!.y);
  });

  it("a coordinate drop (free or top level) has no line, only the highlight", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const ec2 = rectOf(scene, "app-server"); // A free parent
    const free = dropPreviewAt({ model, scene, point: { x: ec2.x + 5, y: ec2.y + 5 } });
    expect(free.parentId).toBe("app-server");
    expect(free.index).toBeNull();
    expect(free.line).toBeNull();

    const top = dropPreviewAt({ model, scene, point: { x: -9999, y: -9999 } });
    expect(top).toEqual({ parentId: null, index: null, line: null });
  });

  it("an empty auto container has index 0 but no line to draw", async () => {
    const { store } = await storeOf(fixtureSource);
    await store.dispatch({
      op: "node.add",
      parentId: null,
      node: { id: "empty-row", label: "empty-row", variant: "container", layout: { mode: "row" }, children: [] },
    });
    const { model, scene } = store.getState();
    const r = rectOf(scene, "empty-row");
    const p = dropPreviewAt({ model, scene, point: { x: midX(r), y: midY(r) } });
    expect(p).toMatchObject({ parentId: "empty-row", index: 0, line: null });
  });

  it("the line position comes from **the same row** as the index, so the two cannot disagree", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const kids = ["series", "channels", "wishlist", "clips"].map((id) => rectOf(scene, id));
    const y = midY(kids[0]!);
    // Sweep the parent densely and check that index and line.pos agree monotonically.
    // The range runs from end to end inside the siblings' bbox: going outside changes the parent and
    // `index` becomes null. A hard-coded absolute range fell outside the parent whenever the container
    // moved, so it is derived from the bbox.
    const x0 = kids[0]!.x + 4;
    const x1 = kids[3]!.x + kids[3]!.w - 6;
    let prevIdx = -1;
    let prevPos = -Infinity;
    for (let x = x0; x <= x1; x += 5) {
      const { index, line } = dropPreviewAt({ model, scene, point: { x, y } });
      expect(index).not.toBeNull();
      expect(line).not.toBeNull();
      if (index! > prevIdx) {
        expect(line!.pos).toBeGreaterThan(prevPos); // As the index grows, the line moves right too
        prevIdx = index!;
        prevPos = line!.pos;
      } else {
        expect(line!.pos).toBe(prevPos); // Same index, same line
      }
    }
    expect(prevIdx).toBe(4); // Swept to the end
  });
});

describe("containerAt + excludeSubtree: blocks cycles at the root (§1, #47)", () => {
  it("excludes itself from the candidates, as a node cannot go inside itself", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const svcs = rectOf(scene, "svcs");
    const center = { x: midX(svcs), y: midY(svcs) };
    // Without exclusion, it is itself the innermost
    expect(containerAt(scene, model, center)).toBe("svcs");
    // With exclusion, falls back to the ancestor
    const out = containerAt(scene, model, center, "svcs");
    expect(out).not.toBe("svcs");
    expect(out === null || model!.nodes.has(out)).toBe(true);
  });

  it("excludes **descendants** too, since dropping into its own descendant is a cycle", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // app-server ⊃ svcs ⊃ series. When dragging app-server, svcs must not be a candidate.
    const inner = rectOf(scene, "svcs");
    const center = { x: midX(inner), y: midY(inner) };
    expect(containerAt(scene, model, center)).toBe("svcs"); // Without exclusion, the descendant is caught
    const out = containerAt(scene, model, center, "app-server");
    // Must be neither svcs nor app-server: both are in the subtree
    expect(out).not.toBe("svcs");
    expect(out).not.toBe("app-server");
  });

  it("containers outside the subtree remain candidates", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const captions = rectOf(scene, "live-captions");
    // When dragging svcs, live-captions (a sibling branch) must remain a candidate
    expect(containerAt(scene, model, { x: midX(captions), y: midY(captions) }, "svcs")).toBe("live-captions");
  });
});

describe("dropTargetAt: the §1 drop rules (#47)", () => {
  const at = (scene: Scene | null, id: string) => {
    const r = rectOf(scene, id);
    return { x: midX(r), y: midY(r) };
  };

  it("keeps the parent while inside its own parent", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    expect(dropTargetAt({ model, scene, nodeId: "series", center: at(scene, "series") })).toBe("svcs");
  });

  it("goes into a neighbouring container once inside it, with no threshold", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // Move the centre of series (child of svcs) into live-captions. svcs and live-captions are not ancestor-related.
    expect(dropTargetAt({ model, scene, nodeId: "series", center: at(scene, "live-captions") })).toBe("live-captions");
  });

  /**
   * The key moved from `Alt` to `Mod` (R25 reassignment, [[Canvas]] `noAssistFrom`). This argument is now
   * a **policy** (`lockParent`), not a key, so this is not shaken the next time the key changes.
   */
  it("locking the parent suppresses reparenting (§1 'parent lock')", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const center = at(scene, "live-captions");
    expect(dropTargetAt({ model, scene, nodeId: "series", center, lockParent: true })).toBe("svcs");
    // With it off, it goes into that container as usual: also locks that the guard is not always true.
    expect(dropTargetAt({ model, scene, nodeId: "series", center, lockParent: false })).toBe("live-captions");
  });

  it("cannot go into its own subtree: cycle blocking", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // Dragging svcs and dropping it on its own child series cannot produce svcs
    const out = dropTargetAt({ model, scene, nodeId: "svcs", center: at(scene, "series") });
    expect(out).not.toBe("svcs");
  });

  describe("escape threshold 24px (§3.4)", () => {
    it("keeps the parent when just (23px) past the boundary", async () => {
      const { model, scene } = await storeOf(fixtureSource);
      const svcs = rectOf(scene, "svcs");
      // 23px outside the left edge of svcs: in the ancestor (app-server) area but under the threshold
      const center = { x: svcs.x - 23, y: midY(svcs) };
      expect(dropTargetAt({ model, scene, nodeId: "series", center })).toBe("svcs");
    });

    it("escapes when 24px or more past the boundary", async () => {
      const { model, scene } = await storeOf(fixtureSource);
      const svcs = rectOf(scene, "svcs");
      const center = { x: svcs.x - 24, y: midY(svcs) };
      const out = dropTargetAt({ model, scene, nodeId: "series", center });
      expect(out).not.toBe("svcs");
      // svcs is inside app-server, so it falls to the ancestor
      expect(out).toBe("app-server");
    });

    it("the same threshold applies downward and upward", async () => {
      const { model, scene } = await storeOf(fixtureSource);
      const svcs = rectOf(scene, "svcs");
      const x = midX(svcs);
      expect(dropTargetAt({ model, scene, nodeId: "series", center: { x, y: svcs.y - 23 } })).toBe("svcs");
      expect(dropTargetAt({ model, scene, nodeId: "series", center: { x, y: svcs.y - 24 } })).not.toBe("svcs");
    });

    it("goes to the top level (null) when very far out", async () => {
      const { model, scene } = await storeOf(fixtureSource);
      expect(dropTargetAt({ model, scene, nodeId: "series", center: { x: -9999, y: -9999 } })).toBeNull();
    });
  });
});

describe("insertionAt + exclude: reorder mode (#42)", () => {
  /** Uses the child's centre as the drop point, as Canvas does. */
  const centerOf = (r: Rect) => ({ x: midX(r), y: midY(r) });

  it("exclude puts the index in **post-removal** coordinates, ready to pass to node.move", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const clips = rectOf(scene, "clips");
    // clips before series: position 0 in the post-removal list [series, channels, wishlist]
    const r = insertionAt({
      model,
      scene,
      parentId: "svcs",
      point: { x: rectOf(scene, "series").x - 5, y: midY(clips) },
      exclude: "clips",
    })!;
    expect(r.index).toBe(0);
    // Counting without exclude gives 0 for the same point, but the domain differs (4 children)
    expect(autoInsertionIndex({ model, scene, parentId: "svcs", point: { x: rectOf(scene, "series").x - 5, y: midY(clips) } })).toBe(0);
    // Moving backwards separates the two coordinate systems: series after clips
    const back = insertionAt({
      model,
      scene,
      parentId: "svcs",
      point: { x: rectOf(scene, "clips").x + rectOf(scene, "clips").w + 5, y: midY(clips) },
      exclude: "series",
    })!;
    expect(back.index).toBe(3); // Post-removal list length 3 → last
    // Without exclude you get 4: passed to node.move as is, it is clamped and happens to be right, but
    // when moving to the middle it is off by one (the off-by-one the #34 comment warns about)
    expect(autoInsertionIndex({ model, scene, parentId: "svcs", point: { x: rectOf(scene, "clips").x + rectOf(scene, "clips").w + 5, y: midY(clips) } })).toBe(4);
  });

  it("an in-place drag has index === current position, so it can emit no op", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const ids = ["series", "channels", "wishlist", "clips"];
    ids.forEach((id, current) => {
      const r = insertionAt({ model, scene, parentId: "svcs", point: centerOf(rectOf(scene, id)), exclude: id })!;
      // Inserting at k of the post-removal list restores the original k: that identity is the basis of the
      // in-place check
      expect(r.index, id).toBe(current);
    });
  });

  it("node.move with the computed index gives the intended order, round trip included", async () => {
    const { store, model, scene } = await storeOf(fixtureSource);
    // series between channels and wishlist (position 1 of the post-removal [channels, wishlist, clips])
    const gapPoint = { x: (rectOf(scene, "channels").x + rectOf(scene, "channels").w + rectOf(scene, "wishlist").x) / 2, y: midY(rectOf(scene, "channels")) };
    const r = insertionAt({ model, scene, parentId: "svcs", point: gapPoint, exclude: "series" })!;
    expect(r.index).toBe(1);

    const before = store.getState().source;
    await store.dispatch({ op: "node.move", id: "series", parentId: "svcs", index: r.index });
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("svcs")!.childIds).toEqual(["channels", "series", "wishlist", "clips"]);
    // **No position was written**: a child of an auto parent records order only (the point of #42)
    expect(s.model!.nodes.get("series")!.def.position).toBeUndefined();
    // undo restores the bytes (thanks to io moving the text: reserialising would have broken the format)
    await store.undo();
    expect(store.getState().source).toBe(before);
  });

  it("also returns the line, so the insertion line can be drawn while reordering", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const r = insertionAt({ model, scene, parentId: "svcs", point: centerOf(rectOf(scene, "wishlist")), exclude: "series" })!;
    expect(r.line).not.toBeNull();
    expect(r.line!.axis).toBe("x");
  });

  it("a child of a free parent is not in reorder mode: null", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // app-server is free: its children move by coordinates
    expect(insertionAt({ model, scene, parentId: "app-server", point: { x: 0, y: 0 }, exclude: "encoder-host" })).toBeNull();
  });

  it("with no sibling but itself there is nowhere to move: index 0, no line", async () => {
    const { model, scene } = await storeOf(`version: 1
meta: {title: solo}
nodes:
  - id: p
    label: p
    layout: {mode: row}
    children:
      - {id: only, label: only}
`);
    const r = insertionAt({ model, scene, parentId: "p", point: { x: 0, y: 0 }, exclude: "only" })!;
    expect(r).toMatchObject({ index: 0, line: null });
  });
});

/**
 * Assembling the reparent commit (#47): the op array that Canvas builds is reproduced here and its
 * result pinned.
 *
 * The React Flow drag itself cannot be driven in this environment (ENVIRONMENT-BLOCKED), so the
 * **assembly and the result** are verified. 02-boxmodel §40 requires "1 atomic command", so it is sent
 * as one array, and it is checked that one undo reverts it.
 */
describe("reparent commit (§1, §40, #47)", () => {
  const DOC = `version: 1
meta: {title: reparent}
nodes:
  - id: free-a
    label: free-a
    variant: container
    position: {x: 0, y: 0}
    size: {w: 400, h: 300}
    children:
      - {id: kid, label: kid, position: {x: 10, y: 20}}
      - {id: stay, label: stay, position: {x: 200, y: 20}}
  - id: free-b
    label: free-b
    variant: container
    position: {x: 500, y: 0}
    size: {w: 400, h: 300}
    children:
      - {id: other, label: other, position: {x: 10, y: 20}}
  - id: row-c
    label: row-c
    variant: container
    position: {x: 0, y: 400}
    layout: {mode: row, gap: 10}
    children:
      - {id: r1, label: r1}
      - {id: r2, label: r2}
`;

  it("free → free: move and position conversion at once, landing exactly where dropped", async () => {
    const { store, scene } = await storeOf(DOC);
    const b = rectOf(scene, "free-b");
    const at = { x: b.x + 120, y: b.y + 140 }; // Target absolute position inside free-b
    const before = store.getState().source;

    await store.dispatch([
      { op: "node.move", id: "kid", parentId: "free-b" },
      { op: "node.set", id: "kid", field: "position", value: store.toRelativePositionIn("free-b", at) },
    ]);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("kid")!.parentId).toBe("free-b");
    // The round trip of §40: the recompiled absolute position equals the drop spot
    const made = s.scene!.nodes.find((n) => n.id === "kid")!.rect;
    expect({ x: made.x, y: made.y }).toEqual(at);

    // Atomicity: one undo restores both parent and position
    await store.undo();
    expect(store.getState().model!.nodes.get("kid")!.parentId).toBe("free-a");
    expect(store.getState().source).toBe(before);
  });

  it("free → auto: goes in by index and **the position is deleted**", async () => {
    const { store, model, scene } = await storeOf(DOC);
    const r1 = rectOf(scene, "r1");
    const center = { x: midX(r1) + 1, y: midY(r1) }; // After r1 → index 1
    const r = insertionAt({ model, scene, parentId: "row-c", point: center })!;
    expect(r.index).toBe(1);

    await store.dispatch([
      { op: "node.move", id: "kid", parentId: "row-c", index: r.index },
      { op: "node.set", id: "kid", field: "position", value: undefined },
    ]);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("row-c")!.childIds).toEqual(["r1", "kid", "r2"]);
    // No dead position is left: leaving it would be W303 and it would bounce on the next compile
    expect(s.model!.nodes.get("kid")!.def.position).toBeUndefined();
    // `other` has the same position text, so **that node's line** must be looked at
    expect(s.source.split("\n").find((l) => l.includes("id: kid"))).not.toContain("position");
  });

  it("→ top level: parentId null + absolute position", async () => {
    const { store, scene } = await storeOf(DOC);
    const at = { x: 1200, y: 900 };
    await store.dispatch([
      { op: "node.move", id: "kid", parentId: null },
      { op: "node.set", id: "kid", field: "position", value: store.toRelativePositionIn(null, at) },
    ]);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("kid")!.parentId).toBeNull();
    const made = s.scene!.nodes.find((n) => n.id === "kid")!.rect;
    expect({ x: made.x, y: made.y }).toEqual(at); // At top level, the absolute position as is
  });

  // An honest limitation: not a defect I introduced but an interaction of two existing rules.
  it("pulling out an only child and undoing is **identical down to the bytes** (#74)", async () => {
    const doc = `version: 1
meta: {title: solo}
nodes:
  - id: a
    label: a
    variant: container
    position: {x: 0, y: 0}
    size: {w: 300, h: 200}
    children:
      - {id: only, label: only, position: {x: 10, y: 20}}
  - id: b
    label: b
    variant: container
    position: {x: 400, y: 0}
    size: {w: 300, h: 200}
    children:
      - {id: keep, label: keep, position: {x: 10, y: 20}}
`;
    const { store } = await storeOf(doc);
    await store.dispatch([{ op: "node.move", id: "only", parentId: "b" }]);
    await store.undo();
    const s = store.getState();
    // The meaning is restored
    expect(s.model!.nodes.get("only")!.parentId).toBe("a");
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    /**
     * **The bytes are restored too** (#74). Before, removing the only item produced `children: []` (the
     * single-item rule), and refilling the empty sequence on undo wrote flow style (ADR 0003), giving
     * `children: [{id: only …}]`: this test pinned that loss. Patch undo now restores the text from just
     * before the edit, so the block notation is unchanged. That io path (filling an empty sequence) is
     * still used for **forward edits**.
     */
    expect(s.source).toBe(doc);
    expect(s.source).toContain("      - {id: only");
  });

  it("auto → free: leaves the order and gets a position", async () => {
    const { store, scene } = await storeOf(DOC);
    const a = rectOf(scene, "free-a");
    const at = { x: a.x + 200, y: a.y + 200 };
    await store.dispatch([
      { op: "node.move", id: "r1", parentId: "free-a" },
      { op: "node.set", id: "r1", field: "position", value: store.toRelativePositionIn("free-a", at) },
    ]);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("row-c")!.childIds).toEqual(["r2"]);
    const made = s.scene!.nodes.find((n) => n.id === "r1")!.rect;
    expect({ x: made.x, y: made.y }).toEqual(at);
  });
});

describe("autoInsertionIndex: contract", () => {
  it("top level, free and unset mode are null (= coordinate drop)", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const point = { x: 0, y: 0 };
    expect(autoInsertionIndex({ model, scene, parentId: null, point })).toBeNull();
    // app-server has no layout.mode → treated as free
    expect(model!.nodes.get("app-server")!.def.layout?.mode).toBeUndefined();
    expect(autoInsertionIndex({ model, scene, parentId: "app-server", point })).toBeNull();
    // A parent not in the model
    expect(autoInsertionIndex({ model, scene, parentId: "nope", point })).toBeNull();
    // With no model at all, the coordinate path
    expect(autoInsertionIndex({ model: null, scene, parentId: "svcs", point })).toBeNull();
  });

  it("an empty auto container is 0", async () => {
    const { store } = await storeOf(fixtureSource);
    await store.dispatch({
      op: "node.add",
      parentId: null,
      node: { id: "empty-row", label: "empty-row", variant: "container", layout: { mode: "row" }, children: [] },
    });
    const { model, scene } = store.getState();
    const r = rectOf(scene, "empty-row");
    expect(autoInsertionIndex({ model, scene, parentId: "empty-row", point: { x: midX(r), y: midY(r) } })).toBe(0);
  });

  it("appends at the end when coordinates are missing or non-finite", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const n = model!.nodes.get("svcs")!.childIds.length;
    expect(autoInsertionIndex({ model, scene, parentId: "svcs", point: null })).toBe(n);
    expect(idxAt(model, scene, "svcs", Number.NaN, 0)).toBe(n);
    expect(idxAt(model, scene, "svcs", 0, Number.POSITIVE_INFINITY)).toBe(n);
  });

  it("appends at the end without a scene, as there is no geometry to compare", async () => {
    const { model } = await storeOf(fixtureSource);
    const n = model!.nodes.get("svcs")!.childIds.length;
    expect(autoInsertionIndex({ model, scene: null, parentId: "svcs", point: { x: 0, y: 0 } })).toBe(n);
  });

  it("the return value is always an integer in 0…child count: the domain core and io agree on", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const n = model!.nodes.get("svcs")!.childIds.length;
    const svcs = rectOf(scene, "svcs");
    // Sweep densely around the parent (including outside it)
    for (let x = svcs.x - 200; x <= svcs.x + svcs.w + 200; x += 7) {
      for (const y of [svcs.y - 50, svcs.y + 2, midY(svcs), svcs.y + svcs.h + 50]) {
        const i = idxAt(model, scene, "svcs", x, y)!;
        expect(Number.isInteger(i)).toBe(true);
        expect(i).toBeGreaterThanOrEqual(0);
        expect(i).toBeLessThanOrEqual(n);
      }
    }
  });

  it("counts siblings hidden by a view: layout does not know views, so they keep their slot", async () => {
    const { store, model, scene } = await storeOf(fixtureSource);
    const before = ["series", "channels", "wishlist", "clips"].map((id) => midX(rectOf(scene, id)));
    const y = midY(rectOf(scene, "series"));
    const baseline = before.map((m) => idxAt(model, scene, "svcs", m + 1, y));
    expect(baseline).toEqual([1, 2, 3, 4]);

    // auth view + others=hide → the children of svcs drop out of the view
    await store.setActiveView("auth-view");
    await store.setOthersOverride("hide");
    const s = store.getState();
    const hidden = s.scene!.nodes.filter((n) => n.parentId === "svcs" && n.hidden);
    expect(hidden.length).toBeGreaterThan(0); // Premise: they really are hidden

    // Even hidden, the document index must be unchanged
    const after = ["series", "channels", "wishlist", "clips"].map((id) => midX(rectOf(s.scene, id)));
    expect(after).toEqual(before);
    expect(after.map((m) => idxAt(s.model, s.scene, "svcs", m + 1, y))).toEqual(baseline);
  });
});
