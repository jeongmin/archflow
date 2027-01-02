import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { validate, resolve, hashValue } from "@archflow/core";
import type { ArchDoc, LayoutResult, NodeDef, NodeId, Padding, Rect, ResolvedModel } from "@archflow/core";
import { layout } from "./layout.js";
import { contentOffset, toParentRelative } from "./boxmodel.js";
import { resolveOptions, layoutFingerprint } from "./options.js";

// validate → resolve pipeline (normalization including the EdgeString DSL)
function build(input: unknown): ResolvedModel {
  const { doc, diagnostics } = validate(input);
  const errs = diagnostics.filter((d) => d.severity === "error");
  if (errs.length) throw new Error("validate errors: " + JSON.stringify(errs));
  return resolve(doc as ArchDoc);
}

function sortedRects(res: LayoutResult): [NodeId, Rect][] {
  return [...res.rects.entries()].sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  );
}

describe("layout: determinism", () => {
  it("the same model run 100 times → the same rects hash", async () => {
    const model = build({
      version: 1,
      nodes: [
        { id: "user" },
        { id: "cdn" },
        { id: "lb" },
        { id: "web" },
        { id: "api" },
        { id: "db" },
      ],
      edges: ["user -> cdn", "cdn -> lb", "lb -> web", "web -> api", "api -> db"],
    });

    const first = hashValue(sortedRects(await layout(model)));
    for (let i = 0; i < 99; i++) {
      const h = hashValue(sortedRects(await layout(model)));
      expect(h).toBe(first);
    }
  }, 60_000);

  it("the autoPositioned order is stable too", async () => {
    const model = build({
      version: 1,
      nodes: [{ id: "a" }, { id: "b" }, { id: "c" }],
      edges: ["a -> b", "b -> c"],
    });
    const r1 = await layout(model);
    const r2 = await layout(model);
    expect(r2.autoPositioned).toEqual(r1.autoPositioned);
    expect([...r1.autoPositioned].sort()).toEqual(["a", "b", "c"]);
  });
});

describe("layout: partial pins (R36)", () => {
  it("root level: the final rect.x/y of a node with a position equals the input coordinates (exactly)", async () => {
    const model = build({
      version: 1,
      nodes: [{ id: "pinned", position: { x: 500, y: 300 } }, { id: "a" }, { id: "b" }],
      edges: ["a -> b"],
    });
    const res = await layout(model);
    const pinned = res.rects.get("pinned")!;
    expect(pinned.x).toBe(500);
    expect(pinned.y).toBe(300);
    // Leaf auto size = defaultSize 160×84
    expect(pinned).toEqual({ x: 500, y: 300, w: 160, h: 84 });
    // Only what ELK placed is autoPositioned; pinned nodes are excluded
    expect(res.autoPositioned).not.toContain("pinned");
    expect([...res.autoPositioned].sort()).toEqual(["a", "b"]);
  });

  it("nesting: child pins are relative to the parent content-box, accumulated into absolute positions (R10)", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "box",
          position: { x: 100, y: 100 },
          children: [{ id: "child", position: { x: 10, y: 20 } }, { id: "auto1" }],
        },
      ],
    });
    const res = await layout(model, { padding: 16 });
    // box absolute = pin (100,100)
    expect(res.rects.get("box")!.x).toBe(100);
    expect(res.rects.get("box")!.y).toBe(100);
    // contentOffset(box) = { x: padding.l(16), y: header(28)+padding.t(16)=44 }
    // child absolute = 100 + 16 + 10 = 126,  100 + 44 + 20 = 164
    const child = res.rects.get("child")!;
    expect(child.x).toBe(126);
    expect(child.y).toBe(164);
    expect(res.autoPositioned).toContain("auto1");
    expect(res.autoPositioned).not.toContain("child");
  });

  it("a container with only pinned siblings does not run ELK (autoPositioned is empty)", async () => {
    const model = build({
      version: 1,
      nodes: [
        { id: "p", position: { x: 0, y: 0 } },
        { id: "q", position: { x: 300, y: 0 } },
      ],
    });
    const res = await layout(model);
    expect(res.autoPositioned).toEqual([]);
    expect(res.rects.get("p")).toEqual({ x: 0, y: 0, w: 160, h: 84 });
    expect(res.rects.get("q")).toEqual({ x: 300, y: 0, w: 160, h: 84 });
  });
});

describe("layout: manual placement (row/column, array order)", () => {
  it("row: placement order = array order, x accumulates (including gap)", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "bar",
          layout: { mode: "row", gap: 10 },
          children: [{ id: "r1" }, { id: "r2" }, { id: "r3" }],
        },
      ],
    });
    const res = await layout(model);
    const r1 = res.rects.get("r1")!;
    const r2 = res.rects.get("r2")!;
    const r3 = res.rects.get("r3")!;
    // Same row: same y
    expect(r1.y).toBe(r2.y);
    expect(r2.y).toBe(r3.y);
    // x increases in array order
    expect(r1.x).toBeLessThan(r2.x);
    expect(r2.x).toBeLessThan(r3.x);
    // Spacing = childW(160) + gap(10) = 170
    expect(r2.x - r1.x).toBe(170);
    expect(r3.x - r2.x).toBe(170);
    // Manually placed children are not ELK autoPositioned
    expect(res.autoPositioned).not.toContain("r1");
    expect(res.autoPositioned).not.toContain("r2");
    expect(res.autoPositioned).not.toContain("r3");
  });

  it("column: placement order = array order, y accumulates", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "col",
          layout: { mode: "column", gap: 12 },
          children: [{ id: "c1" }, { id: "c2" }, { id: "c3" }],
        },
      ],
    });
    const res = await layout(model);
    const c1 = res.rects.get("c1")!;
    const c2 = res.rects.get("c2")!;
    const c3 = res.rects.get("c3")!;
    expect(c1.x).toBe(c2.x);
    expect(c2.x).toBe(c3.x);
    expect(c1.y).toBeLessThan(c2.y);
    expect(c2.y).toBeLessThan(c3.y);
    // Spacing = childH(84) + gap(12) = 96
    expect(c2.y - c1.y).toBe(96);
    expect(c3.y - c2.y).toBe(96);
  });

  /**
   * Pins, as a matrix, that the public `contentOffset` is the **exact inverse** of the placement
   * inside layout (#35).
   *
   * It covers two things for the first time:
   * - Every `layout(` call in this file had **no options**, so the `opts.padding ≠ 16` path had no
   *   coverage in any package, and that gap let studio's hardcoded 16 in its mirror stay green.
   * - Coordinate accuracy rested only on `:92-96` (the single point padding 16) and the auto size
   *   goldens. The row/column/grid goldens assert only **differences** between siblings, so they pass
   *   even if the whole offset is shifted.
   *
   * Numeric unit checks are in `boxmodel.test.ts`. Here we only check that **the engine agrees** with
   * that function.
   */
  it("contentOffset is the inverse of placement: padding × header matrix (#35)", async () => {
    const CASES: { label: string; padding: Padding; extra: Partial<NodeDef> }[] = [
      { label: "default", padding: 16, extra: {} },
      { label: "padding 40", padding: 40, extra: {} },
      { label: "padding 0", padding: 0, extra: {} },
      { label: "opts per direction", padding: { top: 40, left: 8 }, extra: {} },
      { label: "sublabel", padding: 40, extra: { sublabel: "sub" } },
      { label: "header.show false", padding: 40, extra: { header: { show: false } } },
      { label: "header.place outside", padding: 40, extra: { sublabel: "sub", header: { place: "outside" } } },
      { label: "node padding overrides opts", padding: 40, extra: { layout: { padding: 8 } } },
    ];

    for (const c of CASES) {
      const def: NodeDef = {
        id: "box",
        position: { x: 100, y: 100 }, // Pin: without it the root goes through ELK and the origin moves
        children: [{ id: "child", position: { x: 10, y: 20 } }],
        ...c.extra,
      };
      const model = build({ version: 1, nodes: [def] });
      const opts = resolveOptions({ padding: c.padding });
      const res = await layout(model, opts);

      const boxRect = res.rects.get("box")!;
      const childRect = res.rects.get("child")!;
      const off = contentOffset(def, opts);

      // Forward: where the engine put it = parent origin + contentOffset + child relative position
      expect({ x: childRect.x, y: childRect.y }, `${c.label} forward`).toEqual({
        x: boxRect.x + off.x + 10,
        y: boxRect.y + off.y + 20,
      });
      // Backward: toParentRelative recovers the original relative position
      expect(
        toParentRelative({ def, origin: boxRect }, { x: childRect.x, y: childRect.y }, opts),
        `${c.label} reverse`,
      ).toEqual({ x: 10, y: 20 });
    }
  });

  /**
   * `justify`: main-axis distribution (01-schema §3.3, backlog #22). **Meaningful only when `size` is
   * fixed**: an auto size wraps the children exactly, so the free space is 0 by definition, and since
   * the size derives from the placement result it would also be circular. So under auto the value is
   * ignored **structurally**, even when set.
   *
   * All the numbers can be computed: content main axis = `size − padding×2`, used =
   * `sum of children + gap×(n−1)`.
   */
  describe("justify: main-axis distribution (#22)", () => {
    // 3 children × default width 160, gap 10 → 500 used. Content width = 800 − 16×2 = 768 → 268 free.
    //
    // **The padding is fixed through opts.** This section looks at the distribution rules of `justify`,
    // not the padding default. With the default, every change to that value (16 → 24 on 2026-09-17)
    // would shake all the unrelated expected values. The default itself is pinned in one place,
    // `defaults.test.ts`.
    // (`layout()` does not read the document's `defaults.layout`; it takes it only as the second arg.)
    const rowDoc = (justify?: string): unknown => ({
      version: 1,
      nodes: [
        {
          id: "bar",
          size: { w: 800, h: 200 },
          layout: { mode: "row", gap: 10, ...(justify === undefined ? {} : { justify }) },
          children: [{ id: "a" }, { id: "b" }, { id: "c" }],
        },
      ],
    });
    const xs = async (justify?: string): Promise<number[]> => {
      const res = await layout(build(rowDoc(justify)), { padding: 16 });
      return ["a", "b", "c"].map((id) => res.rects.get(id)!.x);
    };
    const FREE = 768 - (160 * 3 + 10 * 2); // 268

    it("the default (start) begins at the content origin, the same behavior as today", async () => {
      expect(await xs()).toEqual([16, 186, 356]);
      expect(await xs("start")).toEqual([16, 186, 356]);
    });

    it("center shifts by half of the free space", async () => {
      expect(await xs("center")).toEqual([16 + FREE / 2, 186 + FREE / 2, 356 + FREE / 2]);
    });

    it("end shifts by all of the free space: the last child's right side meets the end of the content", async () => {
      const got = await xs("end");
      expect(got).toEqual([16 + FREE, 186 + FREE, 356 + FREE]);
      expect(got[2]! + 160).toBe(800 - 16); // Right end of the content
    });

    it("space-between distributes only **between children**: both ends touch the content sides", async () => {
      const got = await xs("space-between");
      expect(got[0]).toBe(16); // The first child stays put
      expect(got[2]! + 160).toBe(800 - 16); // The last child is at the end
      expect(got[1]! - got[0]!).toBe(got[2]! - got[1]!); // The gaps are equal
    });

    it("column applies the same rules on the y axis", async () => {
      const res = await layout(
        build({
          version: 1,
          nodes: [
            {
              id: "col",
              size: { w: 300, h: 600 },
              layout: { mode: "column", gap: 10, justify: "end" },
              children: [{ id: "a" }, { id: "b" }],
            },
          ],
        }),
        { padding: 16 },
      );
      const b = res.rects.get("b")!;
      expect(b.y + b.h).toBe(600 - 16); // Touches the bottom end of the content
    });

    it("**ignored on auto-sized containers**: the free space is 0 by definition", async () => {
      const autoDoc = (justify: string): unknown => ({
        version: 1,
        nodes: [
          {
            id: "bar",
            layout: { mode: "row", gap: 10, justify },
            children: [{ id: "a" }, { id: "b" }],
          },
        ],
      });
      const base = await layout(build(autoDoc("start")));
      for (const j of ["center", "end", "space-between"]) {
        const got = await layout(build(autoDoc(j)));
        expect(["a", "b"].map((id) => got.rects.get(id)!.x), j).toEqual(
          ["a", "b"].map((id) => base.rects.get(id)!.x),
        );
      }
    });

    it("does not distribute when children overflow: clamping would silently overlap the overflowing ones", async () => {
      const res = await layout(
        build({
          version: 1,
          nodes: [
            {
              id: "bar",
              size: { w: 200, h: 200 }, // content 168 < 330 used
              layout: { mode: "row", gap: 10, justify: "center" },
              children: [{ id: "a" }, { id: "b" }],
            },
          ],
        }),
        { padding: 16 },
      );
      expect(res.rects.get("a")!.x).toBe(16); // Same as start
    });

    it("with one child, space-between equals start: there is nothing to space apart", async () => {
      const one = (justify: string): unknown => ({
        version: 1,
        nodes: [{ id: "bar", size: { w: 800, h: 200 }, layout: { mode: "row", justify }, children: [{ id: "a" }] }],
      });
      const res = await layout(build(one("space-between")), { padding: 16 });
      expect(res.rects.get("a")!.x).toBe(16);
    });

    it("grid is out of scope: the same boundary as `align`", async () => {
      const g = (justify: string): unknown => ({
        version: 1,
        nodes: [
          {
            id: "g",
            size: { w: 800, h: 600 },
            layout: { mode: "grid", cols: 2, gap: 10, justify },
            children: [{ id: "a" }, { id: "b" }, { id: "c" }],
          },
        ],
      });
      const base = await layout(build(g("start")));
      const end = await layout(build(g("end")));
      expect(["a", "b", "c"].map((id) => end.rects.get(id)!.x)).toEqual(
        ["a", "b", "c"].map((id) => base.rects.get(id)!.x),
      );
    });
  });

  // There was no grid golden at all. studio's recovery of the insertion index (02-boxmodel §39·§132)
  // rests on the two invariants here, so they are added: studio reconstructs rows from observed rects,
  // so if these break, **only studio's index silently goes wrong** and no test in this package fails.
  //   (1) array order = row-major cell order
  //   (2) cells in the same row have **exactly the same** y (top aligned), even with mixed heights
  it("grid: row-major placement + equal y within a row (max w per column × max h per row)", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "g",
          layout: { mode: "grid", cols: 2, gap: 10 },
          // Only the 2nd cell is tall: the row height must be that row's maximum, and short cells top-align
          children: [{ id: "a" }, { id: "b", size: { w: 300, h: 200 } }, { id: "c" }, { id: "d" }, { id: "e" }],
        },
      ],
    });
    const res = await layout(model);
    const r = (id: string) => res.rects.get(id)!;

    // Row-major: a·b are row 0, c·d row 1, e row 2 (the partial row)
    expect(r("a").y).toBe(r("b").y);
    expect(r("c").y).toBe(r("d").y);
    expect(r("a").y).toBeLessThan(r("c").y);
    expect(r("c").y).toBeLessThan(r("e").y);
    expect(new Set([r("a").y, r("b").y, r("c").y, r("d").y, r("e").y]).size).toBe(3);

    // Columns: a·c·e are column 0, b·d column 1. The a→b spacing is the **column 0** width (default 160)
    // + gap 10 (b's 300 is the column 1 width, so it does not show up here; it only affects the
    // container's auto width)
    expect(r("a").x).toBe(r("c").x);
    expect(r("c").x).toBe(r("e").x);
    expect(r("b").x).toBe(r("d").x);
    expect(r("b").x - r("a").x).toBe(170);
    // Precondition: the explicit size actually took effect; without it the row height assertions below
    // are meaningless
    expect({ w: r("b").w, h: r("b").h }).toEqual({ w: 300, h: 200 });

    // Row height = per-row maximum (row 0 is b=200) + gap 10
    expect(r("c").y - r("a").y).toBe(210);
    expect(r("e").y - r("c").y).toBe(94); // Row 1 is the default height 84 + gap 10

    // Top aligned: the bottom of the short a is above the bottom of the row band (so the band bottom is
    // the maximum)
    expect(r("a").h).toBeLessThan(r("b").h);
    expect(r("a").y + r("a").h).toBeLessThan(r("b").y + r("b").h);
  });

  it("ignores row position (R11): only array order counts", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "bar",
          layout: { mode: "row" },
          children: [
            { id: "a", position: { x: 999, y: 999 } },
            { id: "b" },
          ],
        },
      ],
    });
    const res = await layout(model);
    const a = res.rects.get("a")!;
    const b = res.rects.get("b")!;
    // position ignored → a is the first cell, left of b
    expect(a.x).toBeLessThan(b.x);
    expect(a.y).toBe(b.y);
    expect(a.x).not.toBe(999);
  });
});

describe("layout: container auto size", () => {
  it("container size = children bbox + padding + header", async () => {
    const model = build({
      version: 1,
      nodes: [
        {
          id: "box",
          position: { x: 0, y: 0 },
          layout: { mode: "row", gap: 0 },
          children: [{ id: "x" }, { id: "y" }],
        },
      ],
    });
    const res = await layout(model, { padding: 16 });
    const box = res.rects.get("box")!;
    // Child width = 160*2, padding l+r = 32 → w = 352
    expect(box.w).toBe(160 * 2 + 32);
    // Header 28 + padding t+b 32 + child height 84 → h = 144
    expect(box.h).toBe(28 + 84 + 32);
  });

  it("an explicit leaf size is kept as is, auto uses defaultSize", async () => {
    const model = build({
      version: 1,
      nodes: [
        { id: "sized", position: { x: 0, y: 0 }, size: { w: 200, h: 120 } },
        { id: "auto", position: { x: 400, y: 0 } },
      ],
    });
    const res = await layout(model);
    expect(res.rects.get("sized")).toEqual({ x: 0, y: 0, w: 200, h: 120 });
    expect(res.rects.get("auto")).toEqual({ x: 400, y: 0, w: 160, h: 84 });
  });
});

describe("layout: goldens (fixtures/minimal)", () => {
  it("validate→resolve→layout rects snapshot + invariants", async () => {
    const path = fileURLToPath(new URL("../../../fixtures/minimal.arch.yaml", import.meta.url));
    const model = build(parseYaml(readFileSync(path, "utf8")));
    const res = await layout(model);

    const ids = [...model.nodes.keys()];
    // Every node is in rects, with integer coordinates and no NaN
    for (const id of ids) {
      const r = res.rects.get(id);
      expect(r, `rect for ${id}`).toBeTruthy();
      expect(Number.isInteger(r!.x)).toBe(true);
      expect(Number.isInteger(r!.y)).toBe(true);
      expect(Number.isInteger(r!.w)).toBe(true);
      expect(Number.isInteger(r!.h)).toBe(true);
    }
    // All 8 nodes without a position are placed by ELK
    expect([...res.autoPositioned].sort()).toEqual([...ids].sort());
    // contentBounds encloses all rects
    expect(res.contentBounds.w).toBeGreaterThan(0);
    expect(res.contentBounds.h).toBeGreaterThan(0);

    expect(sortedRects(res)).toMatchSnapshot();
  });
});

describe("layoutFingerprint", () => {
  it("same options → same fingerprint, changed options → changed fingerprint", () => {
    const a = layoutFingerprint(resolveOptions());
    const b = layoutFingerprint(resolveOptions());
    expect(a).toBe(b);
    const c = layoutFingerprint(resolveOptions({ nodeSpacing: 999 }));
    expect(c).not.toBe(a);
    const d = layoutFingerprint(resolveOptions({ direction: "DOWN" }));
    expect(d).not.toBe(a);
  });
});

describe("layout: a diamond's partners line up with its corners", () => {
  const flow = (direction: "RIGHT" | "DOWN", edges: string[]) =>
    layout(
      build({
        version: 1,
        nodes: [{ id: "start" }, { id: "q", variant: "decision" }, { id: "yes" }, { id: "no" }],
        edges,
      }),
      resolveOptions({ direction }),
    );
  const mid = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

  it("one answer goes on straight, in both directions of flow", async () => {
    const edges = ["start -> q", "q -> yes | Yes", "q -> no | No"];
    const right = (await flow("RIGHT", edges)).rects;
    const at = (id: string) => mid(right.get(id)!);
    expect(at("start").y).toBe(at("q").y);
    expect([at("yes").y, at("no").y]).toContain(at("q").y);
    const down = (await flow("DOWN", edges)).rects;
    expect(mid(down.get("start")!).x).toBe(mid(down.get("q")!).x);
    expect([mid(down.get("yes")!).x, mid(down.get("no")!).x]).toContain(mid(down.get("q")!).x);
  });

  it("a line back does not move the boxes", async () => {
    const there = ["start -> q", "q -> yes | Yes", "q -> no | No"];
    expect(sortedRects(await flow("RIGHT", [...there, "no -> q | Again"]))).toEqual(sortedRects(await flow("RIGHT", there)));
  });
});
