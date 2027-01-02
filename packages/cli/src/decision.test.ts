/**
 * Lines on a diamond, with the real layout and router: that is why it lives here and not in
 * `@archflow/scene`, which depends on neither.
 */
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { resolve, validate } from "@archflow/core";
import type { NodeId, Rect, Scene, SceneEdge, Side, Vec2 } from "@archflow/core";
import { layout, toLayoutOptions } from "@archflow/layout";
import { route } from "@archflow/routing";
import { compile, lintScene } from "@archflow/scene";

async function draw(source: string, collapsed: NodeId[] = []) {
  const { doc, diagnostics } = validate(parse(source));
  if (!doc || diagnostics.some((d) => d.severity === "error")) throw new Error(JSON.stringify(diagnostics));
  const model = resolve(doc);
  const view = { activeViewId: null, sessionCollapsed: new Map(collapsed.map((id): [NodeId, boolean] => [id, true])) };
  const scene = compile(model, await layout(model, toLayoutOptions(doc.defaults?.layout)), view, { router: route });
  return { scene, codes: lintScene(scene, {
    fontSize: model.theme.fontSize,
    nodePath: (id) => ["nodes", id],
    edgePath: (id) => ["edges", id],
  }).map((d) => d.code) };
}

const middle = (r: Rect, side: Side): Vec2 => ({
  x: side === "left" ? r.x : side === "right" ? r.x + r.w : r.x + r.w / 2,
  y: side === "top" ? r.y : side === "bottom" ? r.y + r.h : r.y + r.h / 2,
});
const rectOf = (scene: Scene, id: NodeId): Rect => scene.nodes.find((n) => n.id === id)!.rect;

/** The corner of `id` that a line meets. Fails if it ends anywhere else. */
function cornerOf(scene: Scene, e: SceneEdge, id: NodeId): Side {
  const [at, side] = e.from === id ? [e.points[0]!, e.sourceSide] : [e.points.at(-1)!, e.targetSide];
  const want = middle(rectOf(scene, id), side);
  expect(Math.hypot(at.x - want.x, at.y - want.y), `${e.from} -> ${e.to} at ${id}`).toBeLessThan(0.01);
  return side;
}
const corners = (scene: Scene, id: NodeId): Record<string, Side> =>
  Object.fromEntries(
    scene.edges.filter((e) => e.from === id || e.to === id).map((e) => [e.from === id ? e.to : e.from, cornerOf(scene, e, id)]),
  );

const flow = (direction: string, answers: number, more: string[] = []): string => {
  const ids = Array.from({ length: answers }, (_, i) => `r${i + 1}`);
  return [
    "version: 1",
    `defaults: {layout: {direction: ${direction}}}`,
    "nodes:",
    "  - {id: start}",
    "  - {id: q, label: Which one?, variant: decision}",
    ...ids.map((id) => `  - {id: ${id}}`),
    "edges:",
    "  - start -> q",
    ...ids.map((id) => `  - "q -> ${id} | ${id.toUpperCase()}"`),
    ...more.map((e) => `  - ${e}`),
  ].join("\n");
};

describe.each(["RIGHT", "DOWN"])("lines of a decision, direction %s", (direction) => {
  const entry = direction === "RIGHT" ? "left" : "top";

  it.each([1, 2, 3])("%i answers: a corner for each, none of them that of the incoming line", async (answers) => {
    const { scene, codes } = await draw(flow(direction, answers));
    const used = corners(scene, "q");
    expect(used.start).toBe(entry);
    expect(new Set(Object.values(used)).size).toBe(answers + 1);
    expect(codes.filter((c) => c !== "W405")).toEqual([]);
  });

  it.each([4, 6])("%i answers share corners, and leave the incoming line its own", async (answers) => {
    const { start, ...out } = corners((await draw(flow(direction, answers))).scene, "q");
    expect(Object.values(out)).not.toContain(start);
    expect(new Set(Object.values(out)).size).toBe(3);
  });

  it("a loop back into the question keeps clear of the answers", async () => {
    const { scene } = await draw(flow(direction, 2, ["r2 -> start"]));
    expect(new Set(Object.values(corners(scene, "q"))).size).toBe(3);
  });
});

describe("lines of a decision", () => {
  it("honors `fromSide` and gives the other answer another corner", async () => {
    const source = flow("RIGHT", 2).replace('"q -> r1 | R1"', "{from: q, to: r1, fromSide: bottom}");
    const used = corners((await draw(source)).scene, "q");
    expect(used.r1).toBe("bottom");
    expect(used.r2).not.toBe("bottom");
  });

  it.each(["straight", "bezier"])("%s lines meet corners too", async (routing) => {
    const source = flow("RIGHT", 3).replace("defaults: {", `defaults: {edge: {routing: ${routing}}, `);
    expect(new Set(Object.values(corners((await draw(source)).scene, "q"))).size).toBe(4);
  });

  it("a line with waypoints meets a corner", async () => {
    const source = flow("RIGHT", 1).replace('"q -> r1 | R1"', "{from: q, to: r1, waypoints: [[500, 400]]}");
    corners((await draw(source)).scene, "q");
  });

  it("nodes placed by hand: each answer takes the corner on its side", async () => {
    const { scene } = await draw(`
version: 1
nodes:
  - {id: q, label: Paid?, variant: decision, position: [300, 300]}
  - {id: up, position: [318, 50]}
  - {id: down, position: [318, 600]}
  - {id: west, position: [0, 314]}
  - {id: east, position: [700, 314]}
edges: [q -> up, q -> down, west -> q, q -> east]
`);
    expect(corners(scene, "q")).toEqual({ up: "top", down: "bottom", west: "left", east: "right" });
    for (const e of scene.edges) expect(e.points).toHaveLength(2);
  });

  it("incoming lines of one look share a trunk that ends at the corner", async () => {
    const { scene } = await draw(`
version: 1
nodes: [{id: a}, {id: b}, {id: c}, {id: q, variant: decision}, {id: yes}, {id: no}]
edges: [a -> q, b -> q, c -> q, q -> yes, q -> no]
`);
    const { b, c, yes, no } = corners(scene, "q");
    expect(b).toBe(c);
    expect(new Set([b, yes, no]).size).toBe(3);
  });

  it("works across containers, and a collapsed container is attached to as before", async () => {
    const source = `
version: 1
nodes:
  - {id: shop, children: [{id: q, variant: decision}, {id: yes}]}
  - {id: depot, children: [{id: no}]}
edges: [q -> yes, q -> no]
`;
    expect(new Set(Object.values(corners((await draw(source)).scene, "q"))).size).toBe(2);
    const collapsed = (await draw(source, ["shop"])).scene;
    expect(collapsed.edges.filter((e) => !e.hidden).map((e) => e.from)).toEqual(["shop"]);
  });
});
