import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { resolve, validate } from "@archflow/core";
import type { ArchDoc, LayoutResult, NodeId, Rect, ResolvedModel } from "@archflow/core";
import { layout } from "./layout.js";
import { components, stackBlocks, type Block } from "./pack.js";
import { layoutFingerprint, resolveOptions, toLayoutOptions } from "./options.js";
import { readingCost } from "./cost.js";

function build(input: unknown): ResolvedModel {
  const { doc, diagnostics } = validate(input);
  const errors = diagnostics.filter((d) => d.severity === "error");
  if (errors.length) throw new Error("validate errors: " + JSON.stringify(errors));
  return resolve(doc as ArchDoc);
}
const load = (path: string): unknown =>
  parseYaml(readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8"));

/** Gaps between vertically stacked boxes, top to bottom. */
function verticalGaps(res: LayoutResult, ids: NodeId[]): number[] {
  const rects = ids.map((id) => res.rects.get(id)!).sort((a, b) => a.y - b.y);
  return rects.slice(1).map((r, i) => r.y - (rects[i]!.y + rects[i]!.h));
}
/** Canvas area per area of leaf boxes: 1 = no space between boxes at all. */
function spaceRatio(model: ResolvedModel, res: LayoutResult): number {
  let leaves = 0;
  for (const [id, r] of res.rects) if (!model.nodes.get(id)!.isContainer) leaves += r.w * r.h;
  return (res.contentBounds.w * res.contentBounds.h) / leaves;
}
const sameX = (res: LayoutResult, ids: NodeId[]): boolean =>
  new Set(ids.map((id) => res.rects.get(id)!.x)).size === 1;

describe("layout: siblings that nothing in their container connects", () => {
  for (const name of ["trade-first", "trade"]) {
    it(`${name}: even gaps in one column, whoever shares an outside partner`, async () => {
      const input = load(`evals/compare/scenario/${name}.arch.yaml`);
      const res = await layout(build(input), toLayoutOptions((input as ArchDoc).defaults?.layout));
      // ws and tg share a partner (sync), auth and rest do not: the gaps used to be 20, 20, 64.
      expect(verticalGaps(res, ["auth", "rest", "ws", "tg"])).toEqual([32, 32, 32]);
      expect(verticalGaps(res, ["android", "desktop"])).toEqual([32]);
      expect(verticalGaps(res, ["pg", "redis"])).toEqual([32]);
      expect(sameX(res, ["auth", "rest", "ws", "tg"])).toBe(true);
    });
  }

  it("the scenario files stay within their space budget", async () => {
    // Before the parts were packed here: 7.51 and 5.87.
    const budget = { "trade-first": 7.2, trade: 5.8 };
    for (const [name, max] of Object.entries(budget)) {
      const input = load(`evals/compare/scenario/${name}.arch.yaml`);
      const model = build(input);
      const res = await layout(model, toLayoutOptions((input as ArchDoc).defaults?.layout));
      expect(spaceRatio(model, res), name).toBeLessThan(max);
    }
  });

  // a has its partner in front of the group, b behind it.
  const twoSided = (layoutDefaults: object = {}): unknown => ({
    version: 1,
    defaults: { layout: layoutDefaults },
    nodes: [{ id: "left" }, { id: "g", children: [{ id: "a" }, { id: "b" }] }, { id: "right" }],
    edges: ["left -> a", "b -> right", "left -> right"],
  });

  it("partners on opposite sides do not stagger the boxes", async () => {
    const res = await layout(build(twoSided()));
    expect(sameX(res, ["a", "b"])).toBe(true);
    expect(res.rects.get("g")!.w).toBe(160 + 24 + 24);
  });

  it("an explicit nodeSpacing applies to them too, and survives resolving the options twice", async () => {
    const opts = toLayoutOptions({ nodeSpacing: 50 });
    expect(verticalGaps(await layout(build(twoSided()), opts), ["a", "b"])).toEqual([50]);
    expect(resolveOptions(resolveOptions(opts)).siblingSpacing).toBe(50);
    expect(resolveOptions(resolveOptions()).siblingSpacing).toBe(32);
  });

  it("an explicit gap keeps its meaning: row/column/grid only", async () => {
    const res = await layout(build(twoSided()), toLayoutOptions({ gap: 8 }));
    expect(verticalGaps(res, ["a", "b"])).toEqual([32]);
  });

  it("groups with no lines at all keep the same spacing", async () => {
    const res = await layout(build({ version: 1, nodes: [{ id: "a" }, { id: "b" }] }));
    expect(verticalGaps(res, ["a", "b"])).toEqual([32]);
  });

  it("many outside partners do not push neighbors apart", async () => {
    const partners = Array.from({ length: 8 }, (_, i) => `p${i}`);
    const res = await layout(
      build({
        version: 1,
        nodes: [
          { id: "src", layout: { mode: "column" }, children: partners.map((id) => ({ id })) },
          { id: "g", children: [{ id: "a" }, { id: "b" }, { id: "z" }] },
        ],
        edges: [...partners.map((p, i) => `${p} -> ${i < 4 ? "a" : "b"}`), "a -> z", "b -> z"],
      }),
    );
    // Connected inside the group, so nodeSpacing applies. Ghosts at the normal spacing made this 176.
    expect(verticalGaps(res, ["a", "b"])).toEqual([64]);
  });

  it("boxes follow the order of their partners instead of the document order", async () => {
    const res = await layout(
      build({
        version: 1,
        nodes: [
          { id: "src", layout: { mode: "column" }, children: [{ id: "p1" }, { id: "p2" }] },
          { id: "g", children: [{ id: "low" }, { id: "high" }] },
        ],
        edges: ["p1 -> high", "p2 -> low"],
      }),
    );
    expect(res.rects.get("high")!.y).toBeLessThan(res.rects.get("low")!.y);
  });
});

describe("components", () => {
  it("keeps the input order, whichever way the edges point", () => {
    const edges = [
      { id: "1", from: "d", to: "a" },
      { id: "2", from: "e", to: "c" },
    ];
    expect(components(["a", "b", "c", "d", "e"], edges)).toEqual([["a", "d"], ["b"], ["c", "e"]]);
  });
});

describe("stackBlocks", () => {
  const box = (id: string, x = 0, y = 0): [string, Rect] => [id, { x, y, w: 100, h: 50 }];
  const block = (boxes: [string, Rect][], trailing = false): Block => ({ boxes: new Map(boxes), trailing });
  // Two layers, the second box lower than the first: free corners at the top right and bottom left.
  const long = block([box("l1"), box("l2", 180, 70)]);

  it("stacks at an even spacing on the leading edge", () => {
    const pos = stackBlocks([block([box("a")]), block([box("b")])], 30, 80, "RIGHT");
    expect([...pos]).toEqual([["a", { x: 0, y: 0 }], ["b", { x: 0, y: 80 }]]);
  });

  it("a short block goes beside a long one where it fits, at the edge its lines leave from", () => {
    expect(stackBlocks([long, block([box("s")])], 30, 80, "RIGHT").get("s")).toEqual({ x: 0, y: 80 });
    expect(stackBlocks([long, block([box("s")], true)], 30, 80, "RIGHT").get("s")).toEqual({ x: 180, y: 150 });
    expect(stackBlocks([block([box("s")], true), long], 30, 80, "RIGHT").get("l1")).toEqual({ x: 0, y: 10 });
  });

  it("mirrors the edges for a reversed direction and swaps the axes for a vertical one", () => {
    expect(stackBlocks([long, block([box("s")])], 30, 80, "LEFT").get("s")!.x).toBe(180);
    expect(stackBlocks([long, block([box("s")], true)], 30, 80, "LEFT").get("s")!.x).toBe(0);
    const pos = stackBlocks([block([box("a")]), block([box("b")])], 30, 80, "DOWN");
    expect(pos.get("b")).toEqual({ x: 130, y: 0 });
  });

  it("a block only slightly shorter than the container stays on the leading edge", () => {
    const wide = block([["w", { x: 0, y: 0, w: 160, h: 50 }]]);
    expect(stackBlocks([wide, block([box("s")], true)], 30, 80, "RIGHT").get("s")!.x).toBe(0);
  });
});

describe("readingCost", () => {
  it("charges for crossings, not for lines that share a box", () => {
    const at = (x: number, y: number): Rect => ({ x, y, w: 10, h: 10 });
    const rects = (c: Rect, d: Rect): Map<NodeId, Rect> =>
      new Map([["a", at(0, 0)], ["b", at(0, 100)], ["c", c], ["d", d]]);
    const nodes = ["a", "b", "c", "d"].map((id) => ({ id }));
    const model = build({ version: 1, nodes, edges: ["a -> c", "b -> d"] });
    const straight = readingCost(model, rects(at(100, 0), at(100, 100)));
    const crossed = readingCost(model, rects(at(100, 100), at(100, 0)));
    expect(straight).toBe(200);
    expect(crossed).toBe(400 + 400); // 200 longer and one crossing
  });
});

describe("layoutFingerprint", () => {
  it("covers the sibling spacing", () => {
    const base = resolveOptions();
    expect(layoutFingerprint({ ...base, siblingSpacing: 1 })).not.toBe(layoutFingerprint(base));
  });
});

describe("layout: passes that do not settle", () => {
  it("gives the same result every time", async () => {
    // Dense two-way traffic between groups, which keeps reordering both sides.
    const ids = (g: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${g}${i}`);
    const input = {
      version: 1,
      nodes: ["a", "b", "c"].map((g) => ({ id: g, children: ids(g, 6).map((id) => ({ id })) })),
      edges: ids("a", 6).flatMap((a, i) => [
        `${a} -> b${(i * 5 + 2) % 6}`,
        `b${i} -> c${(i * 5 + 1) % 6}`,
        `c${i} -> a${(i + 3) % 6}`,
      ]),
    };
    const first = [...(await layout(build(input))).rects];
    for (let i = 0; i < 5; i++) expect([...(await layout(build(input))).rects]).toEqual(first);
  });
});
