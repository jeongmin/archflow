import { describe, it, expect } from "vitest";
import { resolve } from "@archflow/core";
import type {
  ArchDoc,
  Diagnostic,
  HeaderDef,
  KindDef,
  LayoutResult,
  NodeId,
  Rect,
  Scene,
  SceneEdge,
  SceneNode,
  StyleOverride,
  Vec2,
} from "@archflow/core";
import { DEFAULT_THEME, EDGE_LABEL_PAD_X, EDGE_LABEL_PAD_Y, edgeLabelRect, estimateTextWidth } from "@archflow/core";
import {
  lintScene,
  comparePaths,
  LINT_FIXED_ORDER_MIN_CROSSINGS,
  LINT_MAX_LEAVES,
  LINT_MAX_LIST,
  LINT_MIN_OVERLAP,
  type LintContext,
} from "./lint.js";
import { compile } from "./compile.js";
import { straightRouter } from "./router.js";

// ── Manual Scene builder ───────────────────────────────────────────────
// Leaf widths can change with resolve's auto-width rule, so build by hand instead of the pipeline.

const FS = 13;

const mkStyle = (): Required<StyleOverride> => ({
  shape: "rect",
  fill: "#ffffff",
  stroke: "#b9c6da",
  strokeWidth: 1.5,
  strokeDash: "solid",
  radius: 8,
  textColor: "#1e293b",
  subColor: "#64748b",
  headerFill: "#eef2ff",
  opacity: 1,
  shadow: false,
  icon: "",
  defaultSize: { w: 160, h: 84 },
});

const edgeStyle = (): Required<KindDef> => ({
  label: "",
  color: "#64748b",
  dash: "",
  width: 1.5,
  arrowStart: "none",
  arrowEnd: "arrow",
  routing: "orthogonal",
  animated: false,
});

const R = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const P = (x: number, y: number): Vec2 => ({ x, y });

function node(id: NodeId, rect: Rect, over: Partial<SceneNode> = {}): SceneNode {
  return {
    id,
    parentId: null,
    rect,
    isContainer: false,
    collapsed: false,
    style: mkStyle(),
    label: id,
    dimmed: false,
    hidden: false,
    highlighted: false,
    ...over,
  };
}

function edge(from: NodeId, to: NodeId, points: Vec2[], over: Partial<SceneEdge> = {}): SceneEdge {
  const id = over.id ?? `${from}->${to}~0`;
  return {
    id,
    from,
    to,
    kind: "default",
    style: edgeStyle(),
    points,
    svgPath: "",
    sourceSide: "right",
    targetSide: "left",
    label: "flow",
    mergedCount: 1,
    sources: [id],
    waypoints: [],
    flows: false,
    dimmed: false,
    hidden: false,
    highlighted: false,
    // Label anchors default to outside the picture so tests unrelated to W404 do not trip over overlaps.
    labelAnchor: P(-1000, -1000),
    ...over,
  };
}

const scene = (nodes: SceneNode[], edges: SceneEdge[] = []): Scene => ({
  nodes,
  edges,
  bounds: R(0, 0, 1000, 1000),
  revision: 1,
  theme: DEFAULT_THEME,
});

const ctx: LintContext = {
  nodePath: (id) => ["nodes", id],
  edgePath: (id) => ["edges", id],
  fontSize: FS,
};

const lint = (s: Scene) => lintScene(s, ctx);
const only = (ds: Diagnostic[], code: string) => ds.filter((d) => d.code === code);

const header = (): Required<HeaderDef> => ({ show: true, place: "inside", align: "start" });

// ── W401 ─────────────────────────────────────────────────────────

describe("W401: leaf label compression", () => {
  it("measures the text of a diamond against the room between its sides", () => {
    const diamond = (label: string, over: Partial<SceneNode> = {}) =>
      only(lint(scene([node("q", R(0, 0, 196, 112), { label, style: { ...mkStyle(), shape: "diamond" }, ...over })])), "W401");
    // Two lines are as good as one.
    expect(diamond("Did the item arrive damaged?")).toEqual([]);
    // Fits in a rectangle of this width.
    const wide = "Arrived-damaged-or-not?";
    expect(only(lint(scene([node("a", R(0, 0, 196, 112), { label: wide })])), "W401")).toEqual([]);
    expect(diamond(wide)).toHaveLength(1);
    expect(diamond("Paid?", { endpoint: "GET /v2/payments/{id}/status" })[0]!.message).toContain("Endpoint");
  });

  it("reports a label wider than its box, with the ratio", () => {
    const ds = only(lint(scene([node("a", R(0, 0, 160, 84), { label: "a".repeat(80) })])), "W401");
    expect(ds).toHaveLength(1);
    // 80 × 0.55 × 13 = 572, available width 140 → 309% wider
    expect(ds[0]!.message).toBe(`Label "${"a".repeat(80)}" is 309% wider than its box, so the text is squeezed`);
    expect(ds[0]!.path).toEqual(["nodes", "a"]);
    expect(ds[0]!.severity).toBe("warning");
  });

  it("judges the sublabel with a font one step smaller", () => {
    const ds = only(lint(scene([node("a", R(0, 0, 160, 84), { label: "API", sublabel: "가".repeat(12) })])), "W401");
    // 12 × 11 = 132 ≤ 140: the same characters measured at fontSize 13 (156) would have overflowed
    expect(ds).toEqual([]);
    const over = only(lint(scene([node("a", R(0, 0, 160, 84), { sublabel: "가".repeat(13) })])), "W401");
    expect(over).toHaveLength(1);
    expect(over[0]!.message).toContain("Sublabel");
  });

  it("does not report short labels or containers with headers", () => {
    const long = "a".repeat(80);
    const ds = lint(
      scene([
        node("a", R(0, 0, 160, 84), { label: "API" }),
        node("g", R(200, 0, 160, 200), { isContainer: true, header: header(), label: long }),
      ]),
    );
    expect(only(ds, "W401")).toEqual([]);
  });

  it("judges a collapsed container, since it is a leaf card", () => {
    const ds = lint(scene([node("g", R(0, 0, 160, 84), { isContainer: true, collapsed: true, label: "a".repeat(80) })]));
    expect(only(ds, "W401")).toHaveLength(1);
  });
});

// ── W402 ─────────────────────────────────────────────────────────

describe("W402: an edge runs through a node", () => {
  const a = node("a", R(0, 0, 100, 60));
  const c = node("c", R(200, 0, 100, 60));
  const b = node("b", R(400, 0, 100, 60));

  it("reports an edge passing through the middle box, excluding its endpoint nodes", () => {
    // Center to center: it passes inside a and b, but they are endpoint nodes and are not counted.
    const ds = only(lint(scene([a, c, b], [edge("a", "b", [P(50, 30), P(450, 30)])])), "W402");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.message).toBe("Edge a -> b runs through node c");
    expect(ds[0]!.path).toEqual(["edges", "a->b~0"]);
  });

  it("a line grazing the border (within INSET) is not a run-through", () => {
    const ds = lint(scene([a, c, b], [edge("a", "b", [P(100, 1), P(400, 1)])]));
    expect(only(ds, "W402")).toEqual([]);
  });

  it("does not report an orthogonal path that goes around a box", () => {
    const pts = [P(100, 30), P(150, 30), P(150, 100), P(350, 100), P(350, 30), P(400, 30)];
    expect(only(lint(scene([a, c, b], [edge("a", "b", pts)])), "W402")).toEqual([]);
  });

  it("excludes ancestors of the endpoint nodes", () => {
    // Unusual (an ancestor is normally a container), but this isolates the ancestor chain exclusion rule
    // alone: p is kept like a leaf.
    const p = node("p", R(0, 0, 300, 100));
    const kid = node("kid", R(10, 20, 50, 40), { parentId: "p" });
    const far = node("far", R(400, 20, 50, 40));
    const ds = lint(scene([p, kid, far], [edge("kid", "far", [P(35, 40), P(425, 40)])]));
    expect(only(ds, "W402")).toEqual([]);
  });

  it("judges diagonal segments with the general formula too", () => {
    const ds = only(lint(scene([a, c, b], [edge("a", "b", [P(50, -100), P(450, 160)])])), "W402");
    // y = -100 + 0.65(x-50): for x∈[200,300], y∈[-2.5, 62.5] → passes inside c
    expect(ds).toHaveLength(1);
  });
});

// ── W403 ─────────────────────────────────────────────────────────

describe("W403: edge crossings", () => {
  it("counts orthogonal crossings as one diagnostic for the whole document", () => {
    const ds = only(
      lint(
        scene(
          [],
          [
            edge("a", "b", [P(0, 50), P(100, 50)]),
            edge("c", "d", [P(50, 0), P(50, 100)]),
            edge("e", "f", [P(70, 0), P(70, 100)]),
          ],
        ),
      ),
      "W403",
    );
    expect(ds).toHaveLength(1);
    expect(ds[0]!.path).toEqual(["edges"]);
    expect(ds[0]!.message).toBe("2 edge crossings: a -> b × c -> d, a -> b × e -> f");
  });

  it("diagonal segment crossing", () => {
    const ds = lint(scene([], [edge("a", "b", [P(0, 0), P(100, 100)]), edge("c", "d", [P(0, 100), P(100, 0)])]));
    expect(only(ds, "W403")).toHaveLength(1);
  });

  it("also counts crossing over where a bend point lands on the other line", () => {
    const ds = lint(
      scene([], [edge("a", "b", [P(0, 50), P(100, 50)]), edge("c", "d", [P(20, 0), P(50, 50), P(80, 100)])]),
    );
    expect(only(ds, "W403")[0]?.message).toBe("1 edge crossing: a -> b × c -> d");
  });

  it("shared endpoints, collinear overlap, T contact and turning back are not crossings", () => {
    const ds = lint(
      scene(
        [],
        [
          // Two edges leaving the same point of the same node
          edge("n", "x", [P(0, 0), P(100, 0)]),
          edge("n", "y", [P(0, 0), P(0, 100)]),
          // Collinear overlap: sharing the same channel
          edge("n", "z", [P(50, 0), P(150, 0)]),
          // T contact with an endpoint touching another line
          edge("w", "v", [P(80, 0), P(80, -50)]),
          // A bend point touches a line and goes back to the same side
          edge("p", "q", [P(110, -40), P(120, 0), P(130, -40)]),
        ],
      ),
    );
    expect(only(ds, "W403")).toEqual([]);
  });
});

// ── W404 ─────────────────────────────────────────────────────────

describe("W404: edge label overlap", () => {
  const a = node("a", R(0, 0, 100, 60));
  const db = node("db", R(300, 0, 100, 60));

  it("the label box follows the same formula as the background rect in svg.ts", () => {
    const e = edge("a", "db", [P(100, 30), P(300, 30)], { label: "SQL", labelAnchor: P(200, 30) });
    const w = estimateTextWidth("SQL", FS) + EDGE_LABEL_PAD_X * 2;
    const h = FS + EDGE_LABEL_PAD_Y * 2;
    expect(edgeLabelRect(e, FS)).toEqual({ x: 200 - w / 2, y: 30 - h / 2, w, h });
    // Without an anchor, the middle point of the polyline (floor(n/2))
    const e2 = edge("a", "db", [P(0, 0), P(10, 0), P(20, 0)], { labelAnchor: undefined });
    const w2 = estimateTextWidth(e2.label!, FS) + EDGE_LABEL_PAD_X * 2;
    expect(edgeLabelRect(e2, FS)?.x).toBeCloseTo(10 - w2 / 2, 9);
  });

  it("a Hangul label box covers the glyph width (full-width) and has side padding", () => {
    const e = edge("a", "db", [P(100, 30), P(300, 30)], { label: "approve payment", labelAnchor: P(200, 30) });
    const r = edgeLabelRect(e, FS)!;
    expect(r.w).toBeGreaterThanOrEqual(4 * FS + EDGE_LABEL_PAD_X * 2); // 4 Hangul characters = 4em or more
  });

  it("reports a label overlapping a node box, its own endpoint boxes included", () => {
    const e = edge("a", "db", [P(100, 30), P(300, 30)], { label: "SQL query", labelAnchor: P(300, 30) });
    const ds = only(lint(scene([a, db], [e])), "W404");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.message).toBe('Edge label "SQL query" overlaps node db');
  });

  it("overlapping labels are reported once, on the later edge", () => {
    const e1 = edge("a", "db", [P(100, 30), P(300, 30)], { label: "x", labelAnchor: P(200, 200) });
    const e2 = edge("db", "a", [P(300, 40), P(100, 40)], { label: "y", labelAnchor: P(204, 202) });
    const ds = only(lint(scene([a, db], [e1, e2])), "W404");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.path).toEqual(["edges", "db->a~0"]);
    expect(ds[0]!.message).toBe('Edge label "y" overlaps edge label "x"(a -> db)');
  });

  it("does not report a label in empty space", () => {
    const e = edge("a", "db", [P(100, 30), P(300, 30)], { label: "SQL", labelAnchor: P(200, 30) });
    expect(only(lint(scene([a, db], [e])), "W404")).toEqual([]);
  });
});

// ── W409 ─────────────────────────────────────────────────────────

describe("W409: a line through another edge's label", () => {
  const own = edge("a", "b", [P(0, 100), P(400, 100)], { label: "Fill event", labelAnchor: P(200, 100) });
  const across = (x: number, over: Partial<SceneEdge> = {}) => edge("c", "d", [P(x, 0), P(x, 200)], over);

  it("reports the label together with the line that crosses it", () => {
    const ds = only(lint(scene([], [own, across(200)])), "W409");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.path).toEqual(["edges", "a->b~0"]);
    expect(ds[0]!.message).toBe('Edge label "Fill event"(a -> b) is struck through by edge c -> d');
    expect(ds[0]!.hint).toContain("fromSide");
  });

  it("does not report the edge's own line, or a line that only grazes the box", () => {
    expect(only(lint(scene([], [own])), "W409")).toEqual([]);
    const r = edgeLabelRect(own, FS)!;
    expect(only(lint(scene([], [own, across(r.x + 1)])), "W409")).toEqual([]);
    expect(only(lint(scene([], [own, across(r.x + 3)])), "W409")).toHaveLength(1);
  });

  it("does not count the trunk a bundled line shares with the labelled one", () => {
    const first = edge("a", "t", [P(0, 100), P(300, 100), P(300, 200)], { labelAnchor: P(300, 150) });
    const second = edge("b", "t", [P(600, 100), P(300, 100), P(300, 200)]);
    expect(only(lint(scene([], [first, second])), "W409")).toEqual([]);
  });
});

// ── W404, W409 on titles ──────────────────────────────────────────

describe("W404, W409: container titles", () => {
  const box = (over: Partial<SceneNode> = {}) =>
    node("box", R(0, 0, 400, 300), { label: "Order area", isContainer: true, header: header(), ...over });
  const at = (x: number, y: number) => edge("a", "b", [P(600, 0), P(600, 300)], { label: "reads", labelAnchor: P(x, y) });
  const down = (x: number) => edge("a", "b", [P(x, -50), P(x, 100)]);

  it("reports a label on a title, and names the container", () => {
    const [d, ...more] = only(lint(scene([box()], [at(40, 14)])), "W404");
    expect(more).toEqual([]);
    expect(d!.message).toBe('Edge label "reads"(a -> b) covers the title of container box');
    expect(d!.path).toEqual(["edges", "a->b~0"]);
    expect(d!.hint).toContain("header: {align: end}");
  });

  it("reports a line through a title", () => {
    const [d, ...more] = only(lint(scene([box()], [down(40)])), "W409");
    expect(more).toEqual([]);
    expect(d!.message).toBe("Edge a -> b runs through the title of container box");
    expect(d!.hint).toContain("header: {align: end}");
  });

  it("does not report the empty part of a header, a hidden header or a collapsed container", () => {
    const codes = (n: SceneNode, e: SceneEdge) => lint(scene([n], [e])).map((d) => d.code).filter((c) => c === "W404" || c === "W409");
    expect(codes(box(), at(300, 14))).toEqual([]);
    expect(codes(box(), down(300))).toEqual([]);
    expect(codes(box({ header: { ...header(), show: false } }), down(40))).toEqual([]);
    expect(codes(box({ header: undefined, collapsed: true }), down(40))).toEqual([]);
  });

  it("follows the alignment of the title", () => {
    const end = box({ header: { ...header(), align: "end" } });
    expect(only(lint(scene([end], [down(40)])), "W409")).toEqual([]);
    expect(only(lint(scene([end], [down(370)])), "W409")).toHaveLength(1);
  });

  it("allows for narrow letters: a line right behind a short title does not run through it", () => {
    const narrow = box({ label: "Billing" });
    expect(estimateTextWidth("Billing", FS)).toBeGreaterThan(48);
    expect(only(lint(scene([narrow], [down(10 + 45)])), "W409")).toEqual([]);
    expect(only(lint(scene([narrow], [down(10 + 20)])), "W409")).toHaveLength(1);
  });
});

// ── W412 ─────────────────────────────────────────────────────────

describe("W412: a label that can be read as another edge's", () => {
  const H = (FS + EDGE_LABEL_PAD_Y * 2) / 2;
  const own = (over: Partial<SceneEdge> = {}) =>
    edge("a", "b", [P(0, 100), P(400, 100)], { label: "reads", labelAnchor: P(200, 100), ...over });
  const across = (y: number, over: Partial<SceneEdge> = {}) => edge("c", "d", [P(0, y), P(400, y)], { label: undefined, ...over });
  const messages = (...edges: SceneEdge[]) => only(lint(scene([], edges)), "W412").map((d) => d.message);
  const start = 'Edge label "reads"(a -> b) can be read as the label of another edge: ';

  it("reports a line that touches it", () => {
    expect(messages(own(), across(100 + H))).toEqual([`${start}it touches edge c -> d`]);
    expect(messages(own(), across(100 + H + 4))).toEqual([]);
  });

  it("reports a label off its line that is as near to another one", () => {
    const off = own({ labelAnchor: P(200, 100 - H - 6) });
    expect(messages(off, across(100 - H * 2 - 12))).toEqual([`${start}it is as near to edge c -> d as to its own line`]);
    expect(messages(off, across(100 - H * 2 - 20))).toEqual([]);
  });

  it("reports labels on top of each other once, on the later edge, unless they say the same", () => {
    const gap = (label: string) => across(100 + H * 2 + 2, { label, labelAnchor: P(200, 100 + H * 2 + 2) });
    expect(messages(own(), gap("writes"))).toEqual([
      'Edge label "writes"(c -> d) can be read as the label of another edge: it touches edge label "reads"(a -> b)',
    ]);
    expect(messages(own(), gap("reads"))).toEqual([]);
  });

  it("reports a label on a trunk that is shared with an edge that says something else, or nothing", () => {
    const into = (from: string, x: number, label: string | undefined, at: Vec2) =>
      edge(from, "t", [P(x, 0), P(x, 100), P(300, 100), P(300, 300)], { label, labelAnchor: at });
    const trunk = P(300, 200);
    for (const label of ["writes", undefined]) {
      expect(messages(into("a", 0, "reads", trunk), into("b", 600, label, P(600, 50)))).toEqual([
        'Edge label "reads"(a -> t) can be read as the label of another edge: it lies on the trunk shared with edge b -> t',
      ]);
    }
    expect(messages(into("a", 0, "reads", trunk), into("b", 600, "reads", P(600, 50)))).toEqual([]);
    expect(messages(into("a", 0, "reads", P(150, 100)), into("b", 600, "writes", P(450, 100)))).toEqual([]);
  });

  it("does not repeat what W404 and W409 say about the same two edges", () => {
    expect(messages(own(), across(100 + H - 4))).toEqual([]);
    expect(messages(own(), across(104, { label: "writes", labelAnchor: P(200, 104) }))).toEqual([]);
  });
});

// ── W410 ─────────────────────────────────────────────────────────

describe("W410: lines on top of each other", () => {
  const base = edge("a", "b", [P(0, 0), P(200, 0), P(200, 100)]);
  /** Runs along `base` from x = 200 - len to 200, then leaves upward. */
  const along = (len: number, y = 0) => edge("c", "d", [P(200 - len, 50), P(200 - len, y), P(200, y), P(200, -50)]);
  const report = (...edges: SceneEdge[]) => only(lint(scene([], edges)), "W410");

  it("reports each pair once, on the later edge", () => {
    const ds = report(base, along(100));
    expect(ds).toHaveLength(1);
    expect(ds[0]!.path).toEqual(["edges", "c->d~0"]);
    expect(ds[0]!.message).toBe("Edge c -> d runs on top of edge a -> b, so the lines cannot be told apart");
  });

  it("needs a stretch longer than the threshold", () => {
    expect(report(base, along(LINT_MIN_OVERLAP))).toEqual([]);
    expect(report(base, along(LINT_MIN_OVERLAP + 1))).toHaveLength(1);
  });

  it("measures a straight run as a whole, across bend points on it", () => {
    const split = edge("c", "d", [P(180, 0), P(192, 0), P(204, 0), P(204, 50)]);
    expect(report(base, split)).toHaveLength(1);
  });

  it("counts lines whose strokes touch, not ones with background between them", () => {
    // Both are 1.5 wide.
    expect(report(base, along(100, 1.5))).toHaveLength(1);
    expect(report(base, along(100, 2))).toEqual([]);
  });

  const trunkA = edge("a", "t", [P(0, 0), P(100, 0), P(100, 50), P(100, 80)]);
  const trunkB = edge("b", "t", [P(200, 0), P(100, 0), P(100, 80)]);

  it("does not report the shared trunk of lines that look the same and enter one target", () => {
    expect(report(trunkA, trunkB)).toEqual([]);
  });

  it("reads same-looking lines that enter a pixel apart as one trunk", () => {
    const beside = edge("b", "t", [P(200, 1), P(101, 1), P(101, 80)]);
    expect(report(trunkA, beside)).toEqual([]);
  });

  it("reports the same shape when the lines differ in target, style or state", () => {
    expect(report(trunkA, { ...trunkB, to: "u" })).toHaveLength(1);
    expect(report(trunkA, { ...trunkB, style: { ...edgeStyle(), dash: "dashed" } })).toHaveLength(1);
    expect(report(trunkA, { ...trunkB, dimmed: true })).toHaveLength(1);
  });

  it("reports an overlap away from the trunk of two lines entering one target", () => {
    const one = edge("a", "t", [P(0, 0), P(100, 0), P(100, 50), P(300, 50), P(300, 80)]);
    const two = edge("b", "t", [P(20, 20), P(20, 0), P(80, 0), P(80, 70), P(300, 70), P(300, 80)]);
    expect(report(one, two)).toHaveLength(1);
  });
});

// ── W405 ─────────────────────────────────────────────────────────

describe("W405: edge without a label", () => {
  it("reports a missing or whitespace-only label", () => {
    const ds = only(
      lint(
        scene(
          [],
          [
            edge("a", "b", [P(0, 0), P(10, 0)], { label: undefined }),
            edge("c", "d", [P(0, 50), P(10, 50)], { label: "  " }),
          ],
        ),
      ),
      "W405",
    );
    expect(ds.map((d) => d.message)).toEqual(["Edge a -> b has no label", "Edge c -> d has no label"]);
    expect(ds[0]!.hint).toBe("Say what flows along it with a | label");
  });

  it("does not report when there is a label", () => {
    expect(only(lint(scene([], [edge("a", "b", [P(0, 0), P(10, 0)])])), "W405")).toEqual([]);
  });

  it("a merged edge counts as one and its path is the first source edge", () => {
    const merged = edge("g", "b", [P(0, 0), P(10, 0)], {
      id: "g->b~merged",
      label: undefined,
      mergedCount: 3,
      sources: ["g1->b~0", "g2->b~0", "g3->b~0"],
    });
    const ds = only(lint(scene([], [merged])), "W405");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.path).toEqual(["edges", "g1->b~0"]);
  });
});

// ── W406 ─────────────────────────────────────────────────────────

describe("W406: leaf box count", () => {
  const leaves = (n: number) => Array.from({ length: n }, (_, i) => node(`n${i}`, R(i * 200, 0, 160, 84)));

  it(`reports more than ${LINT_MAX_LEAVES}; a collapsed container counts as a leaf`, () => {
    const collapsed = node("g", R(0, 500, 160, 84), { isContainer: true, collapsed: true });
    const ds = only(lint(scene([...leaves(LINT_MAX_LEAVES), collapsed])), "W406");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.path).toEqual(["nodes"]);
    expect(ds[0]!.message).toBe(`${LINT_MAX_LEAVES + 1} leaf boxes are too many for one diagram`);
  });

  it(`up to ${LINT_MAX_LEAVES} is fine; expanded containers are not counted`, () => {
    const open = node("g", R(0, 500, 400, 300), { isContainer: true, header: header() });
    expect(only(lint(scene([...leaves(LINT_MAX_LEAVES), open])), "W406")).toEqual([]);
  });
});

// ── W407 ─────────────────────────────────────────────────────────

describe("W407: node overlap", () => {
  it("reports two overlapping unrelated nodes on the later node", () => {
    const ds = only(lint(scene([node("a", R(0, 0, 100, 60)), node("b", R(50, 30, 100, 60))])), "W407");
    expect(ds).toHaveLength(1);
    expect(ds[0]!.message).toBe("Node b overlaps node a");
    expect(ds[0]!.path).toEqual(["nodes", "b"]);
  });

  it("counts overlaps between containers too", () => {
    const g1 = node("g1", R(0, 0, 300, 300), { isContainer: true, header: header() });
    const g2 = node("g2", R(250, 0, 300, 300), { isContainer: true, header: header() });
    expect(only(lint(scene([g1, g2])), "W407")).toHaveLength(1);
  });

  it("ancestors/descendants and touching borders are not overlaps", () => {
    const g = node("g", R(0, 0, 400, 300), { isContainer: true, header: header() });
    const inner = node("inner", R(10, 10, 100, 100), { parentId: "g", isContainer: true, header: header() });
    const leaf = node("leaf", R(20, 50, 50, 40), { parentId: "inner" });
    const touching = node("touching", R(400, 0, 100, 60));
    expect(only(lint(scene([g, inner, leaf, touching])), "W407")).toEqual([]);
  });
});

// ── W408 ─────────────────────────────────────────────────────────

describe("W408: row/column order makes edges go around siblings", () => {
  /**
   * The three children [k0, k1, k2] of `stage` (row) are placed horizontally, and two `k0 → k2` edges
   * go around `k1` above and below. Two vertical edges to the outer node `z` each cross one of those
   * detours (2 crossings). `z` is outside stage, so it does not enter W408's sibling computation and
   * only makes crossings.
   */
  const setup = (kids: [string, string, string], over: { mode?: "row" | "column" | "grid"; crossings?: 1 | 2; extra?: SceneEdge[] } = {}) => {
    const [k0, k1, k2] = kids;
    const doc: ArchDoc = {
      version: 1,
      nodes: [
        {
          id: "stage",
          layout: { mode: over.mode ?? "row" },
          children: kids.map((id) => ({ id })),
        },
        { id: "z" },
      ],
      edges: [],
    };
    const model = resolve(doc);
    const box = (id: string, i: number) => node(id, R(i * 200, 0, 160, 84), { parentId: "stage" });
    const nodes = [
      node("stage", R(-20, -150, 600, 400), { isContainer: true, header: header() }),
      box(k0, 0),
      box(k1, 1),
      box(k2, 2),
      node("z", R(1000, 1000, 160, 84)),
    ];
    const edges = [
      edge(k0, k2, [P(80, 84), P(80, 200), P(480, 200), P(480, 84)], { id: "below" }),
      edge(k0, k2, [P(80, 0), P(80, -100), P(480, -100), P(480, 0)], { id: "above" }),
      edge(k1, "z", [P(280, 84), P(280, 300)], { id: "down" }),
      ...(over.crossings === 1 ? [] : [edge(k1, "z", [P(300, 0), P(300, -130)], { id: "up" })]),
      ...(over.extra ?? []),
    ];
    return { model, s: scene(nodes, edges) };
  };
  const lintWith = (x: ReturnType<typeof setup>) => only(lintScene(x.s, { ...ctx, model: x.model }), "W408");

  it("names the skipping pair and the sibling in between; the path is that container's layout", () => {
    const ds = lintWith(setup(["a", "b", "c"]));
    expect(ds).toHaveLength(1);
    expect(ds[0]!.message).toBe("The row order of stage makes 2 edges skip over siblings: a ↔ c ×2 (skips b)");
    expect(ds[0]!.path).toEqual(["nodes", "stage", "layout"]);
    expect(ds[0]!.severity).toBe("warning");
  });

  it("suggests removing mode when there is no chain order", () => {
    // Connecting b to both a and c makes a, b and c all connected, so one of the three must skip.
    const ab = edge("a", "b", [P(160, 40), P(200, 40)], { id: "ab" });
    const bc = edge("b", "c", [P(360, 40), P(400, 40)], { id: "bc" });
    const ds = lintWith(setup(["a", "b", "c"], { extra: [ab, bc] }));
    expect(ds).toHaveLength(1);
    expect(ds[0]!.hint).toBe(
      "No order avoids the skipping edges. Remove mode: row from layout so auto layout places the siblings along their edges (leave it as is if the order stands for tiers or steps)",
    );
  });

  it("suggests an order that does not go against the flow when there is a chain order", () => {
    // Chain a → c → b: in the current order [a, b, c], a → c skips b. With [a, c, b] both are neighbors
    // and forward.
    const cb = edge("c", "b", [P(400, 40), P(360, 40)], { id: "cb" });
    const ds = lintWith(setup(["a", "b", "c"], { extra: [cb] }));
    expect(ds).toHaveLength(1);
    expect(ds[0]!.hint).toBe(
      "Reorder children to [a, c, b] and no edge skips a sibling (leave it as is if the order stands for tiers or steps)",
    );
  });

  it(`with fewer than ${LINT_FIXED_ORDER_MIN_CROSSINGS} crossings on skipping edges, keeps the order`, () => {
    expect(lintWith(setup(["a", "b", "c"], { crossings: 1 }))).toEqual([]);
  });

  it("column without a chain order is not reported: loosening step order would read worse", () => {
    const ab = edge("a", "b", [P(160, 40), P(200, 40)], { id: "ab" });
    const bc = edge("b", "c", [P(360, 40), P(400, 40)], { id: "bc" });
    expect(lintWith(setup(["a", "b", "c"], { mode: "column", extra: [ab, bc] }))).toEqual([]);
  });

  it("column with a chain order also gets that order suggested", () => {
    const cb = edge("c", "b", [P(400, 40), P(360, 40)], { id: "cb" });
    const ds = lintWith(setup(["a", "b", "c"], { mode: "column", extra: [cb] }));
    expect(ds).toHaveLength(1);
    expect(ds[0]!.message).toBe("The column order of stage makes 2 edges skip over siblings: a ↔ c ×2 (skips b)");
    expect(ds[0]!.hint).toContain("Reorder children to [a, c, b]");
  });

  it("not reported for grid, free or calls without model", () => {
    expect(lintWith(setup(["a", "b", "c"], { mode: "grid" }))).toEqual([]);
    const x = setup(["a", "b", "c"]);
    expect(only(lintScene(x.s, ctx), "W408")).toEqual([]);
  });
});

// ── Common contract ─────────────────────────────────────────────────────

describe("lintScene: common contract", () => {
  const busy = () =>
    scene(
      [
        node("a", R(0, 0, 100, 60), { label: "a".repeat(40) }),
        node("b", R(50, 30, 100, 60)),
        node("c", R(300, 0, 100, 60)),
        node("d", R(600, 0, 100, 60)),
      ],
      [
        edge("c", "d", [P(350, 30), P(650, 30)], { label: undefined }),
        edge("a", "d", [P(50, 30), P(650, 30)], { label: "x", labelAnchor: P(650, 30) }),
        edge("b", "c", [P(100, -50), P(100, 100)]),
      ],
    );

  it("is deterministic: the same input gives the same array", () => {
    const first = lint(busy());
    const second = lint(busy());
    expect(second).toEqual(first);
    expect(first.length).toBeGreaterThan(3);
  });

  it("sorts by code, then path", () => {
    const ds = lint(busy());
    for (let i = 1; i < ds.length; i++) {
      const [a, b] = [ds[i - 1]!, ds[i]!];
      expect(a.code < b.code || (a.code === b.code && comparePaths(a.path, b.path) <= 0)).toBe(true);
    }
    expect(new Set(ds.map((d) => d.code))).toEqual(new Set(["W401", "W402", "W403", "W404", "W405", "W407", "W412"]));
  });

  it("compares array indices as numbers: edges.2 comes before edges.10", () => {
    expect(comparePaths(["edges", 2], ["edges", 10])).toBeLessThan(0);
    expect(comparePaths(["edges"], ["edges", 0])).toBeLessThan(0);
  });

  it("ignores hidden nodes and edges", () => {
    const ds = lint(
      scene(
        [
          node("a", R(0, 0, 100, 60)),
          node("ghost", R(50, 30, 100, 60), { hidden: true, label: "a".repeat(80) }),
          node("c", R(200, 0, 100, 60), { hidden: true }),
          node("b", R(400, 0, 100, 60)),
        ],
        [
          edge("a", "b", [P(50, 30), P(450, 30)]),
          edge("x", "y", [P(200, -50), P(200, 100)], { hidden: true, label: undefined }),
        ],
      ),
    );
    expect(ds).toEqual([]);
  });

  it(`cuts listings off at ${LINT_MAX_LIST}`, () => {
    const many = Array.from({ length: LINT_MAX_LIST + 2 }, (_, i) =>
      edge(`v${i}`, `w${i}`, [P(10 + i * 10, 0), P(10 + i * 10, 100)]),
    );
    const ds = only(lint(scene([], [edge("h", "k", [P(0, 50), P(500, 50)]), ...many])), "W403");
    expect(ds[0]!.message).toMatch(/^12 edge crossings: .* and 2 more$/);
    expect(ds[0]!.message.split(" × ")).toHaveLength(LINT_MAX_LIST + 1);
  });
});

// ── W411 ─────────────────────────────────────────────────────────

describe("W411: colors dark mode cannot convert", () => {
  const doc = (mode: "light" | "dark", extra: Partial<ArchDoc> = {}): ArchDoc => ({
    version: 1,
    nodes: [{ id: "a", style: { fill: "red", subColor: "hsl(0 0% 50%)" } }, { id: "b", style: { stroke: "transparent" } }],
    edges: [{ from: "a", to: "b", label: "x", style: { color: "navy" } }, { from: "b", to: "a", label: "y" }],
    theme: { mode },
    ...extra,
  });
  const lintDoc = (d: ArchDoc) => {
    const model = resolve(d);
    const rects = new Map(d.nodes.map((n, i) => [n.id, R(i * 400, 0, 160, 84)]));
    const lay: LayoutResult = { rects, contentBounds: R(0, 0, 800, 84), autoPositioned: [] };
    const s = compile(model, lay, { activeViewId: null, sessionCollapsed: new Map() }, { router: straightRouter });
    return lintScene(s, { ...ctx, model });
  };

  it("names the color, and says what is drawn instead", () => {
    const ds = only(lintDoc(doc("dark")), "W411");
    expect(ds.map((d) => [d.path, d.message])).toEqual([
      [["edges", "a->b~0"], 'Dark mode cannot convert the color "navy" of edge a -> b, so the line keeps it'],
      [["nodes", "a"], 'Dark mode cannot convert fill "red", subColor "hsl(0 0% 50%)" of node a, so the whole node keeps its light colors'],
    ]);
  });

  it("says nothing in light mode", () => {
    expect(only(lintDoc(doc("light")), "W411")).toEqual([]);
  });

  it("reports a color of the theme once, not on every line that uses it", () => {
    const theme = { mode: "dark", edgeColor: "navy", background: "white", selectionColor: "#2563eb" } as const;
    const ds = only(lintDoc(doc("dark", { theme, nodes: [{ id: "a", variant: "external" }, { id: "b" }] })), "W411");
    expect(ds.map((d) => d.path)).toEqual([["theme", "background"], ["theme", "edgeColor"]]);
  });

  it("two line colors with one dark counterpart stay two lines for W410", () => {
    const edges = [
      { from: "a", to: "b", label: "x", style: { color: "#334155" } },
      { from: "a", to: "b", label: "y", style: { color: "#1e293b" } },
    ].map((e, i) => ({ ...e, id: `e${i}`, kind: `k${i}` }));
    const kinds = { k0: { label: "k" }, k1: { label: "k" } };
    const codes = (mode: "light" | "dark") =>
      lintDoc(doc(mode, { nodes: [{ id: "a" }, { id: "b" }], kinds, edges })).map((d) => d.code);
    expect(codes("light")).toContain("W410");
    expect(codes("dark")).toEqual(codes("light"));
  });
});

// ── Smoke: a Scene made by compile ─────────────────────────────────
// The real YAML → layout(ELK) → routing pipeline involves packages scene does not depend on, so it is
// not run here. It only checks that lint runs without exceptions on the output of resolve →
// (hand-made LayoutResult) → compile.

function layoutOf(rects: Record<NodeId, Rect>): LayoutResult {
  return { rects: new Map(Object.entries(rects)), contentBounds: R(0, 0, 800, 400), autoPositioned: [] };
}

describe("lintScene: smoke test on a compile-produced Scene", () => {
  it("emits diagnostics without exceptions on resolve → compile results", () => {
    const doc: ArchDoc = {
      version: 1,
      nodes: [
        { id: "web" },
        { id: "svc", children: [{ id: "svc-a" }, { id: "svc-b" }] },
        { id: "db", label: "Amazon Relational Database Service Primary Cluster" },
      ],
      edges: [
        { from: "web", to: "svc-a", label: "HTTPS" },
        { from: "svc-a", to: "db" },
        { from: "svc-b", to: "db", label: "SQL" },
      ],
    };
    const model = resolve(doc);
    const layout = layoutOf({
      web: R(0, 100, 160, 84),
      svc: R(220, 0, 220, 300),
      "svc-a": R(230, 44, 160, 84),
      "svc-b": R(230, 180, 160, 84),
      db: R(500, 100, 160, 84),
    });
    const s = compile(model, layout, { activeViewId: null, sessionCollapsed: new Map() }, { router: straightRouter });
    const ds = lintScene(s, { nodePath: () => [], edgePath: () => [], fontSize: 13 });
    expect(Array.isArray(ds)).toBe(true);
    expect(ds.every((d) => d.severity === "warning" && /^W4(0[1-9]|1[01])$/.test(d.code))).toBe(true);
    expect(only(ds, "W405")).toHaveLength(1);
  });
});
