import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { applyOps } from "./patch.js";
import type { ArchDoc, DocPatchOp } from "./types.js";

function base(): ArchDoc {
  return {
    version: 1,
    nodes: [
      { id: "a", children: [{ id: "a1" }, { id: "a2" }] },
      { id: "b" },
      { id: "c" },
    ],
    edges: [
      { from: "a1", to: "b" },
      { from: "a1", to: "b" },
      { from: "b", to: "c", kind: "x" },
    ],
    views: [{ id: "v1", collapse: ["a"] }, { id: "v2" }],
  };
}

/** Applying an op and then its inverse must give the original (R35 identity invariant). */
function identity(op: DocPatchOp) {
  const doc = base();
  const out = applyOps(doc, [op]);
  const back = applyOps(out.doc, out.inverse);
  expect(back.doc).toEqual(doc);
  return out;
}

describe("applyOps: inverse identity (13 ops)", () => {
  it("node.add", () => identity({ op: "node.add", parentId: "a", index: 1, node: { id: "a3" } }));
  it("node.remove", () => identity({ op: "node.remove", id: "a2" }));
  it("node.move", () => identity({ op: "node.move", id: "a1", parentId: null, index: 0 }));
  it("node.set", () => identity({ op: "node.set", id: "b", field: "label", value: "B!" }));
  it("node.rename (rewrites edge references)", () => {
    const out = identity({ op: "node.rename", id: "a1", newId: "a1x" });
    expect(out.doc.edges!.filter((e) => e.from === "a1x")).toHaveLength(2);
  });
  it("node.wrap (contiguous siblings)", () => {
    const out = identity({ op: "node.wrap", ids: ["b", "c"], container: { id: "g" } });
    const g = out.doc.nodes.find((n) => n.id === "g")!;
    expect(g.children!.map((c) => c.id)).toEqual(["b", "c"]);
  });
  it("node.unwrap", () => {
    const out = identity({ op: "node.unwrap", id: "a" });
    expect(out.doc.nodes.map((n) => n.id)).toEqual(["a1", "a2", "b", "c"]);
  });
  it("edge.add", () => identity({ op: "edge.add", edge: { from: "a2", to: "c" }, index: 1 }));
  it("edge.remove", () => identity({ op: "edge.remove", id: "a1->b~1" }));
  it("edge.set", () => identity({ op: "edge.set", id: "b->c~0", field: "label", value: "hi" }));
  it("edge.reverse (renumbers parallel edges, swaps the sides including whether they exist)", () => {
    const out = identity({ op: "edge.reverse", id: "a1->b~0" });
    // The second a1->b inherits ordinal 0, and the reversed one becomes b->a1~0 (the #54 ordinal trap).
    expect(out.inverse).toEqual([{ op: "edge.reverse", id: "b->a1~0" }]);
    expect(out.doc.edges![0]).toEqual({ from: "b", to: "a1" });
  });
  it("view.upsert (new)", () => identity({ op: "view.upsert", view: { id: "v3", others: "hide" } }));
  it("view.upsert (replaces an existing one)", () => identity({ op: "view.upsert", view: { id: "v1", collapse: ["b"] } }));
  it("view.remove (the last one)", () => identity({ op: "view.remove", id: "v2" }));
});

describe("applyOps: node.rename rewrites view references too", () => {
  it("changes the collapse references", () => {
    const out = applyOps(base(), [{ op: "node.rename", id: "a", newId: "aa" }]);
    expect(out.doc.views![0]!.collapse).toEqual(["aa"]);
  });
});

describe("applyOps: identity property (node.set, ≥1000 runs)", () => {
  it("after setting any field to any value, the inverse restores the original", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<"label" | "sublabel" | "icon" | "endpoint">("label", "sublabel", "icon", "endpoint"),
        fc.oneof(fc.string(), fc.constant(undefined)),
        fc.constantFrom("a", "b", "c", "a1", "a2"),
        (field, value, id) => {
          const doc = base();
          const out = applyOps(doc, [{ op: "node.set", id, field, value }]);
          const back = applyOps(out.doc, out.inverse);
          expect(back.doc).toEqual(doc);
        },
      ),
      { numRuns: 1000 },
    );
  });
});

/**
 * The inverse of `edge.add` must be built from the **effective position of the inserted item**
 * (measured while investigating backlog #11). It used to use `op.index` as is, so in the domain
 * where `splice` clamps, `ids[at]` became `undefined`, the inverse became
 * `{op:"edge.remove", id: undefined}` and **undo failed permanently**. The studio puts a failed undo
 * entry back on the stack, so `Mod+Z` stays blocked.
 */
describe("applyOps: the inverse of edge.add (#11)", () => {
  const add = (index: number | undefined) =>
    applyOps(base(), [{ op: "edge.add", edge: { from: "b", to: "c" }, index }]);

  it("the inverse restores the original for in-range, end and out-of-range indexes", () => {
    // `99` (out of range) is the heart of this guard: `splice` clamps to the end, so there is no
    // `ids[op.index]`.
    for (const index of [undefined, 0, 1, 3, 4, 99]) {
      const doc = base();
      const out = applyOps(doc, [{ op: "edge.add", edge: { from: "b", to: "c" }, index }]);
      expect(out.inverse[0]).toMatchObject({ op: "edge.remove" });
      expect((out.inverse[0] as { id?: string }).id, `index ${index}`).toBeDefined();
      const back = applyOps(out.doc, out.inverse);
      expect(back.doc, `index ${index}`).toEqual(doc);
    }
  });

  it("the inverse removes the edge just added, even when the same pair already exists", () => {
    // There are already two `a1 -> b`, with derived ids `~0`·`~1`. Inserting at 0 shifts the ordinals.
    const doc = base();
    const out = applyOps(doc, [{ op: "edge.add", edge: { from: "a1", to: "b", kind: "x" }, index: 0 }]);
    expect(applyOps(out.doc, out.inverse).doc).toEqual(doc);
  });

  it("an out-of-range index still appends at the end going forward", () => {
    expect(add(99).doc.edges).toHaveLength(4);
    expect(add(99).doc.edges![3]).toEqual({ from: "b", to: "c" });
  });
});

/**
 * The domain of the insertion `index`: an integer of 0 or more, or omitted (backlog #11). The
 * contract that 03-ux §1.3 had written down as "producer discipline" is now **enforced**: with a
 * negative number core counted from the back with `splice(-1)` while io appended at the end, so
 * doc↔source diverged with 0 diagnostics, and with a fraction io threw a raw TypeError.
 */
describe("applyOps: the insertion index domain (#11)", () => {
  const bad = [-1, -2, -99, 0.5, 1.5, NaN, Infinity, -Infinity];

  it("node.add rejects negative and fractional values", () => {
    for (const index of bad) {
      expect(() => applyOps(base(), [{ op: "node.add", parentId: "a", node: { id: "x" }, index }]),
        String(index)).toThrow(/integer of 0 or more/);
    }
  });

  it("node.move and edge.add do too", () => {
    for (const index of bad) {
      expect(() => applyOps(base(), [{ op: "node.move", id: "a1", parentId: null, index }])).toThrow(/integer of 0 or more/);
      expect(() => applyOps(base(), [{ op: "edge.add", edge: { from: "b", to: "c" }, index }])).toThrow(/integer of 0 or more/);
    }
  });

  it("rejection does not touch the doc: applyOps works on a copy of the input", () => {
    const doc = base();
    const snapshot = JSON.stringify(doc);
    expect(() => applyOps(doc, [{ op: "node.add", parentId: "a", node: { id: "x" }, index: -1 }])).toThrow();
    expect(JSON.stringify(doc)).toBe(snapshot);
  });

  it("the legal domain passes through unchanged", () => {
    for (const index of [undefined, 0, 1, 2, 99]) {
      expect(() => applyOps(base(), [{ op: "node.add", parentId: "a", node: { id: "x" }, index }])).not.toThrow();
    }
  });
});

describe("reverseEdgeDef: an involution (twice = original)", () => {
  it("with only fromSide, it moves to toSide without creating a new auto", async () => {
    const { reverseEdgeDef } = await import("./patch.js");
    const e = { from: "a", to: "b", fromSide: "top" as const, waypoints: [{ x: 1, y: 1 }, { x: 2, y: 2 }] };
    reverseEdgeDef(e);
    expect(e).toEqual({ from: "b", to: "a", toSide: "top", waypoints: [{ x: 2, y: 2 }, { x: 1, y: 1 }] });
  });
  it("property: reversing twice gives the original definition", async () => {
    const { reverseEdgeDef } = await import("./patch.js");
    const side = fc.option(fc.constantFrom("auto", "top", "right", "bottom", "left" as const), { nil: undefined });
    fc.assert(
      fc.property(side, side, fc.option(fc.array(fc.record({ x: fc.integer(), y: fc.integer() })), { nil: undefined }), (fs, ts, wp) => {
        const e: Record<string, unknown> = { from: "a", to: "b" };
        if (fs !== undefined) e.fromSide = fs;
        if (ts !== undefined) e.toSide = ts;
        if (wp !== undefined) e.waypoints = wp;
        const orig = structuredClone(e);
        reverseEdgeDef(e as never);
        reverseEdgeDef(e as never);
        expect(e).toEqual(orig);
      }),
    );
  });
});

describe("node.wrap: the inverse for non-contiguous siblings and ids order (#68)", () => {
  const flat = (ids: string[]): ArchDoc => ({ version: 1, nodes: ids.map((id) => ({ id })) });
  const order = (d: ArchDoc) => d.nodes.map((n) => n.id);

  it("wrapping p and r in [p,q,r,s] and undoing gives [p,q,r,s] (it used to give [p,r,q,s])", () => {
    const doc = flat(["p", "q", "r", "s"]);
    const out = applyOps(doc, [{ op: "node.wrap", ids: ["p", "r"], container: { id: "g" } }]);
    expect(order(out.doc)).toEqual(["g", "q", "s"]);
    expect(out.doc.nodes[0]!.children!.map((c) => c.id)).toEqual(["p", "r"]);
    expect(applyOps(out.doc, out.inverse).doc).toEqual(doc);
  });

  it("with ids in reverse document order the container follows ids order, and undo restores document order", () => {
    const doc = flat(["a", "b", "c"]);
    const out = applyOps(doc, [{ op: "node.wrap", ids: ["c", "a"], container: { id: "g" } }]);
    expect(out.doc.nodes[0]!.children!.map((c) => c.id)).toEqual(["c", "a"]);
    expect(applyOps(out.doc, out.inverse).doc).toEqual(doc);
  });

  it("when contiguous and in document order, the inverse is just one unwrap", () => {
    const out = applyOps(flat(["a", "b", "c"]), [{ op: "node.wrap", ids: ["b", "c"], container: { id: "g" } }]);
    expect(out.inverse).toEqual([{ op: "node.unwrap", id: "g" }]);
  });

  it("rejects duplicate ids: the same node would be copied twice", () => {
    expect(() => applyOps(flat(["a", "b"]), [{ op: "node.wrap", ids: ["a", "a"], container: { id: "g" } }])).toThrow(
      /duplicates/,
    );
  });

  it("the same holds for nested siblings: the order under the parent comes back", () => {
    const doc: ArchDoc = { version: 1, nodes: [{ id: "x" }, { id: "P", children: flat(["p", "q", "r", "s"]).nodes }] };
    const out = applyOps(doc, [{ op: "node.wrap", ids: ["s", "q"], container: { id: "g" } }]);
    expect(applyOps(out.doc, out.inverse).doc).toEqual(doc);
  });

  it("property: wrapping any subset of siblings in any order and undoing gives the original (≥1000 runs)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9 }).chain((n) =>
          fc.tuple(
            fc.constant(n),
            fc.shuffledSubarray(
              Array.from({ length: n }, (_, i) => `n${i}`),
              { minLength: 1 },
            ),
          ),
        ),
        ([n, ids]) => {
          const doc = flat(Array.from({ length: n }, (_, i) => `n${i}`));
          const out = applyOps(doc, [{ op: "node.wrap", ids, container: { id: "g" } }]);
          expect(out.doc.nodes.find((x) => x.id === "g")!.children!.map((c) => c.id)).toEqual(ids);
          expect(applyOps(out.doc, out.inverse).doc).toEqual(doc);
          // The number of moves is at most the number of wrapped nodes.
          expect(out.inverse.length - 1).toBeLessThanOrEqual(ids.length);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
