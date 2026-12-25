/**
 * A box widened by its label keeps its width when an editor gesture pins it.
 *
 * The defect: `resolve` widens only nodes without `position`, so pinning narrowed a 200px box to 160px
 * and squeezed its label. The gestures here go through the real planners and `dispatch`.
 */
import { describe, expect, it } from "vitest";
import type { NodeDef, NodeId } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { contentOffset, resolveOptions } from "@archflow/layout";
import { planDuplicate } from "../components/duplicate.js";
import { planFreeMove } from "../components/freeMove.js";
import { planLayoutMode } from "../components/layoutMode.js";
import { planUnbake } from "../components/unbake.js";
import { createEditorStore, type EditorStore } from "./editorStore.js";

const LONG = "Payment Authorization Service";
const SOURCE = `version: 1
nodes:
  - id: box
    label: Box
    layout: {mode: row}
    children:
      - {id: a, label: ${LONG}}
      - {id: b, label: Short}
  - {id: c, label: ${LONG}}
  - {id: d, label: Short}
edges:
  - "c -> d"
`;

async function storeOf(source = SOURCE): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
  await store.load(source);
  return store;
}
const rect = (s: EditorStore, id: NodeId) => s.getState().scene!.nodes.find((n) => n.id === id)!.rect;
const def = (s: EditorStore, id: NodeId): Readonly<NodeDef> => s.getState().model!.nodes.get(id)!.def;
const env = (s: EditorStore) => {
  const { model, scene, writableNodes: writable } = s.getState();
  return { model, scene, writable, toRelativeIn: s.toRelativePositionIn.bind(s) };
};
async function run(s: EditorStore, plan: { ok: boolean; ops?: unknown }): Promise<void> {
  if (!plan.ok) throw new Error(JSON.stringify(plan));
  expect(await s.dispatch(plan.ops as Parameters<EditorStore["dispatch"]>[0])).toBe(true);
}
async function drag(s: EditorStore, id: NodeId): Promise<void> {
  const r = rect(s, id);
  await run(s, planFreeMove({ ...env(s), nodeId: id, absolute: { x: r.x + 20, y: r.y + 20 } }));
}

describe("pinning a widened box", () => {
  it("premise: the label widens the box", async () => {
    const s = await storeOf();
    expect(rect(s, "c").w).toBeGreaterThan(160);
    expect(rect(s, "a").w).toBeGreaterThan(160);
  });

  it("dragging it keeps the width", async () => {
    const s = await storeOf();
    const before = rect(s, "c");
    await drag(s, "c");
    expect(rect(s, "c")).toEqual({ ...before, x: before.x + 20, y: before.y + 20 });
    expect(def(s, "c").size).toEqual({ w: before.w, h: before.h });
  });

  it("dragging a neighbor keeps it exactly where and as wide as it was", async () => {
    const s = await storeOf();
    const before = rect(s, "c");
    await drag(s, "d");
    expect(rect(s, "c")).toEqual(before);
  });

  it("switching the container from row to free keeps every child in place", async () => {
    const s = await storeOf();
    const before = [rect(s, "a"), rect(s, "b")];
    const opts = resolveOptions({});
    await run(s, planLayoutMode({
      ...env(s), targets: [{ kind: "node", id: "box" }], target: "free",
      contentOffsetOf: (d) => contentOffset(d, opts),
    }) as { ok: boolean });
    expect([rect(s, "a"), rect(s, "b")]).toEqual(before);
  });

  it("writes no size for a box the label did not widen", async () => {
    const s = await storeOf();
    await drag(s, "d");
    expect(def(s, "d").position).toBeDefined();
    expect(def(s, "d").size).toBeUndefined();
  });

  it("undo and redo carry the width along", async () => {
    const s = await storeOf();
    const w = rect(s, "c").w;
    await drag(s, "c");
    await s.undo();
    expect(s.getState().source).toBe(SOURCE);
    await s.redo();
    expect(rect(s, "c").w).toBe(w);
  });

  it("back to auto layout leaves the source byte-identical", async () => {
    const s = await storeOf();
    await drag(s, "c");
    for (const id of ["c", "d", "box"]) await run(s, planUnbake({ model: s.getState().model, nodeId: id, scope: "self" }));
    expect(s.getState().source).toBe(SOURCE);
  });

  it("does not touch a size the user chose, neither on pinning nor on clearing", async () => {
    const s = await storeOf(SOURCE.replace(`{id: c, label: ${LONG}}`, `{id: c, label: ${LONG}, size: {w: 120, h: 60}}`));
    await drag(s, "c");
    expect(def(s, "c").size).toEqual({ w: 120, h: 60 });
    await run(s, planUnbake({ model: s.getState().model, nodeId: "c", scope: "self" }));
    expect(def(s, "c").size).toEqual({ w: 120, h: 60 });
  });

  it("a size in the same op list wins", async () => {
    const s = await storeOf();
    await s.dispatch([
      { op: "node.set", id: "c", field: "size", value: { w: 300, h: 90 } },
      { op: "node.set", id: "c", field: "position", value: { x: 0, y: 0 } },
    ]);
    expect(def(s, "c").size).toEqual({ w: 300, h: 90 });
  });

  it("a copy is as wide as its original", async () => {
    const s = await storeOf();
    const plan = planDuplicate({ ...env(s), targets: [{ kind: "node", id: "c" }] });
    await s.dispatch([...plan.ops]);
    expect(rect(s, plan.ids[0]!).w).toBe(rect(s, "c").w);
  });

  it("resolving a conflict with \"positions only\" keeps the width", async () => {
    const s = await storeOf();
    const w = rect(s, "c").w;
    await drag(s, "c");
    await s.externalChange(SOURCE.replace("label: Box", "label: Boxes"));
    await s.resolveConflict("coords");
    expect(def(s, "c").position).toBeDefined();
    expect(rect(s, "c").w).toBe(w);
  });
});
