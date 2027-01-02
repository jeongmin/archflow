import { describe, it, expect } from "vitest";
import { resolve } from "@archflow/core";
import type { ArchDoc, LayoutResult, Rect, RouteFn, Side, SideHint, Vec2 } from "@archflow/core";
import { bundleFanIn as bundle, BUNDLE_JUNCTION_MAX, type BundleCandidate, type BundleLabels } from "./bundle.js";
import { compile } from "./compile.js";

const R = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

function sideMid(r: Rect, side: Side): Vec2 {
  switch (side) {
    case "top":
      return { x: r.x + r.w / 2, y: r.y };
    case "bottom":
      return { x: r.x + r.w / 2, y: r.y + r.h };
    case "left":
      return { x: r.x, y: r.y + r.h / 2 };
    case "right":
      return { x: r.x + r.w, y: r.y + r.h / 2 };
  }
}

/**
 * A test orthogonal router: handles only placements where the start box is above the destination. It
 * goes down from the start side (bottom if auto), bends at the middle height and enters the target
 * side (top if auto) vertically. The label anchor is the midpoint of the middle horizontal segment.
 */
const zRouter: RouteFn = (input) => {
  const ss: Side = input.sourceSideHint === "auto" ? "bottom" : input.sourceSideHint;
  const ts: Side = input.targetSideHint === "auto" ? "top" : input.targetSideHint;
  const s = sideMid(input.source, ss);
  const t = sideMid(input.target, ts);
  const midY = (s.y + t.y) / 2;
  const points = [s, { x: s.x, y: midY }, { x: t.x, y: midY }, t];
  return {
    points,
    svgPath: "M" + points.map((p) => `${p.x} ${p.y}`).join("L"),
    sourceSide: ss,
    targetSide: ts,
    labelAnchor: { x: (s.x + t.x) / 2, y: midY },
  };
};

const A = R(0, 0, 100, 40);
const B = R(200, 0, 100, 40);
const T = R(100, 200, 100, 40);

function cand(edge: number, source: Rect, extra: Partial<BundleCandidate> = {}): BundleCandidate {
  const sourceSideHint: SideHint = "auto";
  return {
    edge,
    groupKey: "T",
    source,
    target: T,
    sourceSideHint,
    route: zRouter({ source, target: T, sourceSideHint, targetSideHint: "auto", routing: "orthogonal", obstacles: [] }),
    obstacles: [],
    ...extra,
  };
}

/** Initial paths of the candidates (the picture before bundling). */
const pathsOf = (cs: readonly BundleCandidate[]): Vec2[][] => cs.map((c) => [...c.route.points]);

const NO_LABELS: BundleLabels = { text: () => null, hasPlace: () => true };
const bundleFanIn = (cs: readonly BundleCandidate[], router: RouteFn, paths: (readonly Vec2[])[], labels = NO_LABELS) =>
  bundle(cs, router, paths, labels);

describe("bundleFanIn: bundling incoming lines", () => {
  it("gathers two lines coming from the same side at one junction and sends them in on one trunk", () => {
    const cs = [cand(0, A), cand(1, B)];
    const out = bundleFanIn(cs, zRouter, pathsOf(cs));
    expect(out.size).toBe(2);
    const t = { x: 150, y: 200 };
    const j = { x: 150, y: 200 - BUNDLE_JUNCTION_MAX };
    for (const r of out.values()) {
      // The trunk (J → T) has the same coordinates for both lines, so they overlap as one line.
      expect(r.points.slice(-2)).toEqual([j, t]);
      expect(r.targetSide).toBe("top");
    }
  });

  it("the label anchor goes on the branch (start → junction), not on the trunk", () => {
    const cs = [cand(0, A), cand(1, B)];
    const out = bundleFanIn(cs, zRouter, pathsOf(cs));
    // Height of the branch's middle horizontal segment = (start bottom side 40 + junction 168) / 2
    for (const r of out.values()) expect(r.labelAnchor?.y).toBe((40 + 168) / 2);
  });

  it("does not bundle when the bundle keys differ or there is only one line", () => {
    const diff = [cand(0, A), cand(1, B, { groupKey: "other" })];
    expect(bundleFanIn(diff, zRouter, pathsOf(diff)).size).toBe(0);
    const one = [cand(0, A)];
    expect(bundleFanIn(one, zRouter, pathsOf(one)).size).toBe(0);
  });

  it("a line whose branch crosses another box drops out, and a single remaining line is not bundled", () => {
    // B's branch comes down at x=250: put a box there.
    const cs = [cand(0, A), cand(1, B, { obstacles: [R(230, 60, 40, 20)] })];
    expect(bundleFanIn(cs, zRouter, pathsOf(cs)).size).toBe(0);
  });

  it("a line whose branch overlaps another line on the same straight line drops out", () => {
    const cs = [cand(0, A), cand(1, B)];
    // A third line running over x=50, where A's branch comes down.
    const paths = [...pathsOf(cs), [{ x: 50, y: 50 }, { x: 50, y: 90 }]];
    expect(bundleFanIn(cs, zRouter, paths).size).toBe(0);
  });

  it("discards the bundle if the bundled picture crosses other lines more", () => {
    // The initial paths do not pass y=80: only the bundled branch crosses the horizontal line at y=80.
    const cs = [cand(0, A), cand(1, B)];
    const before = [
      [{ x: -10, y: 20 }, { x: -20, y: 20 }],
      [{ x: 310, y: 20 }, { x: 320, y: 20 }],
    ];
    const crossing = [{ x: -30, y: 80 }, { x: 330, y: 80 }];
    expect(bundleFanIn(cs, zRouter, [...before, crossing]).size).toBe(0);
    // Without that line they are bundled (confirms it was not blocked for a reason other than the guard).
    expect(bundleFanIn(cs, zRouter, before).size).toBe(2);
  });

  it("leaves by a less bent side when the facing sides bend several times", () => {
    // A router that makes a staircase from the bottom side (6 points): the other side goes straight
    // (3 points).
    const stairs: RouteFn = (input) => {
      const j = { x: input.target.x, y: input.target.y };
      const ss: Side = input.sourceSideHint === "auto" ? "bottom" : input.sourceSideHint;
      const s = sideMid(input.source, ss);
      const points =
        ss === "bottom"
          ? [s, { x: s.x, y: 60 }, { x: s.x + 10, y: 60 }, { x: s.x + 10, y: 80 }, { x: j.x, y: 80 }, j]
          : [s, { x: j.x, y: s.y }, j];
      return { points, svgPath: "", sourceSide: ss, targetSide: "top" };
    };
    const cs = [cand(0, A), cand(1, B)];
    const out = bundleFanIn(cs, stairs, pathsOf(cs));
    expect(out.get(0)!.sourceSide).toBe("right");
    expect(out.get(1)!.sourceSide).toBe("left");
  });

  it("applies accepted bundles to paths", () => {
    const cs = [cand(0, A), cand(1, B)];
    const paths = pathsOf(cs);
    const out = bundleFanIn(cs, zRouter, paths);
    expect(paths[0]).toEqual(out.get(0)!.points);
    expect(paths[1]).toEqual(out.get(1)!.points);
  });
});

describe("bundleFanIn: labels keep a place of their own", () => {
  const C = R(400, 0, 100, 40);
  /** Lines 0, 1, ... say `texts`, and those in `roomless` have no free place on their branch. */
  const bundledOf = (texts: (string | null)[], roomless: number[]): number[] => {
    const cs = [A, B, C].slice(0, texts.length).map((r, i) => cand(i, r));
    const labels: BundleLabels = { text: (e) => texts[e]!, hasPlace: (e) => !roomless.includes(e) };
    return [...bundleFanIn(cs, zRouter, pathsOf(cs), labels).keys()].sort();
  };

  it("bundles lines that say different things if each label has its own place", () => {
    expect(bundledOf(["x", "y"], [])).toEqual([0, 1]);
  });

  it("leaves out the line whose label would end up on the trunk, and bundles the rest", () => {
    expect(bundledOf(["x", "y"], [1])).toEqual([]);
    expect(bundledOf(["x", null, "y"], [2])).toEqual([0, 1]);
    // Nothing tells whether a label on the trunk is for the line without one as well.
    expect(bundledOf(["x", null], [0])).toEqual([]);
  });

  it("does not ask for room where all lines say the same, or nothing", () => {
    expect(bundledOf(["x", "x"], [0, 1])).toEqual([0, 1]);
    expect(bundledOf([null, null], [0, 1])).toEqual([0, 1]);
  });

  it("asks again when a line has dropped out: what is shared has changed", () => {
    const asked: number[][] = [];
    const cs = [cand(0, A), cand(1, B), cand(2, C)];
    bundleFanIn(cs, zRouter, pathsOf(cs), {
      text: (e) => ["x", "y", "z"][e]!,
      hasPlace: (e, drawn) => {
        asked.push([...drawn.keys()]);
        return e !== 2;
      },
    });
    expect(asked[0]).toEqual([0, 1, 2]);
    expect(asked[asked.length - 1]).toEqual([0, 1]);
  });
});

describe("compile: bundling wiring", () => {
  const layout: LayoutResult = {
    rects: new Map([
      ["a", A],
      ["b", B],
      ["t", T],
    ]),
    contentBounds: R(0, 0, 300, 240),
    autoPositioned: [],
  };
  const view = { activeViewId: null, sessionCollapsed: new Map() };
  const docOf = (extra: Partial<ArchDoc> = {}, edges: ArchDoc["edges"] = [{ from: "a", to: "t" }, { from: "b", to: "t" }]): ArchDoc => ({
    version: 1,
    nodes: [{ id: "a" }, { id: "b" }, { id: "t" }],
    edges,
    ...extra,
  });
  // The test router already brings the two lines in vertically from just above the entry point
  // (y=120): bundling moves the bend to the junction (y = 200 - BUNDLE_JUNCTION_MAX).
  const J = { x: 150, y: 200 - BUNDLE_JUNCTION_MAX };
  const bundled = (doc: ArchDoc) =>
    compile(resolve(doc), layout, view, { router: zRouter }).edges.map((e) => {
      const p = e.points[e.points.length - 2]!;
      return p.x === J.x && p.y === J.y;
    });

  it("is on by default", () => {
    expect(bundled(docOf())).toEqual([true, true]);
  });

  it("does not bundle with defaults.edge.bundle: false", () => {
    expect(bundled(docOf({ defaults: { edge: { bundle: false } } }))).toEqual([false, false]);
  });

  it("does not bundle a line whose label only fits on the trunk", () => {
    // Two walls beside the branches, which come down at x=50 and x=250.
    const rects = new Map([...layout.rects, ["left", R(-600, 50, 640, 300)], ["right", R(260, 50, 640, 300)]]);
    const bundledSaying = (a: string, b: string) => {
      const doc = docOf({ nodes: ["a", "b", "t", "left", "right"].map((id) => ({ id })) }, [
        { from: "a", to: "t", label: a },
        { from: "b", to: "t", label: b },
      ]);
      const { edges } = compile(resolve(doc), { ...layout, rects }, view, { router: zRouter });
      return edges.map((e) => e.points[e.points.length - 2]!.y === J.y);
    };
    expect(bundledSaying("read", "write")).toEqual([true, true]);
    const long = "a label that is longer than the gap";
    expect(bundledSaying(long, "write")).toEqual([false, false]);
    expect(bundledSaying(long, long)).toEqual([true, true]);
  });

  it("does not bundle lines of different kinds", () => {
    const doc = docOf({ kinds: { call: {}, data: { color: "#16a34a" } } }, [
      { from: "a", to: "t", kind: "call" },
      { from: "b", to: "t", kind: "data" },
    ]);
    expect(bundled(doc)).toEqual([false, false]);
  });

  it("does not bundle lines with an arrowhead at the start as well", () => {
    const both = { style: { arrowStart: "arrow" } } as const;
    expect(bundled(docOf({}, [{ from: "a", to: "t", ...both }, { from: "b", to: "t", ...both }]))).toEqual([false, false]);
  });
});
