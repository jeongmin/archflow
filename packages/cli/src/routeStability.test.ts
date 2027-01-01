/**
 * `others: dim` and `others: hide` must give every drawn edge the same path. Checked with the real
 * layout and router, which is why it lives here: `@archflow/scene` depends on neither.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { resolve, validate } from "@archflow/core";
import type { LayoutResult, NodeId, ResolvedModel, Scene, SceneEdge, ViewState } from "@archflow/core";
import { layout, toLayoutOptions } from "@archflow/layout";
import { route } from "@archflow/routing";
import { compile } from "@archflow/scene";

async function load(source: string): Promise<{ model: ResolvedModel; lay: LayoutResult }> {
  const { doc, diagnostics } = validate(parse(source));
  if (!doc || diagnostics.some((d) => d.severity === "error")) throw new Error(JSON.stringify(diagnostics));
  const model = resolve(doc);
  return { model, lay: await layout(model, toLayoutOptions(doc.defaults?.layout)) };
}

const documents = ["fixtures", "examples"].flatMap((dir) => {
  const base = new URL(`../../../${dir}/`, import.meta.url);
  return readdirSync(base)
    .filter((f) => f.endsWith(".arch.yaml"))
    .map((f) => ({ name: `${dir}/${f}`, source: readFileSync(new URL(f, base), "utf8") }));
});

type State = Partial<Pick<ViewState, "sessionCollapsed" | "hidden">>;

/** As is, each container collapsed, all of them collapsed, each node hidden by hand. */
function structureStates(model: ResolvedModel): State[] {
  const nodes = [...model.nodes.values()];
  const containers = nodes.filter((n) => n.isContainer).map((n) => n.id);
  return [
    {},
    ...containers.map((id) => ({ sessionCollapsed: new Map([[id, true]]) })),
    { sessionCollapsed: new Map(containers.map((id): [NodeId, boolean] => [id, true])) },
    ...nodes.map((n) => ({ hidden: new Set([n.id]) })),
  ];
}

const key = (e: SceneEdge): string => `${e.from} ${e.to} ${e.kind}`;
const geometry = (e: SceneEdge) => ({
  points: e.points,
  svgPath: e.svgPath,
  sourceSide: e.sourceSide,
  targetSide: e.targetSide,
  labelAnchor: e.labelAnchor,
});

/** Compiles one view both ways, checks every edge drawn under hide and returns how many there were. */
function compareDimHide(model: ResolvedModel, lay: LayoutResult, activeViewId: string, state: State, at: string): number {
  const scene = (othersOverride: "dim" | "hide"): Scene =>
    compile(model, lay, { activeViewId, sessionCollapsed: new Map(), ...state, othersOverride }, { router: route });
  const dim = scene("dim").edges;
  const hide = scene("hide").edges;
  // Hide draws exactly what dim draws in full strength.
  expect(hide.map(key).sort(), at).toEqual(dim.filter((e) => !e.dimmed).map(key).sort());
  for (const e of hide) {
    const twin = dim.find((d) => key(d) === key(e))!;
    expect(geometry(e), `${at} ${key(e)}`).toEqual(geometry(twin));
  }
  return hide.length;
}

describe("others: hide keeps the dim routes", () => {
  it("every view of every fixture and example, also with collapsed and hand-hidden nodes", async () => {
    let compared = 0;
    for (const { name, source } of documents) {
      const { model, lay } = await load(source);
      for (const view of model.views) {
        for (const state of structureStates(model)) {
          const at = `${name} ${view.id} collapsed=[${[...(state.sessionCollapsed?.keys() ?? [])]}] hidden=[${[...(state.hidden ?? [])]}]`;
          compared += compareDimHide(model, lay, view.id, state, at);
        }
      }
    }
    expect(compared).toBeGreaterThan(0);
  }, 60_000);

  it("shop.en, view async: order -> queue goes around the place of the hidden payment container", async () => {
    const { model, lay } = await load(documents.find((d) => d.name === "examples/shop.en.arch.yaml")!.source);
    const edge = (othersOverride: "dim" | "hide"): SceneEdge =>
      compile(model, lay, { activeViewId: "async", sessionCollapsed: new Map(), othersOverride }, { router: route })
        .edges.find((e) => e.from === "order" && e.to === "queue")!;
    const hide = edge("hide");
    expect(geometry(hide)).toEqual(geometry(edge("dim")));
    // Down to y=590 first, then right. Treating hidden nodes as absent would bend it halfway, at y=412.5.
    expect(hide.points[1]!.y).toBe(590);
    expect(hide.labelAnchor!.x).toBeCloseTo(706.7, 1);
    expect(hide.labelAnchor!.y).toBeCloseTo(541.8, 1);
  });

  it("a fan-in bundle listed after an unfocused edge lands on the right edges", async () => {
    const { model, lay } = await load(`
version: 1
kinds: {req: {}}
nodes:
  - {id: noise, position: {x: 900, y: 0}}
  - {id: a, position: {x: 0, y: 0}}
  - {id: b, position: {x: 250, y: 0}}
  - {id: c, position: {x: 500, y: 0}}
  - {id: hub, position: {x: 250, y: 300}}
edges:
  - "noise -> hub : req"
  - "a -> hub : req"
  - "b -> hub : req"
  - "c -> hub : req"
views:
  - {id: v, match: {nodes: [a, b, c, hub]}}
`);
    expect(compareDimHide(model, lay, "v", {}, "bundle")).toBe(3);
    const hide = compile(model, lay, { activeViewId: "v", sessionCollapsed: new Map(), othersOverride: "hide" }, { router: route });
    // Guards the premise: without a shared trunk this case would not exercise bundling.
    expect(new Set(hide.edges.map((e) => JSON.stringify(e.points.slice(-2)))).size).toBe(1);
  });
});
