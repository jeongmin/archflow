/**
 * free ↔ row/column/grid conversion: backlog #63 (03-ux §4.3).
 *
 * Three oracles together:
 * 1. **Coordinates**: the reverse conversion must freeze rendered positions exactly (§4.3:571). Even 1px
 *    of displacement is a failure.
 * 2. **Diagnostics**: `validate` must give 0 after conversion. W303 (dead child position) and E101
 *    (missing grid cols) are the two silent failures of this feature.
 * 3. **Bytes**: the same reason as `grouping.test.ts`. A failure where comments and notation vanish while
 *    dispatch succeeds with 0 diagnostics does not show in a tree comparison.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { validate, type NodeDef, type ResolvedModel, type Scene, type Vec2 } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { contentOffset, resolveOptions, toLayoutOptions } from "@archflow/layout";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { detectCols, describeLayoutMode, layoutModeScope, modeOf, planLayoutMode, type LayoutTarget } from "./layoutMode.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
  await store.load(src);
  return store;
}
const M = (s: EditorStore): ResolvedModel => s.getState().model!;
const S = (s: EditorStore): Scene => s.getState().scene!;
const W = (s: EditorStore): ReadonlySet<string> => s.getState().writableNodes;
const sel = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "node", id }));
const diags = (s: EditorStore) => validate(parseDocument(s.getState().source).data).diagnostics;
const errors = (s: EditorStore) => diags(s).filter((d) => d.severity === "error");
const rects = (s: EditorStore) => new Map(S(s).nodes.map((n) => [n.id, { ...n.rect }]));

const offsetOf = (s: EditorStore) => {
  const opts = resolveOptions(toLayoutOptions(s.getState().doc?.defaults?.layout));
  return (def: Readonly<NodeDef>): Vec2 => contentOffset(def, opts);
};

const plan = (s: EditorStore, ids: string[], target: LayoutTarget, label?: string) =>
  planLayoutMode({
    writable: W(s),
    model: M(s),
    scene: S(s),
    targets: sel(...ids),
    target,
    ...(label === undefined ? {} : { label }),
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
    contentOffsetOf: offsetOf(s),
  });

/** Applies the plan and brings it to a state where diagnostics and bytes can be checked. */
async function apply(s: EditorStore, ids: string[], target: LayoutTarget) {
  const p = plan(s, ids, target);
  expect(p.ok, `plan failed: ${p.ok ? "" : p.message}`).toBe(true);
  if (!p.ok) throw new Error("unreachable");
  expect(await s.dispatch(p.ops)).toBe(true);
  return p;
}

/** Minimal positions-only document: structure without bake noise (cf. `NO_BAKE`, `grouping.test.ts`). */
const NO_BAKE = [
  "version: 1",
  "nodes:",
  "  - id: box",
  "    position: {x: 0, y: 0}",
  "    size: {w: 900, h: 600}",
  "    children:",
  "      - {id: a, position: {x: 0, y: 0}}      # first",
  "      - {id: b, position: {x: 300, y: 0}}    # second",
  "      - {id: c, position: {x: 600, y: 0}}    # third",
  "",
].join("\n");

/** A document with child positions in **shorthand** (`[x, y]`): checks notation on delete/undo (#50). */
const SHORTHAND = [
  "version: 1",
  "nodes:",
  "  - id: box",
  "    position: [0, 0]",
  "    size: [900, 600]",
  "    children:",
  "      - {id: a, position: [0, 0]}",
  "      - {id: b, position: [300, 0]}",
  "",
].join("\n");

describe("layoutModeScope: the very enablement check of the toolbar and inspector", () => {
  it("rejects an empty selection", async () => {
    const s = await loaded();
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: [], target: "row" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("few");
  });

  it("rejects a single leaf, as writing layout there is W304 (no effect)", async () => {
    const s = await loaded();
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("rds"), target: "row" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("nochildren");
  });

  it("a single free container selection takes the conversion path", async () => {
    const s = await loaded();
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("cloud"), target: "row" });
    expect(r.ok).toBe(true);
    if (r.ok && r.kind === "convert") expect(r.containerId).toBe("cloud");
    else throw new Error("must take the convert path");
  });

  it("a selection of two or more takes the group path", async () => {
    const s = await loaded();
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("rds", "encoder-host"), target: "row" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.kind).toBe("group");
  });

  it("**rejects picking the same mode again**, to prevent phantom history", async () => {
    const s = await loaded();
    // `svcs` is already row.
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("svcs"), target: "row" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("same");
    // The same for picking free again on a free container.
    const r2 = layoutModeScope({ model: M(s), scene: S(s), targets: sel("cloud"), target: "free" });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.reason).toBe("same");
  });

  it("rejects multi-selection → free, as a new group is already free (that is Mod+G's job)", async () => {
    const s = await loaded();
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("rds", "encoder-host"), target: "free" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("group");
  });

  it("rejects a collapsed container: child rects are preset cards, so order and gap cannot be read", async () => {
    // The stock fixture has **no container collapsed by default** (`live-captions` says `collapsed: false`, and
    // `collapse: [live-captions, svcs]` belongs to the non-default `overview` view): make the condition directly.
    const s = await loaded(
      [
        "version: 1",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    collapsed: true",
        "    children:",
        "      - {id: a, position: {x: 0, y: 0}}",
        "      - {id: b, position: {x: 200, y: 0}}",
        "",
      ].join("\n"),
    );
    expect(S(s).nodes.find((n) => n.id === "box")?.collapsed).toBe(true);
    const r = layoutModeScope({ model: M(s), scene: S(s), targets: sel("box"), target: "row" });
    expect(r.ok).toBe(false);
    // **The reason must be collapse**: the later "children are not on screen" guard matches the same
    // condition but the remedy differs (expand vs unhide). The text is checked to tell the guards apart.
    if (!r.ok) {
      expect(r.reason).toBe("collapsed");
      expect(r.message).toContain("expand it and try again");
    }
  });
});

describe("conversion rules (§4.3:571)", () => {
  it("row orders children by ascending x, column by ascending y", async () => {
    const s = await loaded(NO_BAKE);
    // Make document order the reverse of x: it must be proven that the rule looks at coordinates.
    await s.dispatch([
      { op: "node.set", id: "a", field: "position", value: { x: 600, y: 0 } },
      { op: "node.set", id: "c", field: "position", value: { x: 0, y: 0 } },
    ]);
    await apply(s, ["box"], "row");
    expect(M(s).nodes.get("box")!.childIds).toEqual(["c", "b", "a"]);
  });

  it("**writes gap only when positive**, since the mean gap of a 2D layout is negative", async () => {
    const s = await loaded(NO_BAKE);
    // A one-line layout (0/300/600, width 160) → adjacent gap 140 → used as is.
    const p = await apply(s, ["box"], "row");
    expect(p.gap).toBe(140);
    expect(M(s).nodes.get("box")!.def.layout?.gap).toBe(140);
  });

  it("recovers **the median of positive gaps** even in a 2D layout, where the mean is negative", async () => {
    const s = await loaded();
    // The three children of `app-server` are two-dimensional: the svcs band spreads wide under nginx, so
    // the adjacent gaps in x order (svcs → nginx → signin) are [negative, positive]. The mean is negative and
    // the positive median is the nginx → signin gap.
    const r = rects(s);
    const svcs = r.get("svcs")!;
    const nginx = r.get("nginx")!;
    const signin = r.get("signin")!;
    const gaps = [nginx.x - (svcs.x + svcs.w), signin.x - (nginx.x + nginx.w)];
    // Premise: the mean must be negative for this test to prove "the mean cannot be used".
    expect(gaps[0]! + gaps[1]!).toBeLessThan(0);
    expect(gaps[1]!).toBeGreaterThan(0);
    const p = await apply(s, ["app-server"], "row");
    expect(p.gap).toBe(gaps[1]);
    expect(M(s).nodes.get("app-server")!.def.layout?.gap).toBe(gaps[1]);
    expect(errors(s)).toEqual([]);
  });

  it("with no positive gap, omits gap and leaves it to the engine default (24)", async () => {
    // If children overlap, all adjacent gaps are negative.
    const s = await loaded(
      [
        "version: 1",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    size: {w: 600, h: 400}",
        "    children:",
        "      - {id: a, position: {x: 0, y: 0}}",
        "      - {id: b, position: {x: 40, y: 0}}",
        "",
      ].join("\n"),
    );
    const p = await apply(s, ["box"], "row");
    expect(p.gap).toBeNull();
    expect(M(s).nodes.get("box")!.def.layout?.gap).toBeUndefined();
  });

  it("leaves gap alone if the document already has one (P6)", async () => {
    const s = await loaded();
    // `svcs` has row + gap in the document. Switching to column must keep that gap.
    const before = M(s).nodes.get("svcs")!.def.layout?.gap;
    await apply(s, ["svcs"], "column");
    expect(M(s).nodes.get("svcs")!.def.layout?.gap).toBe(before);
  });

  it("grid **must** write cols, or the next load raises E101+E104", async () => {
    const s = await loaded(NO_BAKE);
    const p = await apply(s, ["box"], "grid");
    expect(p.cols?.value).toBeGreaterThanOrEqual(1);
    expect(M(s).nodes.get("box")!.def.layout?.cols).toBe(p.cols!.value);
    expect(errors(s)).toEqual([]);
  });

  it("in a 2D layout **the widest row** gives cols, as clustering is more accurate than √N", () => {
    // 3+3+2 = 8. It happens to equal `ceil(8/rows)`, but if 5 are 4+1, only the max width (4) reproduces
    // the original.
    const grid = new Map([
      ["a", { x: 0, y: 0, w: 100, h: 50 }],
      ["b", { x: 200, y: 0, w: 100, h: 50 }],
      ["c", { x: 400, y: 0, w: 100, h: 50 }],
      ["d", { x: 0, y: 200, w: 100, h: 50 }],
      ["e", { x: 200, y: 200, w: 100, h: 50 }],
      ["f", { x: 400, y: 200, w: 100, h: 50 }],
      ["g", { x: 0, y: 400, w: 100, h: 50 }],
      ["h", { x: 200, y: 400, w: 100, h: 50 }],
    ]);
    expect(detectCols([...grid.keys()], grid)).toEqual({ value: 3, from: "cluster" });
    const partial = new Map([
      ["a", { x: 0, y: 0, w: 100, h: 50 }],
      ["b", { x: 200, y: 0, w: 100, h: 50 }],
      ["c", { x: 400, y: 0, w: 100, h: 50 }],
      ["d", { x: 600, y: 0, w: 100, h: 50 }],
      ["e", { x: 0, y: 200, w: 100, h: 50 }],
    ]);
    expect(detectCols([...partial.keys()], partial)).toEqual({ value: 4, from: "cluster" });
  });

  it("**a 1D layout falls back to √N**: reproducing the current picture would make grid a no-op", () => {
    const line = new Map([
      ["a", { x: 0, y: 0, w: 100, h: 50 }],
      ["b", { x: 200, y: 0, w: 100, h: 50 }],
      ["c", { x: 400, y: 0, w: 100, h: 50 }],
      ["d", { x: 600, y: 0, w: 100, h: 50 }],
    ]);
    // With cols=4 it draws the same as row, and the `Grid` the user picked does nothing.
    expect(detectCols([...line.keys()], line)).toEqual({ value: 2, from: "sqrt" });
    const column = new Map([
      ["a", { x: 0, y: 0, w: 100, h: 50 }],
      ["b", { x: 0, y: 200, w: 100, h: 50 }],
      ["c", { x: 0, y: 400, w: 100, h: 50 }],
    ]);
    // cols=1 is a no-op for the same reason.
    expect(detectCols([...column.keys()], column)).toEqual({ value: 2, from: "sqrt" });
  });

  it("falls back to √N when everything overlaps at one point", () => {
    const pile = new Map([
      ["a", { x: 10, y: 10, w: 100, h: 50 }],
      ["b", { x: 10, y: 10, w: 100, h: 50 }],
      ["c", { x: 20, y: 20, w: 100, h: 50 }],
      ["d", { x: 20, y: 20, w: 100, h: 50 }],
    ]);
    expect(detectCols([...pile.keys()], pile)).toEqual({ value: 2, from: "sqrt" });
  });

  it("treats y differences within ±32px as **the same row** and sorts by x inside it", async () => {
    // With strict (y, x) lexicographic order, `b` (y=20) would go after `a` (y=0) and the x order of the
    // visual row would flip.
    const s = await loaded(
      [
        "version: 1",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    size: {w: 900, h: 600}",
        "    children:",
        "      - {id: a, position: {x: 300, y: 0}}",
        "      - {id: b, position: {x: 0, y: 20}}",
        "",
      ].join("\n"),
    );
    await apply(s, ["box"], "column");
    // Ascending x within the same row (Δy=20 ≤ 32) → b comes first.
    expect(M(s).nodes.get("box")!.childIds).toEqual(["b", "a"]);
  });
});

describe("removes dead positions, as W303 is a silent failure of this feature", () => {
  it("free→row deletes all child positions", async () => {
    const s = await loaded();
    // `nginx`, a child of `app-server`, has a position (measured in the fixture).
    expect(M(s).nodes.get("nginx")!.def.position).toBeDefined();
    const p = await apply(s, ["app-server"], "row");
    expect(p.clearedPositions).toBe(1);
    expect(M(s).nodes.get("nginx")!.def.position).toBeUndefined();
    expect(diags(s).filter((d) => d.code === "W303")).toEqual([]);
  });

  it("W303 appears if they are not removed (control)", async () => {
    const s = await loaded();
    await s.dispatch([{ op: "node.set", id: "app-server", field: "layout", value: { mode: "row" } }]);
    expect(diags(s).filter((d) => d.code === "W303").length).toBe(1);
  });

  it("emits no delete op for a child without a position, to prevent phantom history", async () => {
    const s = await loaded();
    // None of the four children of `cloud` has a position (ELK placed).
    const p = plan(s, ["cloud"], "row");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.clearedPositions).toBe(0);
    expect(p.ops.filter((o) => o.op === "node.set" && o.field === "position" && o.value === undefined)).toEqual([]);
  });
});

describe("reverse conversion (→ free): freezes the current rendered positions (§4.3:571)", () => {
  it("children do **not move by even 1px**", async () => {
    const s = await loaded();
    const before = rects(s);
    const p = await apply(s, ["svcs"], "free");
    expect(p.frozenPositions).toBe(4);
    const after = rects(s);
    for (const [id, r] of before) {
      const b = after.get(id);
      expect(b, `${id} disappeared`).toBeDefined();
      expect({ id, ...b! }).toEqual({ id, ...r });
    }
    expect(errors(s)).toEqual([]);
  });

  it("without the freeze, children move (control: the inspector's current defect)", async () => {
    const s = await loaded();
    const before = rects(s);
    // Exactly the op `NodeLayoutSection.pickMode("free")` emits: no freeze and no bake.
    await s.dispatch([{ op: "node.set", id: "svcs", field: "layout", value: undefined }]);
    const after = rects(s);
    const moved = [...before]
      .filter(([id, r]) => {
        const b = after.get(id);
        return b !== undefined && (b.x !== r.x || b.y !== r.y);
      })
      .map(([id]) => id);
    // ELK places the children again (wishlist and clips go to the next line), and the resized `svcs` moves
    // **even the sibling `signin`**. Cross-container edges feed into the upper layout, so the shake spreads
    // beyond: only the nodes this control must show are asserted, not the whole set.
    expect(moved).toEqual(expect.arrayContaining(["signin", "wishlist", "clips"]));
  });

  it("**removes only the `mode` key**, since gap and padding take effect in free too", async () => {
    const s = await loaded();
    // `svcs` is `{mode: row, gap: 20}`: gap must survive.
    await apply(s, ["svcs"], "free");
    expect(M(s).nodes.get("svcs")!.def.layout).toEqual({ gap: 20 });
    expect(modeOf(M(s).nodes.get("svcs")!.def)).toBe("free");
  });

  it("`layout` itself disappears if mode was its only key", async () => {
    const s = await loaded(
      [
        "version: 1",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    layout: {mode: row}",
        "    children:",
        "      - {id: a}",
        "      - {id: b}",
        "",
      ].join("\n"),
    );
    await apply(s, ["box"], "free");
    expect(M(s).nodes.get("box")!.def.layout).toBeUndefined();
  });

  it("deleting the whole key in a document with `padding` moves the children (control)", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    position: {x: 0, y: 0}",
      "    layout: {mode: row, gap: 20, padding: 40}",
      "    children:",
      "      - {id: a}",
      "      - {id: b}",
      "      - {id: c}",
      "",
    ].join("\n");
    // Deleting the whole key: `padding: 40` goes, pulling the content-box origin (40,·) to the default
    // (24,·).
    const bad = await loaded(src);
    const beforeBad = rects(bad);
    await bad.dispatch([{ op: "node.set", id: "box", field: "layout", value: undefined }]);
    const afterBad = rects(bad);
    expect(afterBad.get("a")!.x - beforeBad.get("a")!.x).toBe(-16); // 40 → 24

    // Removing only `mode`: no movement.
    const good = await loaded(src);
    const beforeGood = rects(good);
    await apply(good, ["box"], "free");
    for (const [id, r] of beforeGood) expect({ id, ...rects(good).get(id)! }).toEqual({ id, ...r });
  });

  it("does not hard-code the header height: the freeze is exact with large padding too", async () => {
    const s = await loaded(
      [
        "version: 1",
        "defaults:",
        "  layout: {padding: 40}",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    layout: {mode: row, gap: 12}",
        "    children:",
        "      - {id: a}",
        "      - {id: b}",
        "",
      ].join("\n"),
    );
    const before = rects(s);
    await apply(s, ["box"], "free");
    const after = rects(s);
    for (const [id, r] of before) expect({ id, ...after.get(id)! }).toEqual({ id, ...r });
  });
});

describe("round-trip bytes: the only oracle that catches failures the diagnostics are silent about", () => {
  it("conversion → undo restores the original bytes exactly", async () => {
    const s = await loaded(NO_BAKE);
    const before = s.getState().source;
    await apply(s, ["box"], "row");
    expect(s.getState().source).not.toBe(before);
    await s.undo();
    expect(s.getState().source).toBe(before);
  });

  /**
   * **#74 closed that loss**: shorthand positions being normalised to `{x, y}` on delete→undo.
   *
   * The cause was not io but the front of the pipeline: `normalizeNode` folds `[x, y]` before it reaches
   * the store, so **no op's inverse held the original notation**. Instead of remembering notation, #74 made
   * patch undo restore **the source text from just before the edit**, closing three losses at once:
   * notation, quoting and key position. This test flipped from pinning the loss to **pinning the restore**.
   */
  it("shorthand positions come back as they were after delete→undo (#74)", async () => {
    const s = await loaded(SHORTHAND);
    const before = s.getState().source;
    expect(before).toContain("{id: b, position: [300, 0]}");
    await apply(s, ["box"], "row");
    expect(s.getState().source).not.toContain("position: [300, 0]");
    await s.undo();
    expect(s.getState().source).toBe(before);
    expect(s.getState().source).toContain("{id: b, position: [300, 0]}");
    expect(validate(parseDocument(s.getState().source).data).diagnostics).toEqual([]);
  });

  it("bytes come back with a single delete op too, independent of the conversion path (#74)", async () => {
    const s = await loaded(SHORTHAND);
    const before = s.getState().source;
    await s.dispatch([{ op: "node.set", id: "b", field: "position", value: undefined }]);
    expect(s.getState().source).not.toBe(before);
    await s.undo();
    expect(s.getState().source).toBe(before);
  });

  /**
   * The reason the reverse conversion **removes only `mode`** instead of deleting `layout` whole still
   * stands (#63): `padding` and `gap` take effect in free too, so deleting the whole key moves children.
   * Undo bytes are now guaranteed separately by #74, so this test matters for guarding the **forward**
   * property (children do not move).
   */
  it("reverse conversion → undo restores bytes exactly (a side effect of removing only mode)", async () => {
    const s = await loaded();
    const before = s.getState().source;
    await apply(s, ["svcs"], "free");
    expect(s.getState().source).not.toBe(before);
    await s.undo();
    expect(s.getState().source).toBe(before);
  });

  it("the key position stays even when reverting with a whole delete (#74: it used to go canonical)", async () => {
    // Before, reinserting `layout` went to the §10.2 canonical spot, flipping the fixture's `layout` →
    // `tags` order (same line set, different order). #74 restores the pre-edit text, so even the spot is
    // unchanged.
    const s = await loaded();
    const before = s.getState().source;
    await s.dispatch([{ op: "node.set", id: "svcs", field: "layout", value: undefined }]);
    expect(s.getState().source).not.toBe(before);
    await s.undo();
    expect(s.getState().source).toBe(before);
  });

  it("child comments and flow notation survive the conversion", async () => {
    const s = await loaded(NO_BAKE);
    await apply(s, ["box"], "column");
    const src = s.getState().source;
    expect(src).toContain("# first");
    expect(src).toContain("# second");
    expect(src).toContain("# third");
  });
});

describe("group path: a multi-selection is grouped first (§4.3:570)", () => {
  it("groups and then sets the mode on that group", async () => {
    const s = await loaded();
    const p = await apply(s, ["rds", "encoder-host"], "row");
    expect(p.created).toBe(true);
    const g = M(s).nodes.get(p.containerId);
    expect(g).toBeDefined();
    expect(modeOf(g!.def)).toBe("row");
    expect(g!.childIds).toHaveLength(2);
    expect(errors(s)).toEqual([]);
  });

  /**
   * **The child order must be the §4.3 coordinate order**: a defect caught in a real browser.
   *
   * `planGroup` inserts children with `inDocOrder` to keep round-trip bytes, but in a managed layout the
   * array order is the screen order, so left as is, left and right swap. In the fixture (inside
   * `app-server`) the document order is `nginx` → `svcs` while the screen x order is `svcs` → `nginx`, so
   * this group is exactly the counterexample. (Before 2026-12-20, `encoder-host` and `rds` were the
   * counterexample: it dissolved when cross-container edges started to affect layout.)
   */
  it("the child order of the group is **ascending x** (not document order)", async () => {
    const s = await loaded();
    const before = rects(s);
    expect(before.get("svcs")!.x).toBeLessThan(before.get("nginx")!.x);
    // State that the document order is the opposite: if this premise breaks, the test is meaningless.
    expect(M(s).nodes.get("nginx")!.orderIndex).toBeLessThan(M(s).nodes.get("svcs")!.orderIndex);

    const p = await apply(s, ["svcs", "nginx"], "row");
    expect(M(s).nodes.get(p.containerId)!.childIds).toEqual(["svcs", "nginx"]);
    // The left-to-right order is preserved on screen too.
    const after = rects(s);
    expect(after.get("svcs")!.x).toBeLessThan(after.get("nginx")!.x);
  });

  it("leaves no dead positions on the group's children", async () => {
    const s = await loaded();
    const p = await apply(s, ["rds", "encoder-host"], "row");
    for (const id of M(s).nodes.get(p.containerId)!.childIds) {
      expect(M(s).nodes.get(id)!.def.position, `${id} still has a dead position`).toBeUndefined();
    }
    expect(diags(s).filter((d) => d.code === "W303")).toEqual([]);
  });

  it("rejects when the parent uses managed layout: inherits the guard of `groupScope`", async () => {
    const s = await loaded();
    const p = plan(s, ["channels", "wishlist"], "row");
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.reason).toBe("managed");
  });
});

describe("describeLayoutMode: banner sentence", () => {
  it("says what changed and how to undo it", async () => {
    const s = await loaded(NO_BAKE);
    const p = plan(s, ["box"], "row");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const msg = describeLayoutMode(p);
    expect(msg).toContain("layout to row");
    expect(msg).toContain("Mod+Z");
  });

  it("reports the freeze, deletion and pin counts", async () => {
    const s = await loaded();
    const p = plan(s, ["svcs"], "free");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(describeLayoutMode(p)).toContain("froze 4 positions");
  });
});
