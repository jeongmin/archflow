import { describe, it, expect } from "vitest";
import { validate } from "./validate.js";
import { resolve } from "./resolve.js";
import type { ArchDoc } from "./types.js";
import { AUTO_WIDTH_MAX } from "./text.js";

function build(input: unknown): ArchDoc {
  const { doc, diagnostics } = validate(input);
  const errs = diagnostics.filter((d) => d.severity === "error");
  if (errs.length) throw new Error("validate errors: " + JSON.stringify(errs));
  return doc!;
}

describe("resolve", () => {
  it("tree indexing: parentId/depth/orderIndex/isContainer", () => {
    const m = resolve(build({
      version: 1,
      nodes: [{ id: "p", children: [{ id: "c1" }, { id: "c2" }] }, { id: "q" }],
    }));
    expect(m.rootIds).toEqual(["p", "q"]);
    expect(m.nodes.get("p")!.isContainer).toBe(true);
    expect(m.nodes.get("p")!.childIds).toEqual(["c1", "c2"]);
    expect(m.nodes.get("c2")!.parentId).toBe("p");
    expect(m.nodes.get("c2")!.depth).toBe(1);
    expect(m.nodes.get("c2")!.orderIndex).toBe(1);
    expect(m.nodes.get("q")!.isContainer).toBe(false);
  });

  it("EdgeId derivation (R26): the same pair gets ~0 ~1", () => {
    const m = resolve(build({
      version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: ["a -> b", "a -> b"],
    }));
    expect(m.edges.map((e) => e.id)).toEqual(["a->b~0", "a->b~1"]);
  });

  it("kinds: merges the builtin default with document kinds", () => {
    const m = resolve(build({
      version: 1, kinds: { http: { color: "#2563eb" } },
      nodes: [{ id: "a" }, { id: "b" }], edges: ["a -> b : http"],
    }));
    expect(m.kinds.get("default")!.arrowEnd).toBe("arrow");
    expect(m.kinds.get("http")!.color).toBe("#2563eb");
    expect(m.edges[0]!.style.color).toBe("#2563eb");
  });

  it("effectiveStyle: external variant → strokeDash dashed", () => {
    const m = resolve(build({ version: 1, nodes: [{ id: "u", variant: "external" }] }));
    expect(m.nodes.get("u")!.effectiveStyle.strokeDash).toBe("dashed");
  });

  it("a decision is a diamond of its own size, widened only when its label does not fit on two lines", () => {
    const width = (node: object): number =>
      resolve(build({ version: 1, icons: { autoById: false }, nodes: [{ id: "q", variant: "decision", ...node }] }))
        .nodes.get("q")!.effectiveStyle.defaultSize.w;
    expect(width({ label: "Paid?" })).toBe(196);
    expect(width({ label: "Did the item arrive damaged?" })).toBe(196);
    const long = "Did the customer open it before sending it?";
    expect(width({ label: long })).toBeGreaterThan(196);
    expect(width({ label: long })).toBeLessThan(320);
    expect(width({ label: long.repeat(3) })).toBe(320);
    // Like any other box, one that a person placed keeps its size.
    expect(width({ label: long, position: { x: 0, y: 0 } })).toBe(196);
  });

  it("shape: rect by default, and the storage variant makes a cylinder that `extends` inherits", () => {
    const m = resolve(build({
      version: 1,
      variants: { db: { extends: "storage", stroke: "#336791" }, flat: { extends: "storage", shape: "rect" } },
      nodes: [
        { id: "plain" }, { id: "pg", variant: "storage" }, { id: "main", variant: "db" },
        { id: "box", variant: "flat" }, { id: "inline", style: { shape: "cylinder" } },
      ],
    }));
    const shape = (id: string) => m.nodes.get(id)!.effectiveStyle.shape;
    expect(["plain", "pg", "main", "box", "inline"].map(shape)).toEqual(["rect", "cylinder", "cylinder", "rect", "cylinder"]);
    expect(m.nodes.get("main")!.effectiveStyle.stroke).toBe("#336791");
  });

  it("shape does not change the automatic size", () => {
    const label = "A label that widens the box";
    const m = resolve(build({ version: 1, nodes: [{ id: "a", label }, { id: "b", label, variant: "storage" }] }));
    expect(m.nodes.get("b")!.effectiveStyle.defaultSize).toEqual(m.nodes.get("a")!.effectiveStyle.defaultSize);
  });

  it("merges variant extends (a document variant extends a builtin)", () => {
    const m = resolve(build({
      version: 1,
      variants: { ec2: { extends: "container", stroke: "#f59e0b" } },
      nodes: [{ id: "box", variant: "ec2", children: [{ id: "x" }] }],
    }));
    const s = m.nodes.get("box")!.effectiveStyle;
    expect(s.stroke).toBe("#f59e0b"); // own override
    expect(s.fill).toBe("rgba(255,255,255,0.66)"); // container inheritance
  });

  describe("default look", () => {
    const styles = (input: object) => {
      const m = resolve(build({ version: 1, ...input }));
      return (id: string) => m.nodes.get(id)!.effectiveStyle;
    };

    it("leaves are figures, containers are ground", () => {
      const s = styles({
        nodes: [
          { id: "leaf" },
          { id: "group", variant: "container", children: [{ id: "x" }] },
          { id: "plain", children: [{ id: "y" }] },
        ],
      });
      expect(s("leaf")).toMatchObject({ stroke: "#7a8699", strokeWidth: 1.25, radius: 9, textColor: "#0f172a", shadow: "resting" });
      expect(s("group")).toMatchObject({
        stroke: "#cfd7e3", strokeWidth: 1, radius: 10, textColor: "#27344a", headerFill: "transparent", shadow: false,
      });
      expect(s("plain")).toMatchObject({ fill: "#ffffff", stroke: "#94a3b8", strokeWidth: 1.5, textColor: "#27344a", shadow: false });
    });

    it("an outline color of the document is 1.5 wide, unless the document sets the width", () => {
      const s = styles({
        variants: {
          aws: { stroke: "#ff9900" },
          ec2: { extends: "container", stroke: "#f59e0b", headerFill: "#fef3c7" },
          thick: { extends: "container", strokeWidth: 3 },
          "thick-red": { extends: "thick", stroke: "red" },
        },
        nodes: [
          { id: "a", variant: "aws" }, { id: "t", variant: "thick" }, { id: "r", variant: "thick-red" },
          { id: "e", variant: "ec2", children: [{ id: "x" }] }, { id: "i", style: { stroke: "#123456" } },
        ],
      });
      expect(["a", "e", "i", "t", "r"].map((id) => s(id).strokeWidth)).toEqual([1.5, 1.5, 1.5, 3, 3]);
      expect(s("e").headerFill).toBe("#fef3c7");
    });

    it("an external system takes the canvas color, also the one the document sets", () => {
      const nodes = [{ id: "u", variant: "external" }, { id: "v", variant: "partner" }];
      const variants = { partner: { extends: "external" } };
      expect(styles({ nodes, variants })("u")).toMatchObject({ fill: "#f7f8fa", shadow: false });
      const themed = styles({ nodes, variants, theme: { background: "#fff8e7" } });
      expect([themed("u").fill, themed("v").fill]).toEqual(["#fff8e7", "#fff8e7"]);
    });

    it("a band is a tint at full opacity with no outline", () => {
      const s = styles({ nodes: [{ id: "b", variant: "band", children: [{ id: "x" }] }] });
      expect(s("b")).toMatchObject({ fill: "rgba(226,232,244,0.42)", stroke: "transparent", opacity: 1, textColor: "#55617a" });
    });

    it("shadow: resting when left open, otherwise what the document says", () => {
      const s = styles({
        nodes: [{ id: "a" }, { id: "b", style: { shadow: true } }, { id: "c", style: { shadow: false } }, { id: "d", variant: "storage" }],
      });
      expect(["a", "b", "c", "d"].map((id) => s(id).shadow)).toEqual(["resting", true, false, "resting"]);
    });
  });

  it("docHash is stable: same input → same hash", () => {
    const doc = build({ version: 1, nodes: [{ id: "a" }] });
    expect(resolve(doc).docHash).toBe(resolve(structuredClone(doc)).docHash);
  });
});

/**
 * `ResolvedEdge.routing`: carries the override **as written in the document** (backlog #15).
 *
 * `style.routing` is the **effective value**, the kind default overlaid with that override, so it is
 * always filled in. From it alone you cannot tell whether the document wrote the field, so the
 * inspector could not offer a `Default` option (= delete the field). Telling the two values apart is
 * why this field exists.
 */
describe("ResolvedEdge.routing: document value vs. effective value (#15)", () => {
  const edgeOf = (doc: unknown) => resolve(validate(doc).doc!).edges[0]!;

  it("a value written in the document comes through, and the effective value matches it", () => {
    const e = edgeOf({
      version: 1,
      kinds: { k: { routing: "orthogonal" } },
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ from: "a", to: "b", kind: "k", routing: "bezier" }],
    });
    expect(e.routing).toBe("bezier");
    expect(e.style.routing).toBe("bezier");
  });

  it("`undefined` when the document omits it, and the effective value is filled from the kind", () => {
    const e = edgeOf({
      version: 1,
      kinds: { k: { routing: "straight" } },
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ from: "a", to: "b", kind: "k" }],
    });
    expect(e.routing).toBeUndefined();
    expect(e.style.routing).toBe("straight"); // From this alone it is indistinguishable from "the document wrote straight"
  });

  it("if the kind omits it too, the global default is effective and the document value stays absent", () => {
    const e = edgeOf({ version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: ["a -> b"] });
    expect(e.routing).toBeUndefined();
    expect(e.style.routing).toBe("orthogonal");
  });
});

describe("resolve: automatic label width", () => {
  const widthOf = (doc: unknown, id: string) => resolve(build(doc)).nodes.get(id)!.effectiveStyle.defaultSize;

  it("S1: a short label keeps the default width 160", () => {
    expect(widthOf({ version: 1, nodes: [{ id: "a", label: "API" }] }, "a").w).toBe(160);
  });

  it("S2: a long label widens to a multiple of 8 above 160, height unchanged", () => {
    const s = widthOf({ version: 1, nodes: [{ id: "b", label: "Amazon Bedrock Runtime" }] }, "b");
    expect(s.w).toBeGreaterThan(160);
    expect(s.w % 8).toBe(0);
    expect(s.w).toBeLessThanOrEqual(AUTO_WIDTH_MAX);
    expect(s.h).toBe(84);
  });

  it("S3: a very long label stops at the cap of 320", () => {
    expect(widthOf({ version: 1, nodes: [{ id: "c", label: "x".repeat(80) }] }, "c").w).toBe(320);
  });

  it("S4: an explicit size is left alone", () => {
    const m = resolve(build({
      version: 1,
      nodes: [{ id: "d", label: "a very very very very long label it really is", size: { w: 120, h: 60 } }],
    }));
    expect(m.nodes.get("d")!.def.size).toEqual({ w: 120, h: 60 });
    expect(m.nodes.get("d")!.effectiveStyle.defaultSize.w).toBe(160);
  });

  it("a manually placed node (with position) is not widened, so it does not cover pinned neighbors", () => {
    const doc = {
      version: 1,
      nodes: [
        { id: "a", label: "Payment Authorization Service", position: { x: 0, y: 0 } },
        { id: "b", label: "Payment Authorization Service" },
      ],
    };
    expect(widthOf(doc, "a").w).toBe(160);
    expect(widthOf(doc, "b").w).toBeGreaterThan(160);
  });

  it("autoSize reports the widened size even when position or size switches the widening off", () => {
    const label = "Payment Authorization Service";
    const m = resolve(build({
      version: 1,
      nodes: [
        { id: "auto", label },
        { id: "placed", label, position: { x: 0, y: 0 } },
        { id: "sized", label, size: { w: 120, h: 60 } },
        { id: "short", label: "S" },
        { id: "card", label, collapsed: true, children: [{ id: "k" }] },
      ],
    }));
    const auto = m.nodes.get("auto")!;
    expect(auto.autoSize).toEqual(auto.effectiveStyle.defaultSize);
    expect(m.nodes.get("placed")!.autoSize).toEqual(auto.autoSize);
    expect(m.nodes.get("sized")!.autoSize).toEqual(auto.autoSize);
    expect(m.nodes.get("short")!.autoSize).toBeUndefined();
    expect(m.nodes.get("card")!.autoSize).toBeUndefined(); // `size` would be the expanded size
  });

  it("S5: a larger variant default width is not narrowed", () => {
    const s = widthOf({
      version: 1,
      variants: { wide: { defaultSize: { w: 240, h: 84 } } },
      nodes: [{ id: "e", label: "short", variant: "wide" }],
    }, "e");
    expect(s.w).toBe(240);
  });

  it("a variant default width above the cap becomes the cap", () => {
    const s = widthOf({
      version: 1,
      variants: { huge: { defaultSize: { w: 400, h: 84 } } },
      nodes: [{ id: "f", label: "x".repeat(80), variant: "huge" }],
    }, "f");
    expect(s.w).toBe(400);
  });

  it("a longer sublabel drives the widening", () => {
    const s = widthOf({ version: 1, nodes: [{ id: "g", label: "A", sublabel: "y".repeat(40) }] }, "g");
    expect(s.w).toBeGreaterThan(160);
  });

  it("one node's width does not leak into other nodes of the same variant", () => {
    const m = resolve(build({
      version: 1,
      nodes: [{ id: "long", label: "x".repeat(80) }, { id: "short", label: "S" }],
    }));
    expect(m.nodes.get("long")!.effectiveStyle.defaultSize.w).toBe(320);
    expect(m.nodes.get("short")!.effectiveStyle.defaultSize.w).toBe(160);
  });

  it("collapsed container cards follow the same rule, expanded containers are left alone", () => {
    const m = resolve(build({
      version: 1,
      nodes: [
        { id: "c1", label: "x".repeat(80), collapsed: true, children: [{ id: "k" }] },
        { id: "c2", label: "x".repeat(80), children: [{ id: "k2" }] },
      ],
    }));
    expect(m.nodes.get("c1")!.effectiveStyle.defaultSize.w).toBe(320);
    expect(m.nodes.get("c2")!.effectiveStyle.defaultSize.w).toBe(160);
  });
});

describe("edge `animated`: edge override, then kind, then false", () => {
  const animatedOf = (kindAnimated: boolean | undefined, edgeAnimated?: boolean) =>
    resolve(build({
      version: 1,
      kinds: { k: kindAnimated === undefined ? {} : { animated: kindAnimated } },
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [
        edgeAnimated === undefined
          ? "a -> b : k"
          : { from: "a", to: "b", kind: "k", style: { animated: edgeAnimated } },
      ],
    })).edges[0]!.style.animated;

  it("is false when neither says anything", () => {
    expect(animatedOf(undefined)).toBe(false);
  });

  it("follows the kind without an override", () => {
    expect(animatedOf(true)).toBe(true);
    expect(animatedOf(false)).toBe(false);
  });

  it("an explicit false on the edge switches an animated kind off", () => {
    expect(animatedOf(true, false)).toBe(false);
  });

  it("an explicit true on the edge switches a non-animated kind on", () => {
    expect(animatedOf(undefined, true)).toBe(true);
    expect(animatedOf(false, true)).toBe(true);
  });

  it("an override on one edge leaves the other edges of the kind alone", () => {
    const m = resolve(build({
      version: 1,
      kinds: { k: { animated: true } },
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ from: "a", to: "b", kind: "k", style: { animated: false } }, "a -> b : k"],
    }));
    expect(m.edges.map((e) => e.style.animated)).toEqual([false, true]);
  });
});

describe("resolve: line and sublabel colors", () => {
  const doc = (extra: Record<string, unknown>) =>
    resolve(build({
      version: 1, kinds: { plain: {}, red: { color: "#ff0000", width: 3 } },
      nodes: [{ id: "a" }, { id: "b" }], edges: ["a -> b", "a -> b : plain", "a -> b : red"], ...extra,
    }));

  it("lines without a color or width of their own take the defaults", () => {
    const styles = doc({}).edges.map((e) => [e.style.color, e.style.width]);
    expect(styles).toEqual([["#566275", 1.75], ["#566275", 1.75], ["#ff0000", 3]]);
  });

  it("theme.edgeColor colors the lines and leaves node text alone", () => {
    const m = doc({ theme: { edgeColor: "#00aa00" } });
    expect(m.edges.map((e) => e.style.color)).toEqual(["#00aa00", "#00aa00", "#ff0000"]);
    expect(m.nodes.get("a")!.effectiveStyle.subColor).toBe("#5b6577");
  });
});
