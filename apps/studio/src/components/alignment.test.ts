/**
 * Align and distribute planner: backlog #58.
 *
 * There are two oracles: (1) target values from pure arithmetic, (2) **run through the store and
 * actually recompute, then check that unselected nodes did not move**. The latter is why this feature
 * exists: aligning without bake, even an alignment that changes no coordinate by 1px throws an
 * unselected sibling off by `(-392, +792)px`.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { validate, type Rect, type ResolvedModel, type Scene } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import {
  alignScope,
  describeAlign,
  describeForecast,
  describeSpacing,
  forecastOverlap,
  planAlign,
  planEvenSpacing,
  spacingScope,
  suggestGap,
  type AlignOp,
  type SpacingAxis,
} from "./alignment.js";
import { bakeScan, bakeTargets } from "./bake.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");
/** This fixture is the measured basis of #64: 8 top-level nodes 240px apart in x, nearly equal in y. */
const minimal = readFileSync(resolvePath(here, "../../../../fixtures/minimal.arch.yaml"), "utf-8");

async function loaded(src = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
  await store.load(src);
  return store;
}
const M = (s: EditorStore): ResolvedModel => s.getState().model!;
const S = (s: EditorStore): Scene => s.getState().scene!;
const W = (s: EditorStore): ReadonlySet<string> => s.getState().writableNodes;
const sel = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "node", id }));
const rectsOf = (s: EditorStore): Map<string, Rect> =>
  new Map(S(s).nodes.map((n) => [n.id, { ...n.rect }]));
const plan = (s: EditorStore, ids: string[], op: AlignOp) =>
  planAlign({
    writable: W(s),
    model: M(s),
    scene: S(s),
    targets: sel(...ids),
    op,
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
  });

/** Did nodes **outside the selection** move across the alignment? This feature's only safety contract. */
function movedOutside(before: Map<string, Rect>, after: Map<string, Rect>, selected: readonly string[]): string[] {
  const kin = new Set(selected);
  const out: string[] = [];
  for (const [id, b] of before) {
    if (kin.has(id)) continue;
    const a = after.get(id);
    if (a === undefined) continue;
    if (a.x !== b.x || a.y !== b.y) out.push(`${id}:(${a.x - b.x},${a.y - b.y})`);
  }
  return out;
}

describe("alignScope: when it can be used", () => {
  it("rejects fewer than two", async () => {
    const s = await loaded();
    const r = alignScope({ model: M(s), scene: S(s), targets: sel("rds"), op: "left" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("few");
  });

  it("rejects different parents, with **the spec's exact wording**", async () => {
    const s = await loaded();
    const r = alignScope({ model: M(s), scene: S(s), targets: sel("rds", "nginx"), op: "left" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("mixed-parent");
      expect(r.message).toBe("Only items in the same container can be aligned");
    }
  });

  it("rejects row/column parents, since allowing them would only pile up dead `position` values", async () => {
    const s = await loaded();
    // svcs is a row band, live-captions a column band.
    for (const ids of [["channels", "wishlist"], ["apigw", "lambda"]]) {
      const r = alignScope({ model: M(s), scene: S(s), targets: sel(...ids), op: "left" });
      expect(r.ok, ids.join(",")).toBe(false);
      if (!r.ok) expect(r.reason).toBe("managed");
    }
  });

  it("allows free siblings", async () => {
    const s = await loaded();
    const r = alignScope({ model: M(s), scene: S(s), targets: sel("rds", "encoder-host"), op: "left" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.parentId).toBe("cloud");
  });

  it("blocks a collapsed container **only for actions that use size**: left and top look only at x and y", async () => {
    const s = await loaded();
    await s.setActiveView("overview"); // collapse: [live-captions, svcs]
    const targets = sel("app-server", "live-captions");
    expect(alignScope({ model: M(s), scene: S(s), targets, op: "left" }).ok).toBe(true);
    expect(alignScope({ model: M(s), scene: S(s), targets, op: "top" }).ok).toBe(true);
    for (const op of ["right", "bottom", "hcenter", "vcenter"] as const) {
      const r = alignScope({ model: M(s), scene: S(s), targets, op });
      expect(r.ok, op).toBe(false);
      if (!r.ok) expect(r.reason).toBe("collapsed");
    }
  });

  it("rejects distribution with fewer than three", async () => {
    const s = await loaded();
    const r = alignScope({ model: M(s), scene: S(s), targets: sel("rds", "encoder-host"), op: "distributeH" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("few");
  });

  it("rejects distribution when widths exceed the range, since allowing it **reverses the order**", async () => {
    const s = await loaded();
    // `rds` and `live-captions` are stacked in the same column, so the widths of the three exceed the x range.
    const ids = ["encoder-host", "rds", "live-captions"];
    const rs = ids.map((id) => rectsOf(s).get(id)!);
    const span = Math.max(...rs.map((r) => r.x + r.w)) - Math.min(...rs.map((r) => r.x));
    expect(rs.reduce((a, r) => a + r.w, 0)).toBeGreaterThan(span); // Precondition
    const r = alignScope({
      model: M(s),
      scene: S(s),
      targets: sel(...ids),
      op: "distributeH",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("degenerate");
      // A remedy now exists, so the message must point to it (#62): saying "unimplemented" would be a lie.
      expect(r.message).toContain("Spacing ▾");
    }
  });
});

describe("bakeTargets: up the ancestor chain", () => {
  it("includes the **unpositioned** siblings of each level from the selection's parent level to the root", async () => {
    const s = await loaded();
    const got = bakeTargets(M(s), S(s), "app-server", W(s)).sort();
    // app-server level (children) + cloud level (siblings) + root level.
    expect(got).toEqual(["signin", "cloud", "app-server", "live-captions", "encoder-host", "rds", "svcs"].sort());
  });

  it("**skips a level with a band in the ancestor chain**: baking it would leave ignored dead fields", async () => {
    // free > row band > free > two leaves. Children of the middle band (`inner`, `sibling`) have their
    // positions ignored, so they must not be baked. The fixtures lack this combination (band children are
    // all leaves), so a synthetic document is used.
    const src = [
      "version: 1",
      "nodes:",
      "  - id: outer",
      "    children:",
      "      - id: band",
      "        layout: {mode: row}",
      "        children:",
      "          - id: inner",
      "            children: [{id: a}, {id: b}]",
      "          - {id: sibling}",
      "      - {id: outer-sib}",
      "",
    ].join("\n");
    const s = await loaded(src);
    const got = new Set(bakeTargets(M(s), S(s), "inner", W(s)));
    // Includes the inner level (a, b) and outer level (band, outer-sib), and **skips the band level
    // (inner, sibling)**.
    expect(got.has("a")).toBe(true);
    expect(got.has("b")).toBe(true);
    expect(got.has("band")).toBe(true);
    expect(got.has("outer-sib")).toBe(true);
    expect(got.has("inner"), "positions of band children are ignored").toBe(false);
    expect(got.has("sibling"), "positions of band children are ignored").toBe(false);
  });

  it("does not include the band children of the fixture either", async () => {
    const s = await loaded();
    const got = new Set(bakeTargets(M(s), S(s), "svcs", W(s)));
    for (const banded of ["series", "channels", "wishlist", "clips"]) {
      expect(got.has(banded), banded).toBe(false);
    }
  });

  it("does not include nodes that already have a position", async () => {
    const s = await loaded();
    // The fixture's root node user has a position.
    expect(M(s).nodes.get("user")?.def.position).toBeDefined();
    expect(bakeTargets(M(s), S(s), null, W(s))).not.toContain("user");
  });

  /**
   * **Hidden siblings are baked too.** This spot used to say "hidden nodes have no rect, so they are
   * not included", but the premise was false: `hidden` is just a flag and the rect keeps the ELK value
   * (asserted together below). If not included, hidden siblings still enter the ELK input, so they get
   * **rearranged off screen**. Nor does session state leak into the document: layout does not take the
   * view as input, so a hidden rect = the full-view position.
   */
  it("**bakes hidden siblings too**: otherwise they are rearranged off screen", async () => {
    const src = [
      "version: 1",
      "nodes: [{id: a}, {id: b}, {id: ghost}]",
      "views:",
      "  - {id: only, label: Just two, match: {nodes: [a, b]}}",
      "",
    ].join("\n");
    const s = await loaded(src);
    const rectBefore = { ...S(s).nodes.find((n) => n.id === "ghost")!.rect };
    await s.setActiveView("only");
    // Nodes outside a view are **dimmed** by default, so hiding must be stated explicitly (§5.4).
    await s.setOthersOverride("hide");
    const ghost = S(s).nodes.find((n) => n.id === "ghost")!;
    expect(ghost.hidden).toBe(true);
    expect(ghost.rect).toEqual(rectBefore); // The position stays even when hidden: where the old premise was wrong

    const got = new Set(bakeTargets(M(s), S(s), null, W(s)));
    expect(got.has("a")).toBe(true);
    expect(got.has("ghost"), "hidden siblings must be frozen too").toBe(true);

    // And alignment must **not throw** in that state.
    const p = plan(s, ["a", "b"], "left");
    expect(p.ok).toBe(true);
  });

  /**
   * Nodes the source cannot edit are not baked: including them makes `applyOpsToSource` throw and
   * dispatch **cancels the whole array**, so one sibling the user never touched kills the gesture (#57).
   */
  it("**does not bake nodes the source cannot edit (alias items)**: that would cancel the whole gesture", async () => {
    const src = [
      "version: 1",
      "x-tpl: &tpl {id: tpl, label: Template}",
      "nodes:",
      "  - id: box",
      "    children:",
      "      - *tpl",
      "      - {id: a}",
      "      - {id: b}",
      "",
    ].join("\n");
    const s = await loaded(src);
    expect(validate(parseDocument(src).data).diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    // The model knows all three siblings and none has a position, but the source cannot edit `tpl`. Since
    // #57 the source map does find `tpl` (for selection sync; the span is the alias site) and marks it
    // separately in `aliasedNodes`.
    expect(M(s).nodes.get("tpl")?.def.position).toBeUndefined();
    expect(s.getState().writableNodes.has("tpl")).toBe(false);

    const scan = bakeScan(M(s), S(s), "box", W(s));
    expect(scan.targets).not.toContain("tpl");
    expect(scan.skipped).toEqual(["tpl"]);
    // Control: the siblings that can be baked are included as usual.
    expect(scan.targets).toContain("a");

    // And alignment must **actually apply** to that document (it used to be wholly cancelled with E999).
    const p = plan(s, ["a", "b"], "left");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(await s.dispatch(p.ops)).toBe(true);
  });
});

describe("alignment **moves nothing outside the selection**: the reason this feature exists", () => {
  it("writing positions without bake throws unselected siblings off (repro)", async () => {
    const s = await loaded();
    const before = rectsOf(s);
    const r = S(s).nodes.find((n) => n.id === "app-server")!.rect;
    // Only bakes them **exactly where they are now**: no coordinate changes by even 1px.
    await s.dispatch({
      op: "node.set",
      id: "app-server",
      field: "position",
      value: s.toRelativePositionIn("cloud", { x: r.x, y: r.y }),
    });
    expect(movedOutside(before, rectsOf(s), ["app-server"]).length).toBeGreaterThan(0);
  });

  it("with the planner, **nothing** outside the selection moves", async () => {
    const s = await loaded();
    const before = rectsOf(s);
    const ids = ["rds", "encoder-host"];
    const p = plan(s, ids, "left");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(await s.dispatch(p.ops)).toBe(true);
    // **Descendants** of the selection move with their parent: that is normal.
    const kin = [...ids, ...ids.flatMap((id) => [...(M(s).nodes.get(id)?.childIds ?? [])])];
    expect(movedOutside(before, rectsOf(s), kin)).toEqual([]);
  });

  it("top align also keeps the screen steady, where ancestors would jump without bake", async () => {
    const s = await loaded();
    const beforeBounds = { ...S(s).bounds };
    const p = plan(s, ["rds", "encoder-host"], "top");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    await s.dispatch(p.ops);
    const after = S(s).bounds;
    expect({ x: after.x, y: after.y }).toEqual({ x: beforeBounds.x, y: beforeBounds.y });
  });

  it("produces a valid document with no W303", async () => {
    const s = await loaded();
    const p = plan(s, ["rds", "encoder-host"], "left");
    if (!p.ok) throw new Error("plan failed");
    await s.dispatch(p.ops);
    const diags = validate(parseDocument(s.getState().source).data).diagnostics;
    expect(diags.filter((d) => d.severity === "error")).toEqual([]);
    expect(diags.filter((d) => d.code === "W303")).toEqual([]);
  });

  it("bake + align reverts to the exact bytes with **one undo**", async () => {
    const s = await loaded();
    const src = s.getState().source;
    const p = plan(s, ["rds", "encoder-host"], "left");
    if (!p.ok) throw new Error("plan failed");
    expect(p.bakedCount).toBeGreaterThan(0); // Had they been sent separately, this would be 0
    await s.dispatch(p.ops);
    expect(s.getState().source).not.toBe(src);
    await s.undo();
    expect(s.getState().source).toBe(src);
    expect(s.getState().dirty).toBe(false);
  });

  it("the second of two identical alignments moves nothing (idempotent)", async () => {
    const s = await loaded();
    const p1 = plan(s, ["rds", "encoder-host"], "left");
    if (!p1.ok) throw new Error("plan failed");
    await s.dispatch(p1.ops);
    const mid = rectsOf(s);
    const p2 = plan(s, ["rds", "encoder-host"], "left");
    expect(p2.ok).toBe(true);
    if (!p2.ok) return;
    expect(p2.movedCount).toBe(0);
    if (p2.ops.length > 0) await s.dispatch(p2.ops);
    expect(rectsOf(s)).toEqual(mid);
  });
});

describe("alignment arithmetic", () => {
  /** Synthetic document: fixture widths are all even, so rounding differences do not reproduce. */
  const SYN = [
    "version: 1",
    "nodes:",
    "  - id: box",
    "    children:",
    "      - {id: a, position: {x: 0, y: 0}, size: {w: 101, h: 51}}",
    "      - {id: b, position: {x: 200, y: 40}, size: {w: 60, h: 30}}",
    "      - {id: c, position: {x: 400, y: 90}, size: {w: 100, h: 50}}",
    "",
  ].join("\n");

  const originsAfter = async (op: AlignOp): Promise<Record<string, [number, number]>> => {
    const s = await loaded(SYN);
    const p = plan(s, ["a", "b", "c"], op);
    if (!p.ok) throw new Error(`refused: ${p.message}`);
    await s.dispatch(p.ops);
    const out: Record<string, [number, number]> = {};
    for (const id of ["a", "b", "c"]) {
      const d = M(s).nodes.get(id)!.def.position as { x: number; y: number };
      out[id] = [d.x, d.y];
    }
    return out;
  };

  it("left / right / horizontal center", async () => {
    expect(await originsAfter("left")).toEqual({ a: [0, 0], b: [0, 40], c: [0, 90] });
    // bbox right edge = max(x+w) = 500
    expect(await originsAfter("right")).toEqual({ a: [399, 0], b: [440, 40], c: [400, 90] });
    // center 250 → a: 250-50.5 = 199.5 → rounds to 200
    expect(await originsAfter("hcenter")).toEqual({ a: [200, 0], b: [220, 40], c: [200, 90] });
  });

  it("top / bottom / vertical center", async () => {
    expect(await originsAfter("top")).toEqual({ a: [0, 0], b: [200, 0], c: [400, 0] });
    // bbox bottom edge = max(y+h) = 140
    expect(await originsAfter("bottom")).toEqual({ a: [0, 89], b: [200, 110], c: [400, 90] });
    // center 70 → a: 70-25.5 = 44.5 → 45
    expect(await originsAfter("vcenter")).toEqual({ a: [0, 45], b: [200, 55], c: [400, 45] });
  });

  it("horizontal distribution: ends fixed, middle evenly spaced", async () => {
    // span = 500, sum of widths = 261, gap = (500-261)/2 = 119.5
    // a: 0 / b: 101+119.5 = 220.5 → 221 / c: 500-100 = 400
    expect(await originsAfter("distributeH")).toEqual({ a: [0, 0], b: [221, 40], c: [400, 90] });
  });

  it("distribution does **no cumulative rounding**: the right end must not drift", async () => {
    const SEVEN = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    children:",
      ...Array.from({ length: 7 }, (_, i) =>
        `      - {id: n${i}, position: {x: ${i * 150}, y: 0}, size: {w: 43, h: 30}}`,
      ),
      "",
    ].join("\n");
    const s = await loaded(SEVEN);
    const ids = Array.from({ length: 7 }, (_, i) => `n${i}`);
    const p = plan(s, ids, "distributeH");
    if (!p.ok) throw new Error(p.message);
    await s.dispatch(p.ops);
    const last = M(s).nodes.get("n6")!.def.position as { x: number };
    // The right end must be **exactly in place** (900). Cumulative rounding would push it.
    expect(last.x).toBe(900);
  });
});

describe("result report", () => {
  it("counts overlapping pairs, which really happen since alignment matches only one axis", async () => {
    const s = await loaded();
    // `encoder-host` and `live-captions` overlap vertically, so aligning left really stacks them.
    const p = plan(s, ["encoder-host", "live-captions"], "left");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.overlapPairs).toBeGreaterThan(0);
    expect(describeAlign(p)).toContain("overlap");
  });

  it("the banner text announces the bake, since positions fixed in the document are hard to revert", async () => {
    const s = await loaded();
    const p = plan(s, ["rds", "encoder-host"], "left");
    if (!p.ok) throw new Error("plan failed");
    expect(describeAlign(p)).toMatch(/\d+ positions? fixed in the document/);
    expect(describeAlign(p)).toContain("Mod+Z");
  });
});

// ══════════════════════════════════════════════════════════════════
// Even spacing (§4.2 · backlog #62)
// ══════════════════════════════════════════════════════════════════

const spacing = (s: EditorStore, ids: string[], axis: SpacingAxis, gap: number) =>
  planEvenSpacing({
    writable: W(s),
    model: M(s),
    scene: S(s),
    targets: sel(...ids),
    axis,
    gap,
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
  });

describe("spacingScope: covers where distribution cannot", () => {
  it("**passes for groups distribution rejects**, which is why this tool exists", async () => {
    const s = await loaded();
    const ids = ["encoder-host", "rds", "live-captions"];
    // On the same selection, distribution rejects as degenerate (test above).
    expect(alignScope({ model: M(s), scene: S(s), targets: sel(...ids), op: "distributeH" }).ok).toBe(false);
    // Even spacing fixes only the first element and pushes the rest, so it always works.
    expect(spacingScope({ model: M(s), scene: S(s), targets: sel(...ids) }).ok).toBe(true);
  });

  it("works **from two**: distribution needs three", async () => {
    const s = await loaded();
    const two = sel("rds", "encoder-host");
    expect(alignScope({ model: M(s), scene: S(s), targets: two, op: "distributeH" }).ok).toBe(false);
    expect(spacingScope({ model: M(s), scene: S(s), targets: two }).ok).toBe(true);
  });

  it("inherits **the same guards** as alignment: mixed parents, managed layout, collapsed", async () => {
    const s = await loaded();
    const mixed = spacingScope({ model: M(s), scene: S(s), targets: sel("rds", "nginx") });
    expect(mixed.ok).toBe(false);
    if (!mixed.ok) expect(mixed.reason).toBe("mixed-parent");

    const managed = spacingScope({ model: M(s), scene: S(s), targets: sel("channels", "wishlist") });
    expect(managed.ok).toBe(false);
    if (!managed.ok) expect(managed.reason).toBe("managed");

    await s.setActiveView("overview"); // collapse: [live-captions, svcs]
    const collapsed = spacingScope({ model: M(s), scene: S(s), targets: sel("app-server", "live-captions") });
    expect(collapsed.ok).toBe(false);
    // Sequential placement reads w/h, so using the preset shrunken card would misalign on expand.
    if (!collapsed.ok) expect(collapsed.reason).toBe("collapsed");
  });
});

describe("suggestGap: the positive median, not the mean", () => {
  it("filters out negative adjacent gaps in 2D arrangements", async () => {
    const s = await loaded();
    // `encoder-host` → `rds` is a positive gap, `rds` ↔ `live-captions` stacked in one column is negative: the
    // mean is negative.
    const r = rectsOf(s);
    const crmServer = r.get("encoder-host")!;
    const rds = r.get("rds")!;
    const captions = r.get("live-captions")!;
    const positive = rds.x - (crmServer.x + crmServer.w);
    const negative = captions.x - (rds.x + rds.w);
    expect(positive).toBeGreaterThan(0); // Precondition
    expect(positive + negative).toBeLessThan(0); // Precondition: using the mean yields a negative number
    expect(suggestGap({ scene: S(s), targets: sel("encoder-host", "rds", "live-captions"), axis: "h" })).toBe(positive);
  });

  it("uses the engine default 24 when there is no positive sample", async () => {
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
    expect(suggestGap({ scene: S(s), targets: sel("a", "b"), axis: "h" })).toBe(24);
  });
});

describe("planEvenSpacing: first element fixed, the rest pushed", () => {
  it("makes the main-axis gap exactly gap and keeps the other axis", async () => {
    const s = await loaded();
    const ids = ["app-server", "encoder-host", "rds", "live-captions"];
    const before = rectsOf(s);
    const p = spacing(s, ids, "h", 40);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(await s.dispatch(p.ops)).toBe(true);
    const after = rectsOf(s);

    const sorted = [...ids].sort((a, b) => before.get(a)!.x - before.get(b)!.x);
    // The first element stays put.
    expect(after.get(sorted[0]!)!.x).toBe(before.get(sorted[0]!)!.x);
    for (let i = 1; i < sorted.length; i++) {
      const prev = after.get(sorted[i - 1]!)!;
      const cur = after.get(sorted[i]!)!;
      expect(cur.x - (prev.x + prev.w), `${sorted[i]} spacing`).toBe(40);
      // The other axis (y) is not touched.
      expect(cur.y).toBe(before.get(sorted[i]!)!.y);
    }
    expect(validate(parseDocument(s.getState().source).data).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("the vertical axis works the same", async () => {
    const s = await loaded();
    const ids = ["app-server", "encoder-host", "rds"];
    const before = rectsOf(s);
    const p = spacing(s, ids, "v", 12);
    if (!p.ok) throw new Error(p.message);
    await s.dispatch(p.ops);
    const after = rectsOf(s);
    const sorted = [...ids].sort((a, b) => before.get(a)!.y - before.get(b)!.y);
    for (let i = 1; i < sorted.length; i++) {
      const prev = after.get(sorted[i - 1]!)!;
      expect(after.get(sorted[i]!)!.y - (prev.y + prev.h)).toBe(12);
      expect(after.get(sorted[i]!)!.x).toBe(before.get(sorted[i]!)!.x);
    }
  });

  it("**nodes outside the selection do not move**: same bake contract as alignment", async () => {
    const s = await loaded();
    const ids = ["rds", "encoder-host"];
    const before = rectsOf(s);
    const p = spacing(s, ids, "h", 30);
    if (!p.ok) throw new Error(p.message);
    expect(p.bakedCount).toBeGreaterThan(0);
    await s.dispatch(p.ops);
    // **Descendants** of the selection move with their parent: normal (same rule as the align test above).
    const kin = [...ids, ...ids.flatMap((id) => [...(M(s).nodes.get(id)?.childIds ?? [])])];
    expect(movedOutside(before, rectsOf(s), kin)).toEqual([]);
  });

  it("**creates no overlap**: sequential placement with gap ≥ 0 makes it structurally impossible", async () => {
    const s = await loaded();
    const ids = ["app-server", "encoder-host", "rds", "live-captions"];
    const p = spacing(s, ids, "h", 0);
    if (!p.ok) throw new Error(p.message);
    await s.dispatch(p.ops);
    const r = rectsOf(s);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = r.get(ids[i]!)!;
        const b = r.get(ids[j]!)!;
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap, `${ids[i]} ↔ ${ids[j]}`).toBe(false);
      }
    }
  });

  it("clamps a negative gap to 0: no instruction to overlap is accepted", async () => {
    const s = await loaded();
    const p = spacing(s, ["rds", "encoder-host"], "h", -50);
    if (!p.ok) throw new Error(p.message);
    expect(p.gap).toBe(0);
  });

  it("rounds a decimal gap: it is typed, not dragged, but keeps the source tidy", async () => {
    const s = await loaded();
    const p = spacing(s, ["rds", "encoder-host"], "h", 17.6);
    if (!p.ok) throw new Error(p.message);
    expect(p.gap).toBe(18);
  });

  it("**bakes unpositioned nodes** even when already at that gap, or ELK would replace them", async () => {
    const s = await loaded();
    const ids = ["rds", "encoder-host"];
    // Neither node has a position (both placed by ELK).
    expect(M(s).nodes.get("rds")?.def.position).toBeUndefined();
    const gap = suggestGap({ scene: S(s), targets: sel(...ids), axis: "h" });
    const p = spacing(s, ids, "h", gap);
    if (!p.ok) throw new Error(p.message);
    expect(p.movedCount).toBe(0); // Already at that gap
    await s.dispatch(p.ops);
    for (const id of ids) expect(M(s).nodes.get(id)?.def.position, id).toBeDefined();
  });

  it("undo restores the bytes", async () => {
    const s = await loaded(
      [
        "version: 1",
        "nodes:",
        "  - id: box",
        "    position: {x: 0, y: 0}",
        "    size: {w: 900, h: 600}",
        "    children:",
        "      - {id: a, position: {x: 0, y: 0}}      # first",
        "      - {id: b, position: {x: 300, y: 0}}    # second",
        "",
      ].join("\n"),
    );
    const src = s.getState().source;
    const p = spacing(s, ["a", "b"], "h", 8);
    if (!p.ok) throw new Error(p.message);
    await s.dispatch(p.ops);
    expect(s.getState().source).not.toBe(src);
    await s.undo();
    expect(s.getState().source).toBe(src);
  });

  it("the banner states the axis, gap and bake", async () => {
    const s = await loaded();
    const p = spacing(s, ["rds", "encoder-host"], "h", 30);
    if (!p.ok) throw new Error(p.message);
    const msg = describeSpacing(p);
    expect(msg).toContain("horizontal spacing to 30");
    expect(msg).toMatch(/\d+ positions? fixed in the document/);
    expect(msg).toContain("Mod+Z");
  });
});

describe("#64 overlap forecast: known before pressing", () => {
  const ALL8 = ["user", "cdn", "lb", "web", "api", "worker", "db", "cache"];

  it("**disaster or harmless depends on direction for the same selection**: the basis of this item", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    const f = (op: AlignOp) => forecastOverlap({ model: M(s), scene: S(s), targets: sel(...ALL8), op });
    // 8 spread in x with nearly equal y → collapsing x ruins it, collapsing y costs nothing.
    expect(f("left").pairs).toBe(21);
    expect(f("left").total).toBe(28);
    expect(f("top").pairs).toBe(1);
  });

  it("the remedy axis is **perpendicular** to the alignment axis", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    const f = (op: AlignOp) => forecastOverlap({ model: M(s), scene: S(s), targets: sel(...ALL8), op });
    expect(f("left").remedy).toBe("v");
    expect(f("hcenter").remedy).toBe("v");
    expect(f("right").remedy).toBe("v");
    expect(f("top").remedy).toBe("h"); // Give an axis if even 1 pair overlaps
  });

  it("gives no remedy without overlap, so the tooltip says nothing", async () => {
    const s = await loaded();
    // Of platform's 3 top-level nodes, user and waf are side by side and top align creates no overlap.
    const f = forecastOverlap({ model: M(s), scene: S(s), targets: sel("user", "waf"), op: "top" });
    expect(f.pairs).toBe(0);
    expect(f.remedy).toBeNull();
    expect(describeForecast(f)).toBeNull();
  });

  it("gives 0 for a rejected selection: the tooltip prefers the rejection message", async () => {
    const s = await loaded();
    const f = forecastOverlap({ model: M(s), scene: S(s), targets: sel("user"), op: "left" });
    expect(f).toEqual({ pairs: 0, total: 0, remedy: null });
  });

  it("**forecast and execution give the same number**: two copies would make the warning a lie", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    for (const op of ["left", "top", "hcenter", "vcenter", "right", "bottom"] as const) {
      const f = forecastOverlap({ model: M(s), scene: S(s), targets: sel(...ALL8), op });
      const p = plan(s, ALL8, op);
      expect(p.ok).toBe(true);
      if (!p.ok) continue;
      expect(p.overlapPairs).toBe(f.pairs);
      expect(p.remedy).toBe(f.remedy);
    }
  });

  it("**exact touching is not overlap**: even spacing with gap 0 must not raise a warning", async () => {
    // A document where two cards share a boundary exactly. `top` keeps y, so they stay touching.
    const touching = [
      "version: 1",
      "nodes:",
      "  - {id: a, label: A, position: [0, 0], size: [160, 84]}",
      "  - {id: b, label: B, position: [160, 0], size: [160, 84]}",
      "",
    ].join("\n");
    const s = await loaded(touching);
    const f = forecastOverlap({ model: M(s), scene: S(s), targets: sel("a", "b"), op: "top" });
    expect(f.pairs).toBe(0);
    expect(f.remedy).toBeNull();
    // Conversely, biting in by even 1px is overlap.
    const over = touching.replace("position: [160, 0]", "position: [159, 0]");
    const s2 = await loaded(over);
    expect(forecastOverlap({ model: M(s2), scene: S(s2), targets: sel("a", "b"), op: "top" }).pairs).toBe(1);
  });

  it("the forecast text states the pair count and the remedy axis", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    const msg = describeForecast(forecastOverlap({ model: M(s), scene: S(s), targets: sel(...ALL8), op: "left" }));
    expect(msg).toContain("21 of 28");
    expect(msg).toContain("vertical");
    expect(msg).toContain("Spacing ▾");
  });

  it("the banner also names the remedy instead of ending with a number", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    const p = plan(s, ALL8, "left");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const banner = describeAlign(p);
    expect(banner).toContain("21 pairs overlap");
    expect(banner).toContain("even vertical spacing");
  });

  it("**the remedy actually works**: 21 pairs from left align → vertical even spacing → 0 pairs", async () => {
    const s = await loaded(minimal);
    await s.setActiveView(null);
    const rel = (pid: string | null, abs: { x: number; y: number }) => s.toRelativePositionIn(pid, abs);
    const count = (): number => {
      const rs = ALL8.map((id) => S(s).nodes.find((n) => n.id === id)!.rect);
      let n = 0;
      for (let i = 0; i < rs.length; i++)
        for (let j = i + 1; j < rs.length; j++) {
          const a = rs[i]!, b = rs[j]!;
          if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) n++;
        }
      return n;
    };
    expect(count()).toBe(0);

    const a = plan(s, ALL8, "left");
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(await s.dispatch(a.ops)).toBe(true);
    expect(count()).toBe(21); // Exactly as forecast

    const axis: SpacingAxis = a.remedy!;
    const gap = suggestGap({ scene: S(s), targets: sel(...ALL8), axis });
    const sp = planEvenSpacing({ model: M(s), scene: S(s), writable: W(s), targets: sel(...ALL8), axis, gap, toRelativeIn: rel });
    expect(sp.ok).toBe(true);
    if (!sp.ok) return;
    expect(await s.dispatch(sp.ops)).toBe(true);
    expect(count()).toBe(0); // Remedy complete
  });
});
