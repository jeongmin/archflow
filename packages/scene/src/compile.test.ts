import { describe, it, expect } from "vitest";
import { resolve } from "@archflow/core";
import type { ArchDoc, LayoutResult, ViewState, NodeDef, Rect, NodeId, RouteFn } from "@archflow/core";
import { compile } from "./compile.js";
import { straightRouter } from "./router.js";

// ── Test harness ─────────────────────────────────────────────────
const R = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

/** Hand-builds a LayoutResult from a rects map (no layout package needed). */
function layoutOf(rects: Record<NodeId, Rect>): LayoutResult {
  const map = new Map<NodeId, Rect>(Object.entries(rects));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of map.values()) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  return {
    rects: map,
    contentBounds: R(minX, minY, maxX - minX, maxY - minY),
    autoPositioned: [],
  };
}

function viewState(partial: Partial<ViewState> = {}): ViewState {
  return {
    activeViewId: null,
    sessionCollapsed: new Map(),
    ...partial,
  };
}

const nodeById = (scene: ReturnType<typeof compile>, id: NodeId) => {
  const n = scene.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`node ${id} not found`);
  return n;
};

// ── DoD 1: incremental == full ────────────────────────────────────────────
describe("compile: incremental==full (dirty ignored)", () => {
  it("any dirty set produces the same Scene as a full computation", () => {
    const doc: ArchDoc = {
      version: 1,
      nodes: [
        { id: "web" },
        { id: "svc-a", children: [{ id: "svc-a-1" }, { id: "svc-a-2" }] },
        { id: "db" },
      ],
      edges: [
        { from: "web", to: "svc-a" },
        { from: "svc-a-1", to: "db" },
        { from: "svc-a-2", to: "db" },
      ],
      views: [{ id: "focus-db", match: { nodes: ["db"] }, others: "dim" }],
    };
    const model = resolve(doc);
    const layout = layoutOf({
      web: R(0, 0, 100, 60),
      "svc-a": R(200, 0, 220, 220),
      "svc-a-1": R(210, 40, 90, 50),
      "svc-a-2": R(210, 120, 90, 50),
      db: R(500, 0, 100, 60),
    });
    const view = viewState({ activeViewId: "focus-db" });

    const full = compile(model, layout, view, { router: straightRouter });
    const incr = compile(model, layout, view, {
      router: straightRouter,
      dirty: new Set(["svc-a-1", "web"]),
    });
    expect(incr).toEqual(full);

    const incr2 = compile(model, layout, view, { router: straightRouter, dirty: new Set() });
    expect(incr2).toEqual(full);
  });
});

// ── DoD 2: collapse lift/merge ──────────────────────────────────────
describe("compile: collapse lift/merge (§4.4, R15)", () => {
  const doc: ArchDoc = {
    version: 1,
    nodes: [
      { id: "ext" },
      { id: "cont", children: [{ id: "c1" }, { id: "c2" }] },
    ],
    edges: [
      { from: "ext", to: "c1" }, // Targets for lifted merging on identical (from,to,kind)
      { from: "ext", to: "c2" },
    ],
  };
  const model = resolve(doc);
  const layout = layoutOf({
    ext: R(0, 0, 100, 60),
    cont: R(200, 0, 200, 200),
    c1: R(210, 40, 80, 50),
    c2: R(210, 120, 80, 50),
  });

  it("a collapsed container is a 160×84 collapsed card with hidden descendants", () => {
    const scene = compile(model, layout, viewState({ sessionCollapsed: new Map([["cont", true]]) }), {
      router: straightRouter,
    });
    const cont = nodeById(scene, "cont");
    expect(cont.collapsed).toBe(true);
    expect(cont.rect.w).toBe(160);
    expect(cont.rect.h).toBe(84);
    expect(cont.rect.x).toBe(200); // Position stays as laid out
    expect(cont.header).toBeUndefined(); // A collapsed card has no header
    expect(nodeById(scene, "c1").hidden).toBe(true);
    expect(nodeById(scene, "c2").hidden).toBe(true);
  });

  it("childCount is the document's direct child count, same when collapsed there and absent (+N badge)", () => {
    const session = compile(model, layout, viewState({ sessionCollapsed: new Map([["cont", true]]) }), {
      router: straightRouter,
    });
    expect(nodeById(session, "cont").childCount).toBe(2);
    expect(nodeById(session, "c1").childCount).toBeUndefined(); // Leaves do not have it

    const docCollapsed: ArchDoc = { ...doc, nodes: [{ id: "ext" }, { id: "cont", collapsed: true, children: [{ id: "c1" }, { id: "c2" }] }] };
    const scene = compile(resolve(docCollapsed), layoutOf({ ext: R(0, 0, 100, 60), cont: R(200, 0, 160, 84) }), viewState(), {
      router: straightRouter,
    });
    expect(scene.nodes.some((n) => n.id === "c1")).toBe(false); // No position, so it is not in the Scene
    expect(nodeById(scene, "cont").childCount).toBe(2);
  });

  it("external edges are lifted to the container and merged by (from,to,kind)", () => {
    const scene = compile(model, layout, viewState({ sessionCollapsed: new Map([["cont", true]]) }), {
      router: straightRouter,
    });
    expect(scene.edges).toHaveLength(1);
    const e = scene.edges[0]!;
    expect(e.from).toBe("ext");
    expect(e.to).toBe("cont");
    expect(e.mergedCount).toBe(2);
    expect([...e.sources]).toEqual(["ext->c1~0", "ext->c2~0"]);
  });

  it("expanding removes lifting and merging, and the original two edges point to c1/c2", () => {
    const scene = compile(model, layout, viewState(), { router: straightRouter });
    expect(nodeById(scene, "cont").collapsed).toBe(false);
    expect(nodeById(scene, "c1").hidden).toBe(false);
    expect(scene.edges).toHaveLength(2);
    const tos = scene.edges.map((e) => e.to).sort();
    expect(tos).toEqual(["c1", "c2"]);
    for (const e of scene.edges) expect(e.mergedCount).toBe(1);
  });

  it("edges between descendants that become self-loops after collapse are hidden", () => {
    const doc2: ArchDoc = {
      version: 1,
      nodes: [{ id: "cont", children: [{ id: "c1" }, { id: "c2" }] }],
      edges: [{ from: "c1", to: "c2" }],
    };
    const m2 = resolve(doc2);
    const l2 = layoutOf({
      cont: R(0, 0, 200, 200),
      c1: R(10, 40, 80, 50),
      c2: R(10, 120, 80, 50),
    });
    const scene = compile(m2, l2, viewState({ sessionCollapsed: new Map([["cont", true]]) }), {
      router: straightRouter,
    });
    expect(scene.edges).toHaveLength(0);
  });
});

// ── DoD 3: view dim/hide projection ────────────────────────────────────────
describe("compile: view projection accuracy (R18)", () => {
  const doc: ArchDoc = {
    version: 1,
    nodes: [
      { id: "web", tags: ["frontend"], variant: "external" },
      { id: "api", tags: ["backend"] },
      { id: "db", tags: ["backend"] },
    ],
    edges: [
      { from: "web", to: "api" },
      { from: "api", to: "db", kind: "data" },
    ],
    kinds: { data: { color: "#ff0000" } },
    views: [
      { id: "be-dim", match: { tags: ["backend"] }, others: "dim" },
      { id: "be-hide", match: { tags: ["backend"] }, others: "hide" },
      { id: "by-kind", match: { kinds: ["data"] }, others: "dim", highlight: true },
      // #83: `focus` is the canonical name. The fixtures used it from the start, but readers only looked
      // at `highlight`.
      { id: "focus-canon", match: { kinds: ["data"] }, others: "dim", focus: "highlight" as const },
      { id: "focus-normal", match: { kinds: ["data"] }, others: "dim", focus: "normal" as const },
      // If the old and new spellings disagree, highlighting wins (deprecation does not reduce behavior).
      { id: "focus-both", match: { kinds: ["data"] }, others: "dim", focus: "normal" as const, highlight: true },
      { id: "by-glob", match: { nodes: ["db"] }, others: "dim" },
      { id: "by-variant", match: { variants: ["external"] }, others: "dim" },
    ],
  };
  const model = resolve(doc);
  const layout = layoutOf({
    web: R(0, 0, 100, 60),
    api: R(200, 0, 100, 60),
    db: R(400, 0, 100, 60),
  });

  it("tags match: non-focus nodes are dim, focus nodes are normal", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "be-dim" }), {
      router: straightRouter,
    });
    expect(nodeById(scene, "web").dimmed).toBe(true);
    expect(nodeById(scene, "api").dimmed).toBe(false);
    expect(nodeById(scene, "db").dimmed).toBe(false);
    // api->db is between selected nodes, so focused; web->api is dim
    const eApiDb = scene.edges.find((e) => e.to === "db")!;
    const eWebApi = scene.edges.find((e) => e.from === "web")!;
    expect(eApiDb.dimmed).toBe(false);
    expect(eWebApi.dimmed).toBe(true);
  });

  it("others=hide: hides non-focus nodes and edges", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "be-hide" }), {
      router: straightRouter,
    });
    expect(nodeById(scene, "web").hidden).toBe(true);
    expect(nodeById(scene, "api").hidden).toBe(false);
    // web->api is non-focus → hide. web has no ancestor (lift fails) → hidden anyway.
    expect(scene.edges.some((e) => e.from === "web")).toBe(false);
    expect(scene.edges.some((e) => e.to === "db")).toBe(true);
  });

  it("othersOverride (session) beats the view's others (R22)", () => {
    const scene = compile(
      model,
      layout,
      viewState({ activeViewId: "be-dim", othersOverride: "hide" }),
      { router: straightRouter },
    );
    expect(nodeById(scene, "web").hidden).toBe(true);
    expect(nodeById(scene, "web").dimmed).toBe(false);
  });

  it("kinds match + highlight: data edges are focused, endpoints highlighted", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "by-kind" }), {
      router: straightRouter,
    });
    const eData = scene.edges.find((e) => e.kind === "data")!;
    expect(eData.dimmed).toBe(false);
    expect(eData.highlighted).toBe(true);
    // Endpoints api and db are coreNodes → highlighted
    expect(nodeById(scene, "api").highlighted).toBe(true);
    expect(nodeById(scene, "db").highlighted).toBe(true);
    expect(nodeById(scene, "web").highlighted).toBe(false);
    expect(nodeById(scene, "web").dimmed).toBe(true);
  });

  /**
   * #83: the spec (§5.1), JSON Schema and fixtures use `focus`, but `compile` only looked at
   * `highlight`. So `focus: highlight` in the shipped fixtures **did nothing**, with no diagnostic
   * (the schema allows both). The naming clause of R19 is reversed to `focus`, and `highlight` is kept
   * for reading only (W305).
   */
  it("focus: highlight gives the same result as highlight: true (#83)", () => {
    const canon = compile(model, layout, viewState({ activeViewId: "focus-canon" }), { router: straightRouter });
    const legacy = compile(model, layout, viewState({ activeViewId: "by-kind" }), { router: straightRouter });
    expect(canon.edges.find((e) => e.kind === "data")!.highlighted).toBe(true);
    expect(nodeById(canon, "api").highlighted).toBe(true);
    // With the same match and others, the results of the two spellings must be indistinguishable.
    expect(canon.nodes.map((n) => [n.id, n.highlighted, n.dimmed])).toEqual(
      legacy.nodes.map((n) => [n.id, n.highlighted, n.dimmed]),
    );
  });

  it('focus: "normal" does not highlight: that is the default', () => {
    const scene = compile(model, layout, viewState({ activeViewId: "focus-normal" }), { router: straightRouter });
    expect(scene.edges.find((e) => e.kind === "data")!.highlighted).toBe(false);
    expect(nodeById(scene, "api").highlighted).toBe(false);
    // dim stays: focus only controls highlighting and does not touch others.
    expect(nodeById(scene, "web").dimmed).toBe(true);
  });

  it("the old highlight is still read: when the two disagree, highlighting wins", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "focus-both" }), { router: straightRouter });
    expect(nodeById(scene, "api").highlighted).toBe(true);
  });

  it("nodes glob matching", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "by-glob" }), {
      router: straightRouter,
    });
    expect(nodeById(scene, "db").dimmed).toBe(false);
    expect(nodeById(scene, "web").dimmed).toBe(true);
    expect(nodeById(scene, "api").dimmed).toBe(true);
  });

  it("variants matching", () => {
    const scene = compile(model, layout, viewState({ activeViewId: "by-variant" }), {
      router: straightRouter,
    });
    expect(nodeById(scene, "web").dimmed).toBe(false); // external variant
    expect(nodeById(scene, "api").dimmed).toBe(true);
  });

  it("no active view/all → no projection (everything normal)", () => {
    for (const activeViewId of [null, "all"] as const) {
      const scene = compile(model, layout, viewState({ activeViewId }), { router: straightRouter });
      for (const n of scene.nodes) {
        expect(n.dimmed).toBe(false);
        expect(n.hidden).toBe(false);
        expect(n.highlighted).toBe(false);
      }
    }
  });
});

// ── Node finalization details ─────────────────────────────────────────────────
describe("compile: SceneNode finalization", () => {
  it("label fallback, sublabel/endpoint/icon/header, topological order", () => {
    const doc: ArchDoc = {
      version: 1,
      nodes: [
        {
          id: "grp",
          label: "Group",
          header: { align: "center" },
          children: [{ id: "leaf", sublabel: "sub", endpoint: ":8080", icon: "aws/rds" }],
        },
      ],
    };
    const model = resolve(doc);
    const layout = layoutOf({ grp: R(0, 0, 300, 200), leaf: R(20, 40, 120, 60) });
    const scene = compile(model, layout, viewState(), { router: straightRouter });

    const grp = nodeById(scene, "grp");
    expect(grp.label).toBe("Group");
    expect(grp.isContainer).toBe(true);
    expect(grp.header).toEqual({ show: true, place: "inside", align: "center" });

    const leaf = nodeById(scene, "leaf");
    expect(leaf.label).toBe("leaf"); // label omitted → id
    expect(leaf.sublabel).toBe("sub");
    expect(leaf.endpoint).toBe(":8080");
    expect(leaf.icon).toBe("aws/rds");
    expect(leaf.header).toBeUndefined();

    // Parent-first order
    expect(scene.nodes.map((n) => n.id)).toEqual(["grp", "leaf"]);
  });
});

// ── Routing / fallback ────────────────────────────────────────────────────
describe("compile: routing", () => {
  const doc: ArchDoc = {
    version: 1,
    nodes: [{ id: "a" }, { id: "b" }],
    edges: [{ from: "a", to: "b", label: "L" }],
  };
  const model = resolve(doc);
  const layout = layoutOf({ a: R(0, 0, 100, 60), b: R(300, 0, 100, 60) });

  it("fills points/svgPath/sides with the straight fallback router", () => {
    const scene = compile(model, layout, viewState(), { router: straightRouter });
    const e = scene.edges[0]!;
    expect(e.points).toEqual([
      { x: 50, y: 30 },
      { x: 350, y: 30 },
    ]);
    expect(e.svgPath).toBe("M 50 30 L 350 30");
    expect(e.sourceSide).toBe("right");
    expect(e.targetSide).toBe("left");
    expect(e.label).toBe("L");
    expect(e.mergedCount).toBe(1);
    expect([...e.sources]).toEqual(["a->b~0"]);
  });

  it("uses the injected custom router", () => {
    const stub: RouteFn = () => ({
      points: [{ x: 1, y: 1 }],
      svgPath: "STUB",
      sourceSide: "top",
      targetSide: "bottom",
    });
    const scene = compile(model, layout, viewState(), { router: stub });
    expect(scene.edges[0]!.svgPath).toBe("STUB");
    expect(scene.edges[0]!.labelAnchor).toBeUndefined();
  });

  /**
   * Contract for collecting avoidance obstacles ([[edges]] `related`): the obstacles the router
   * receives are "visible rects − both ends themselves − ancestors of both ends − descendants of both
   * ends". Keeping ancestors blocks the way from inside out, keeping descendants blocks the exit from
   * container attach points, and removing other containers brings band run-through back. All three
   * exclusions come from measurements.
   */
  describe("avoidance obstacle collection: excludes both ends, ancestors and descendants", () => {
    const hierDoc: ArchDoc = {
      version: 1,
      nodes: [
        { id: "outer", children: [{ id: "inner" }] },
        { id: "mid" },
        { id: "tgt", children: [{ id: "tgt-child" }] },
      ],
      edges: [{ from: "inner", to: "tgt" }],
    };
    const hierModel = resolve(hierDoc);
    const hierLayout = layoutOf({
      outer: R(0, 0, 140, 100),
      inner: R(20, 20, 100, 60),
      mid: R(200, 0, 60, 100),
      tgt: R(400, 0, 140, 100),
      "tgt-child": R(420, 20, 100, 60),
    });

    it("only unrelated nodes remain", () => {
      const seen: Rect[][] = [];
      const spy: RouteFn = (input) => {
        seen.push([...(input.obstacles ?? [])]);
        return straightRouter(input);
      };
      compile(hierModel, hierLayout, viewState(), { router: spy });
      expect(seen).toHaveLength(1);
      // Excludes inner (self), outer (ancestor), tgt (self), tgt-child (descendant) → only mid
      expect(seen[0]).toEqual([R(200, 0, 60, 100)]);
    });

    it("hidden nodes are not obstacles: nothing detours around what is not on screen", () => {
      const seen: Rect[][] = [];
      const spy: RouteFn = (input) => {
        seen.push([...(input.obstacles ?? [])]);
        return straightRouter(input);
      };
      compile(hierModel, hierLayout, viewState({ hidden: new Set(["mid"]) }), { router: spy });
      expect(seen[0]).toEqual([]);
    });
  });

  it("bounds is the union of visible node rects + edge points", () => {
    const scene = compile(model, layout, viewState(), { router: straightRouter });
    expect(scene.bounds).toEqual({ x: 0, y: 0, w: 400, h: 60 });
    expect(scene.revision).toBe(0);
  });

  /**
   * 02-boxmodel §8 (S8-C): *"`outside` has content offset 0, but **the export bounds must be computed
   * as border-box ∪ the outside label rect**"* (backlog #41).
   *
   * Taking the union of border-boxes only leaves the label drawn **above** the box outside the bounds,
   * so it gets cut off. In measurements the default margin (24) hid this, and exporting with
   * `padding: 0` cut it: a coincidence that depended on the margin.
   */
  describe("the outside header band is included in bounds (§8 S8-C · #41)", () => {
    const withHeader = (place: "inside" | "outside", extra: Partial<NodeDef> = {}): ArchDoc => ({
      version: 1,
      nodes: [
        {
          id: "box",
          label: "Box",
          header: { place },
          children: [{ id: "kid", position: { x: 0, y: 0 } }],
          ...extra,
        },
      ],
    });
    const sceneOf = (doc: ArchDoc): ReturnType<typeof compile> =>
      compile(
        resolve(doc),
        layoutOf({ box: R(100, 100, 200, 150), kid: R(120, 160, 100, 50) }),
        viewState(),
        { router: straightRouter },
      );

    it("an inside header does not widen the bounds: the band is inside the box", () => {
      expect(sceneOf(withHeader("inside")).bounds).toEqual({ x: 100, y: 100, w: 200, h: 150 });
    });

    it("an outside header widens **above** the box by one band", () => {
      // Band 28 → y from 100 to 72, height from 150 to 178
      expect(sceneOf(withHeader("outside")).bounds).toEqual({ x: 100, y: 72, w: 200, h: 178 });
    });

    it("a sublabel widens it further by that much: the same value as the render band (#40)", () => {
      // Band 44 → y 56, h 194
      expect(sceneOf(withHeader("outside", { sublabel: "sub" })).bounds).toEqual({
        x: 100,
        y: 56,
        w: 200,
        h: 194,
      });
    });

    it("header.show: false does not widen: there is nothing to draw", () => {
      const doc: ArchDoc = {
        version: 1,
        nodes: [
          {
            id: "box",
            label: "Box",
            header: { place: "outside", show: false },
            children: [{ id: "kid", position: { x: 0, y: 0 } }],
          },
        ],
      };
      expect(sceneOf(doc).bounds).toEqual({ x: 100, y: 100, w: 200, h: 150 });
    });

  });

  it("fromSide/toSide hints are passed to the router (R26)", () => {
    const sideDoc: ArchDoc = {
      version: 1,
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ from: "a", to: "b", fromSide: "bottom", toSide: "top" }],
    };
    const seen: Array<{ s: string; t: string }> = [];
    const spy: RouteFn = (input) => {
      seen.push({ s: input.sourceSideHint, t: input.targetSideHint });
      return straightRouter(input);
    };
    compile(resolve(sideDoc), layout, viewState(), { router: spy });
    expect(seen).toEqual([{ s: "bottom", t: "top" }]);
  });

  it("side hints are not applied to lifted endpoints (demoted to auto)", () => {
    const promoDoc: ArchDoc = {
      version: 1,
      nodes: [{ id: "box", collapsed: true, children: [{ id: "inner" }] }, { id: "b" }],
      edges: [{ from: "inner", to: "b", fromSide: "bottom", toSide: "top" }],
    };
    const seen: Array<{ s: string; t: string }> = [];
    const spy: RouteFn = (input) => {
      seen.push({ s: input.sourceSideHint, t: input.targetSideHint });
      return straightRouter(input);
    };
    const promoLayout = layoutOf({ box: R(0, 0, 200, 160), inner: R(20, 40, 90, 50), b: R(400, 0, 100, 60) });
    compile(resolve(promoDoc), promoLayout, viewState(), { router: spy });
    // inner is hidden by collapse and lifted to box → fromSide demoted to auto, toSide stays as is
    expect(seen).toEqual([{ s: "auto", t: "top" }]);
  });
});

// ── flows ─────────────────────────────────────────────────────────
describe("compile: flows (which edges draw the flow overlay)", () => {
  const doc: ArchDoc = {
    version: 1,
    kinds: { live: { animated: true }, still: {} },
    nodes: [{ id: "a", tags: ["hot"] }, { id: "b", tags: ["hot"] }, { id: "c" }, { id: "d" }],
    edges: [
      { from: "a", to: "b", kind: "live" },
      { from: "b", to: "a", kind: "still", style: { animated: true } },
      { from: "a", to: "b", kind: "still" },
      { from: "b", to: "a", kind: "live", style: { animated: false } },
      { from: "c", to: "d", kind: "live" },
      { from: "a", to: "b", kind: "both", style: { arrowStart: "arrow" } },
      { from: "a", to: "b", kind: "none", style: { arrowEnd: "none" } },
    ],
    views: [
      { id: "plain", match: { tags: ["hot"] } },
      { id: "flow", match: { tags: ["hot"] }, flow: true },
      { id: "bright", match: { tags: ["hot"] }, focus: "highlight" },
      { id: "everything", match: {}, flow: true },
    ],
  };
  doc.kinds!.both = {};
  doc.kinds!.none = {};
  const model = resolve(doc);
  const layout = layoutOf({ a: R(0, 0, 100, 60), b: R(300, 0, 100, 60), c: R(0, 200, 100, 60), d: R(300, 200, 100, 60) });
  /** `flows` by edge in document order: live, override on, plain, override off, c→d, `<->`, `--`. */
  const flowsIn = (activeViewId: string | null): boolean[] => {
    const scene = compile(model, layout, viewState({ activeViewId }), { router: straightRouter });
    return model.edges.map((e) => scene.edges.find((s) => s.id === e.id)!.flows);
  };

  it("not dimmed: flows when the kind or the edge asks for it, otherwise not", () => {
    expect(flowsIn(null)).toEqual([true, true, false, false, true, false, false]);
    expect(flowsIn("plain").slice(0, 4)).toEqual([true, true, false, false]);
  });

  it("view flow covers every focused edge, an explicit animated: false and any arrow included", () => {
    expect(flowsIn("flow")).toEqual([true, true, true, true, false, true, true]);
  });

  it("a dimmed edge does not flow, even with an animated kind", () => {
    for (const view of ["plain", "flow"]) expect(flowsIn(view)[4]).toBe(false);
  });

  it("highlighting does not change the answer", () => {
    expect(flowsIn("bright")).toEqual(flowsIn("plain"));
  });

  it("a view with an empty match focuses everything, so flow: true makes every edge flow", () => {
    expect(flowsIn("everything")).toEqual(model.edges.map(() => true));
  });

  it("a merged edge after a collapse follows its representative's style and its own dimmed", () => {
    const merged: ArchDoc = {
      version: 1,
      kinds: { req: {} },
      nodes: [{ id: "ext" }, { id: "cont", children: [{ id: "c1" }, { id: "c2" }] }, { id: "other" }],
      edges: [
        { from: "ext", to: "c1", kind: "req", style: { animated: true } },
        { from: "ext", to: "c2", kind: "req" },
        { from: "other", to: "c1", kind: "req" },
        { from: "other", to: "c2", kind: "req", style: { animated: true } },
      ],
      views: [{ id: "other-only", match: { nodes: ["other", "c1", "c2"] } }],
    };
    const rects = layoutOf({ ext: R(0, 0, 100, 60), cont: R(200, 0, 200, 200), c1: R(210, 40, 80, 50), c2: R(210, 120, 80, 50), other: R(0, 300, 100, 60) });
    const flows = (activeViewId: string | null): [string, number, boolean][] =>
      compile(resolve(merged), rects, viewState({ activeViewId, sessionCollapsed: new Map([["cont", true]]) }), {
        router: straightRouter,
      }).edges.map((e) => [e.from, e.mergedCount, e.flows]);
    expect(flows(null)).toEqual([["ext", 2, true], ["other", 2, false]]);
    expect(flows("other-only")).toEqual([["ext", 2, false], ["other", 2, false]]);
  });
});

// ── others: dim and hide share the geometry ─────────────────────────
describe("compile: others decides what is drawn, never where", () => {
  /** Puts everything routing was given into the path, so equal paths mean equal inputs. */
  const echo: RouteFn = (input) => ({
    ...straightRouter(input),
    svgPath: JSON.stringify([input.routing, input.sourceSideHint, input.targetSideHint, input.obstacles]),
  });
  const cold = { from: "ext", to: "c1", kind: "req", label: "cold", fromSide: "bottom" as const, routing: "bezier" as const, style: { color: "#111111" } };
  const hot = { from: "ext", to: "c2", kind: "req", label: "hot", tags: ["hot"], style: { color: "#222222", animated: true } };
  const layout = layoutOf({ ext: R(0, 0, 100, 60), cont: R(200, 0, 200, 200), c1: R(210, 40, 80, 50), c2: R(210, 120, 80, 50), bystander: R(120, 0, 40, 40) });

  it.each([
    ["the unfocused edge first", [cold, hot]],
    ["the focused edge first", [hot, cold]],
  ])("a mixed merge group under hide keeps the dim geometry and only the focused edge (%s)", (_name, edges) => {
    const model = resolve({
      version: 1,
      kinds: { req: {} },
      nodes: [{ id: "ext" }, { id: "cont", children: [{ id: "c1" }, { id: "c2" }] }, { id: "bystander" }],
      edges,
      views: [{ id: "v", match: { tags: ["hot"] } }],
    });
    const scene = (othersOverride: "dim" | "hide") =>
      compile(model, layout, viewState({ activeViewId: "v", othersOverride, sessionCollapsed: new Map([["cont", true]]) }), {
        router: echo,
      });
    const dim = scene("dim").edges[0]!;
    const hide = scene("hide").edges[0]!;
    const focusedId = model.edges.find((e) => e.label === "hot")!.id;

    expect(dim.mergedCount).toBe(2);
    expect(hide.svgPath).toBe(dim.svgPath);
    expect(hide.points).toEqual(dim.points);
    expect([hide.sourceSide, hide.targetSide]).toEqual([dim.sourceSide, dim.targetSide]);
    expect(scene("hide").edges).toHaveLength(1);
    expect(hide.mergedCount).toBe(1);
    expect([...hide.sources]).toEqual([focusedId]);
    expect(hide.id).toBe(focusedId);
    expect(hide.label).toBe("hot");
    expect(hide.style.color).toBe("#222222");
    expect(hide.flows).toBe(true);
    expect(hide.dimmed).toBe(false);
  });

  it("a filter-hidden node stays an obstacle, and is still left out of the bounds", () => {
    const model = resolve({
      version: 1,
      nodes: [{ id: "a", tags: ["hot"] }, { id: "wall" }, { id: "b", tags: ["hot"] }],
      edges: [{ from: "a", to: "b" }],
      views: [{ id: "v", match: { tags: ["hot"] }, others: "hide" }],
    });
    const rects = layoutOf({ a: R(0, 0, 100, 60), wall: R(200, 300, 100, 60), b: R(400, 0, 100, 60) });
    const seen: Rect[][] = [];
    const spy: RouteFn = (input) => {
      seen.push([...(input.obstacles ?? [])]);
      return straightRouter(input);
    };
    const scene = compile(model, rects, viewState({ activeViewId: "v" }), { router: spy });
    expect(seen).toEqual([[R(200, 300, 100, 60)]]);
    expect(nodeById(scene, "wall").hidden).toBe(true);
    expect(scene.bounds).toEqual({ x: 0, y: 0, w: 500, h: 60 });
  });
});

describe("compile: shape", () => {
  it("style.shape reaches the SceneNode and leaves the rect alone", () => {
    const doc: ArchDoc = { version: 1, nodes: [{ id: "a" }, { id: "db", variant: "storage" }] };
    const rects = { a: R(0, 0, 160, 84), db: R(300, 0, 160, 84) };
    const scene = compile(resolve(doc), layoutOf(rects), viewState(), { router: straightRouter });
    expect(nodeById(scene, "a").style.shape).toBe("rect");
    expect(nodeById(scene, "db").style.shape).toBe("cylinder");
    expect(nodeById(scene, "db").rect).toEqual(rects.db);
  });
});

describe("compile: theme and color mode", () => {
  const doc = (theme: ArchDoc["theme"]): ArchDoc => ({
    version: 1,
    theme,
    nodes: [
      { id: "g", variant: "container", children: [{ id: "a" }, { id: "named", style: { textColor: "black" } }] },
      { id: "ext", variant: "external" },
    ],
    edges: [{ from: "a", to: "ext" }],
  });
  const rects = { g: R(0, 0, 500, 200), a: R(20, 50, 160, 84), named: R(220, 50, 160, 84), ext: R(700, 50, 160, 84) };
  const sceneOf = (theme: ArchDoc["theme"], collapsed: NodeId[] = []) =>
    compile(resolve(doc(theme)), layoutOf(rects), viewState({ sessionCollapsed: new Map(collapsed.map((id) => [id, true])) }), {
      router: straightRouter,
    });

  it("the Scene carries the whole theme of the document", () => {
    const theme = { background: "#000000", font: "Georgia", fontSize: 15, edgeColor: "#111111", dimOpacity: 0.4, selectionColor: "#222222" };
    const scene = sceneOf(theme);
    expect(scene.theme).toEqual({ mode: "light", ...theme });
    expect(nodeById(scene, "ext").style.fill).toBe("#000000");
  });

  it("dark mode converts nodes, edges and theme, and an external box stays the color of the canvas", () => {
    const scene = sceneOf({ mode: "dark" });
    expect(scene.theme).toMatchObject({ mode: "dark", background: "#0d1117", dimOpacity: 0.3, selectionColor: "#6cb0ff" });
    expect(nodeById(scene, "ext").style.fill).toBe(scene.theme.background);
    expect(nodeById(scene, "a").style.fill).toBe("#272d36");
    expect(scene.edges[0]!.style.color).toBe(scene.theme.edgeColor);
  });

  it("takes dimOpacity from the selected view, and from the theme without one", () => {
    const views = [
      { id: "own", match: { nodes: ["ext"] }, dimOpacity: 0.5 },
      { id: "gone", match: { nodes: ["ext"] }, dimOpacity: 0 },
      { id: "plain", match: { nodes: ["ext"] } },
    ];
    const dimIn = (theme: ArchDoc["theme"], activeViewId: string | null) =>
      compile(resolve({ ...doc(theme), views }), layoutOf(rects), viewState({ activeViewId }), { router: straightRouter })
        .theme.dimOpacity;
    expect([null, "own", "gone", "plain"].map((view) => dimIn(undefined, view))).toEqual([0.15, 0.5, 0, 0.15]);
    expect([dimIn({ mode: "dark" }, "own"), dimIn({ mode: "dark" }, "plain")]).toEqual([0.5, 0.3]);
    expect([dimIn({ dimOpacity: 0.4 }, "own"), dimIn({ dimOpacity: 0.4 }, "plain")]).toEqual([0.5, 0.4]);
  });

  it("a collapsed container is a card: lighter than the same one drawn as a group", () => {
    const fill = (collapsed: NodeId[]) => nodeById(sceneOf({ mode: "dark" }, collapsed), "g").style.fill;
    expect(fill([])).toBe("rgba(25,30,39,0.66)");
    expect(fill(["g"])).toBe("rgba(39,45,54,0.66)");
  });

  it("a node with a named color keeps all of its light colors, and only that node", () => {
    const [light, dark] = [sceneOf({}), sceneOf({ mode: "dark" })];
    expect(nodeById(dark, "named").style).toEqual(nodeById(light, "named").style);
    expect(nodeById(dark, "a").style).not.toEqual(nodeById(light, "a").style);
  });
});
