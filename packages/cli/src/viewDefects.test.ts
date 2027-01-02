/** When a defect of the default view counts as one that the whole document has too, per code. */
import { describe, expect, it } from "vitest";
import { DEFAULT_THEME } from "@archflow/core";
import type { Rect, ResolvedModel, Scene, SceneEdge, SceneNode, Vec2 } from "@archflow/core";
import { lintScene } from "@archflow/scene";
import { defectsOnlyIn } from "./viewDefects.js";

const node = (id: string, rect: Rect, more: Partial<SceneNode> = {}): SceneNode => ({
  id, parentId: null, rect, label: "", isContainer: false, collapsed: false, hidden: false, style: {}, ...more,
}) as unknown as SceneNode;

const style = { width: 1.5, color: "#111111" };
/** `sources` are the edges of the document it stands for; they name the path. */
const edge = (sources: string[], from: string, to: string, points: Vec2[], label?: string): SceneEdge => ({
  id: sources[0], sources, mergedCount: sources.length, from, to, points, style, hidden: false,
  ...(label === undefined ? {} : { label, labelAnchor: points[0] }),
}) as unknown as SceneEdge;

const at = (x: number, y: number, w = 40, h = 40): Rect => ({ x, y, w, h });
const across = (y: number): Vec2[] => [{ x: 0, y }, { x: 1000, y }];
const down = (x: number): Vec2[] => [{ x, y: 0 }, { x, y: 1000 }];

const scene = (nodes: SceneNode[], edges: SceneEdge[]): Scene =>
  ({ nodes, edges, theme: DEFAULT_THEME, bounds: at(0, 0) }) as unknown as Scene;

/** The document has the edges e0 to e5. `labelled` are those with a label. */
function onlyIn(view: Scene, whole: Scene, labelled: string[] = []) {
  const ids = ["e0", "e1", "e2", "e3", "e4", "e5"];
  const model = {
    nodes: new Map(), theme: DEFAULT_THEME, edges: ids.map((id) => ({ id, style, ...(labelled.includes(id) ? { label: "x" } : {}) })),
  } as unknown as ResolvedModel;
  const ctx = {
    nodePath: (id: string) => ["nodes", id], edgePath: (id: string) => ["edges", ids.indexOf(id)], fontSize: 13, model,
  };
  // W405 is on every line here and has its own test.
  return defectsOnlyIn(view, whole, lintScene(whole, ctx), ctx);
}
const codes = (view: Scene, whole: Scene) =>
  onlyIn(view, whole, ["e0", "e1", "e2", "e3", "e4", "e5"]).map((d) => d.code);

describe("two things in each other's way", () => {
  it("W403: the same two edges that cross under other names are not new, another pair is", () => {
    const whole = scene([], [edge(["e0"], "a", "b", across(100)), edge(["e1"], "c", "d", down(100)), edge(["e2"], "c", "f", down(-50))]);
    const lifted = scene([], [edge(["e0"], "a", "card", across(100)), edge(["e1", "e2"], "c", "card", down(300))]);
    expect(codes(lifted, whole)).toEqual([]);
    const other = scene([], [edge(["e0"], "a", "card", across(100)), edge(["e2"], "c", "card", down(300))]);
    expect(codes(other, whole)).toEqual(["W403"]);
  });

  it("W403: a new pair is found behind the end of a shortened list, and the count is that of the view", () => {
    // Twelve crossings, and then the one that is new; both messages end in "and N more".
    const many = Array.from({ length: 12 }, (_, i) => edge([`x${i}`], `x${i}`, "t", down(10 + i * 10)));
    const last = (x: number) => edge(["e1"], "c", "d", down(x));
    const whole = scene([], [edge(["e0"], "a", "b", across(100)), ...many, last(-50)]);
    const view = scene([], [edge(["e0"], "a", "b", across(100)), ...many, last(500)]);
    const found = onlyIn(view, whole, ["e0", "e1"]).filter((d) => d.code === "W403");
    expect(found.map((d) => d.message.slice(0, 17))).toEqual(["13 edge crossings"]);
  });

  it("W402: another box on the line is new, fewer boxes are not", () => {
    const line = [edge(["e0"], "a", "b", across(20))];
    const [x, y, far] = [node("x", at(100, 0)), node("y", at(200, 0)), node("y", at(200, 500))];
    expect(codes(scene([x], line), scene([x, y], line))).toEqual([]);
    expect(codes(scene([x, y], line), scene([x, far], line))).toEqual(["W402"]);
  });

  it("W404: a label on a box and a label on a label are told apart", () => {
    const box = node("x", at(0, 90));
    const off = node("x", at(0, 800));
    const two = [edge(["e0"], "a", "b", across(100), "one"), edge(["e1"], "c", "d", across(105), "two")];
    const labels = (view: Scene, whole: Scene) =>
      onlyIn(view, whole).filter((d) => d.code === "W404").map((d) => d.message.replace(/ overlaps (node|edge label).*/, " $1"));
    expect(labels(scene([box], two), scene([box], two))).toEqual([]);
    expect(labels(scene([box], two), scene([off], two))).toEqual(['Edge label "one" node', 'Edge label "two" node']);
    // The box is known, from a longer list; the other label is new.
    const apart = [two[0]!, edge(["e1"], "c", "d", across(600), "two")];
    const tall = [node("x", at(0, 90, 40, 600)), node("z", at(0, 90, 40, 600))];
    expect(labels(scene([box], two), scene(tall, apart))).toEqual(['Edge label "two" edge label']);
  });

  it("W407: an overlap with another box is new", () => {
    const [a, b, c] = [node("a", at(0, 0)), node("b", at(20, 0)), node("c", at(20, 20))];
    expect(codes(scene([a, c], []), scene([a, b, c], []))).toEqual([]);
    expect(codes(scene([a, b, c], []), scene([a, b], []))).toEqual(["W407"]);
  });

  it("W409: whose label is struck counts", () => {
    const labelOn = (one: string | undefined, two: string | undefined) => scene([], [
      edge(["e0"], "a", "b", across(100), one),
      // Starts on the other line, so each label is on the other line too.
      edge(["e1"], "c", "d", [{ x: 0, y: 100 }, { x: 0, y: 900 }], two),
    ]);
    expect(codes(labelOn("one", undefined), labelOn("one", "two")).filter((c) => c === "W409")).toEqual([]);
    expect(codes(labelOn("one", "two"), labelOn(undefined, "two")).filter((c) => c === "W409")).toEqual(["W409"]);
  });

  it("W404, W409: another container whose title is in the way is new", () => {
    const titled = (id: string, x: number) =>
      node(id, at(x, 0, 300, 300), { label: "Storage", isContainer: true, header: { show: true, place: "inside", align: "start" } });
    const [one, two] = [titled("g", 0), titled("h", 400)];
    const through = edge(["e0"], "a", "b", across(14));
    expect(codes(scene([one], [through]), scene([one, two], [through]))).toEqual([]);
    expect(codes(scene([one, two], [through]), scene([one], [through]))).toEqual(["W409"]);
    const label = edge(["e0"], "a", "b", down(450), "reads");
    const on = (x: number) => ({ ...label, labelAnchor: { x, y: 14 } });
    expect(codes(scene([one, two], [on(30)]), scene([one, two], [on(30)]))).toEqual([]);
    expect(codes(scene([one, two], [on(30)]), scene([one, two], [on(200)]))).toEqual(["W404"]);
  });

  it("W412: whose label is unclear counts, and next to what", () => {
    const own = (to: string) => ({ ...edge(["e0"], "a", to, across(100), "one"), labelAnchor: { x: 300, y: 100 } });
    const beside = (id: string, y: number) => edge([id], id, "d", across(y), undefined);
    const whole = scene([], [own("b"), beside("e1", 110), beside("e2", 400)]);
    expect(codes(scene([], [own("card"), beside("e1", 90)]), whole)).toEqual([]);
    expect(codes(scene([], [own("b"), beside("e1", 300), beside("e2", 110)]), whole)).toEqual(["W412"]);
  });

  it("W410: the same two edges on top of each other are not new, also in the other order", () => {
    const [e0, e1, e2] = [edge(["e0"], "a", "b", across(100)), edge(["e1"], "c", "d", across(100)), edge(["e2"], "e", "f", across(100))];
    expect(codes(scene([], [e1, edge(["e0"], "a", "card", across(100))]), scene([], [e0, e1]))).toEqual([]);
    expect(codes(scene([], [e0, e2]), scene([], [e0, e1]))).toEqual(["W410"]);
  });
});

describe("one place in the document", () => {
  it("W405: an edge the whole document does not draw is new, a lifted or a merged one is not", () => {
    const whole = scene([], [edge(["e0"], "a", "b", across(0))]);
    const view = scene([], [
      edge(["e0"], "a", "card", across(0)), edge(["e1"], "c", "d", across(50)), edge(["e2", "e3"], "c", "card", across(90)),
    ]);
    expect(onlyIn(view, whole, ["e2", "e3"]).map((d) => [d.code, d.path])).toEqual([["W405", ["edges", 1]]]);
  });

  it("W406: said once when both have too many boxes", () => {
    const boxes = (n: number) => scene(Array.from({ length: n }, (_, i) => node(`n${i}`, at(i * 50, 0))), []);
    expect(codes(boxes(14), boxes(13))).toEqual([]);
    expect(codes(boxes(13), boxes(12))).toEqual(["W406"]);
  });
});
