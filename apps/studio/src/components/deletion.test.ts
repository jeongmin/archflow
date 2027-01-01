/**
 * Deletion planner: backlog #54.
 *
 * **Acceptance is not judged by store diagnostics.** As investigation showed, `dispatch` (until this
 * commit) did not revalidate the document, so missing a cascade left the diagnostics panel clean. Two
 * oracles are used here: (1) **revalidate the resulting source** for 0 errors, (2) semantic equality of
 * core and io (`hashValue`).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { hashValue, validate, type ResolvedModel, type Scene } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import { describeDeletion, planDeletion, planEdgeDeletion, planNodeDeletion } from "./deletion.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(source = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", source));
  await store.load(source);
  return store;
}
const modelOf = (s: EditorStore): ResolvedModel => s.getState().model!;
const sceneOf = (s: EditorStore): Scene => s.getState().scene!;
/** Validates the committed source **again**: the only trustworthy oracle. */
const reErrors = (s: EditorStore) =>
  validate(parseDocument(s.getState().source).data).diagnostics.filter((d) => d.severity === "error");

describe("planNodeDeletion: cascade", () => {
  it("cleans up descendants, incident edges and view references in one op list when a container is deleted", async () => {
    const store = await loaded();
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "svcs" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    // 4 children of svcs + itself
    expect(plan.removedNodes).toContain("svcs");
    expect(plan.removedNodes.length).toBe(5);
    // Edges pointing at svcs + edges pointing at children
    expect(plan.removedEdges.length).toBeGreaterThan(0);
    // The `overview` view's collapse contains svcs
    expect(plan.rewrittenViews).toContain("overview");
    // The last op must be node.remove (edges and views first)
    expect(plan.ops[plan.ops.length - 1]).toEqual({ op: "node.remove", id: "svcs" });

    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().model!.nodes.has("svcs")).toBe(false);
  });

  it("leaves invalid source if the cascade is skipped, which is what this planner prevents", async () => {
    const store = await loaded();
    await store.dispatch({ op: "node.remove", id: "svcs" });
    const errs = reErrors(store);
    expect(errs.some((d) => d.code === "E201")).toBe(true);
    expect(errs.some((d) => d.code === "E205")).toBe(true);
  });

  it("restores **down to the bytes** with one undo: the op list is one entry", async () => {
    const store = await loaded();
    const before = hashValue(store.getState().doc);
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "svcs" });
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    expect(hashValue(store.getState().doc)).not.toBe(before);
    await store.undo();
    expect(hashValue(store.getState().doc)).toBe(before);
    /**
     * **The bytes are restored too** (#74). The revived subtree used to be reserialized and differ from the
     * original, and this test pinned that loss with `not.toBe`. Now that patch undo restores the source
     * text from just before the edit, deleting and reviving a container and all its descendants gives the
     * original text.
     */
    expect(store.getState().source).toBe(fixture);
    expect(reErrors(store)).toEqual([]);
  });

  it("touches only its own edges when deleting a leaf", async () => {
    const store = await loaded();
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "rds" });
    if (!plan.ok) return;
    expect(plan.removedNodes).toEqual(["rds"]);
    expect(plan.rewrittenViews).toEqual([]);
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
  });

  it("rejects a missing node or no model", () => {
    expect(planNodeDeletion({ model: null, scene: null, nodeId: "a" })).toMatchObject({ ok: false, reason: "nomodel" });
  });

  it("also deletes edges **inside** the subtree: leaving them yields two E201", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    children:",
      "      - {id: a}",
      "      - {id: b}",
      "edges:",
      '  - "a -> b"',
      "",
    ].join("\n");
    const store = await loaded(src);
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "box" });
    if (!plan.ok) return;
    expect(plan.removedEdges).toEqual(["a->b~0"]);
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().source).toContain("edges: []");
  });
});

/**
 * **Edge ops must be in descending document index order.** The ordinal of a derived id is recounted per
 * op, so ascending order silently deletes the wrong edge (measured: `[a->b~0, a->b~1]` → the first and
 * third disappear).
 */
describe("planNodeDeletion: derived id ordinal shift", () => {
  const parallel = [
    "version: 1",
    "nodes: [{id: a}, {id: b}, {id: c}]",
    "edges:",
    '  - "a -> b : one"',
    '  - "a -> b : two"',
    '  - "a -> b : three"',
    '  - "c -> b"',
    "",
  ].join("\n");
  const kindsDoc = parallel.replace("edges:", "kinds:\n  one: {}\n  two: {}\n  three: {}\nedges:");

  it("deletes three parallel edges of the same pair at once", async () => {
    const store = await loaded(kindsDoc);
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "a" });
    if (!plan.ok) return;
    // Descending: `~2` first
    expect(plan.ops.slice(0, 3)).toEqual([
      { op: "edge.remove", id: "a->b~2" },
      { op: "edge.remove", id: "a->b~1" },
      { op: "edge.remove", id: "a->b~0" },
    ]);
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    // Only `c -> b` must remain: if ordinals had shifted, the wrong one would remain
    expect(store.getState().model!.edges.map((e) => e.id)).toEqual(["c->b~0"]);
  });

  it("goes wrong in ascending order, pinning that the order is a contract", async () => {
    const store = await loaded(kindsDoc);
    await store.dispatch([
      { op: "edge.remove", id: "a->b~0" },
      { op: "edge.remove", id: "a->b~1" },
    ]);
    // The intent was to delete one and two, but what remained is two (one and three were deleted)
    const kinds = store.getState().model!.edges.map((e) => e.kind);
    expect(kinds).toContain("two");
    expect(kinds).not.toContain("one");
  });
});

describe("planNodeDeletion: view references", () => {
  const viewDoc = [
    "version: 1",
    "nodes: [{id: keep}, {id: gone}]",
    "views:",
    "  - id: v1",
    "    collapse: [gone, keep]",
    "    expand: [gone]",
    '    match: {nodes: [gone, "go*", keep]}',
    "",
  ].join("\n");

  it("removes only exact matches and leaves globs alone", async () => {
    const store = await loaded(viewDoc);
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "gone" });
    if (!plan.ok) return;
    const upsert = plan.ops.find((o) => o.op === "view.upsert") as unknown as { view: Record<string, unknown> };
    expect(upsert.view.collapse).toEqual(["keep"]);
    expect(upsert.view.expand).toBeUndefined(); // Remove the field if empty
    expect((upsert.view.match as { nodes: string[] }).nodes).toEqual(["go*", "keep"]);
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
  });

  it("does not rewrite views with no references, to minimize comment loss", async () => {
    const store = await loaded(viewDoc);
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "keep" });
    if (!plan.ok) return;
    expect(plan.rewrittenViews).toEqual(["v1"]); // keep is referenced too, so it is rewritten in this document
    const other = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "gone" });
    expect(other.ok && other.rewrittenViews).toEqual(["v1"]);
  });

  it("has no view.upsert when no view points at the node", async () => {
    const store = await loaded("version: 1\nnodes: [{id: a}, {id: b}]\nviews: [{id: v1, match: {tags: [x]}}]\n");
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "a" });
    if (!plan.ok) return;
    expect(plan.ops.some((o) => o.op === "view.upsert")).toBe(false);
    expect(plan.rewrittenViews).toEqual([]);
  });
});

describe("planEdgeDeletion", () => {
  /**
   * **A targeted edge is not "deleted along with".** The inspector delete button counted `removedEdges`
   * as a whole, so selecting one edge read `Delete (also 1 edge)`: a sentence calling the deleted edge a
   * side effect. `explicitEdges` gives that distinction.
   */
  it("puts the targeted edge in explicitEdges, distinct from incidental ones", async () => {
    const store = await loaded();
    const plan = planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: "svcs->rds~0" });
    if (!plan.ok) return;
    expect(plan.removedEdges).toEqual(["svcs->rds~0"]);
    expect(plan.explicitEdges).toEqual(["svcs->rds~0"]);
    // The value the label counts: incidental = total − targeted = 0 → no "also" text.
    expect(plan.removedEdges.length - plan.explicitEdges.length).toBe(0);
  });

  it("leaves explicitEdges empty for incidental edges of a node deletion: all are 'also'", async () => {
    const store = await loaded();
    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "rds" });
    if (!plan.ok) return;
    expect(plan.removedEdges.length).toBeGreaterThan(0);
    expect(plan.explicitEdges).toEqual([]);
  });

  it("deletes one document edge", async () => {
    const store = await loaded();
    const plan = planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: "svcs->rds~0" });
    if (!plan.ok) return;
    expect(plan.ops).toEqual([{ op: "edge.remove", id: "svcs->rds~0" }]);
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().model!.edges.some((e) => e.id === "svcs->rds~0")).toBe(false);
  });

  /**
   * **One line on screen can be N document edges.** Child edges leaving a collapsed container are lifted
   * to it and merged into one (`sources`, `mergedCount`), and the selection id is the **representative**.
   * Deleting only the representative does not remove the line but only reduces the `×N` badge; this
   * follows the precedent of `EdgeInspector` propagating edits to all of `sources`.
   *
   * The fixtures do not produce this state (so at first this test **was silently skipped**; confirmed with
   * a probe and replaced with a dedicated document).
   */
  const mergeDoc = [
    "version: 1",
    "nodes:",
    "  - id: box",
    "    children:",
    "      - {id: a}",
    "      - {id: b}",
    "  - {id: out}",
    "edges:",
    '  - "a -> out"',
    '  - "b -> out"',
    "",
  ].join("\n");

  it("deletes all sources of a merged edge: deleting only the representative leaves the line", async () => {
    const store = await loaded(mergeDoc);
    await store.toggleSessionCollapse("box");
    const merged = sceneOf(store).edges.find((e) => e.mergedCount > 1);
    expect(merged, "this document must produce a merged edge").toBeDefined();
    expect(merged!.sources).toEqual(["a->out~0", "b->out~0"]);

    const plan = planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: merged!.id });
    if (!plan.ok) return;
    expect(plan.removedEdges).toEqual(["b->out~0", "a->out~0"]); // Descending
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().model!.edges).toEqual([]);
    expect(sceneOf(store).edges).toEqual([]);
  });

  it("deletes the whole group even via a **non-representative** id of a merge, which the outline row gives", async () => {
    const store = await loaded(mergeDoc);
    await store.toggleSessionCollapse("box");
    const plan = planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: "b->out~0" });
    if (!plan.ok) return;
    expect(plan.removedEdges).toEqual(["b->out~0", "a->out~0"]);
  });

  it("treats each edge separately when not collapsed and deletes only one", async () => {
    const store = await loaded(mergeDoc);
    const plan = planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: "b->out~0" });
    if (!plan.ok) return;
    expect(plan.removedEdges).toEqual(["b->out~0"]);
  });

  it("rejects a missing edge", async () => {
    const store = await loaded();
    expect(planEdgeDeletion({ model: modelOf(store), scene: sceneOf(store), edgeId: "no->such~0" })).toMatchObject({
      ok: false,
      reason: "missing",
    });
  });
});

describe("describeDeletion", () => {
  it("turns the counts into a sentence and adds the undo hint", () => {
    expect(
      describeDeletion({
        ok: true,
        ops: [],
        removedNodes: ["a", "b"],
        removedEdges: ["a->b~0"],
        explicitEdges: [],
        invisibleEdges: [],
        rewrittenViews: [],
      }),
    ).toBe("Deleted 2 nodes · 1 edge · Mod+Z to undo");
  });

  it("states how many edges were not on screen", () => {
    const s = describeDeletion({
      ok: true,
      ops: [],
      removedNodes: ["a"],
      removedEdges: ["x~0", "y~0"],
      explicitEdges: [],
      invisibleEdges: ["y~0"],
      rewrittenViews: [],
    });
    expect(s).toContain("1 not on screen");
  });

  it("says a view rewrite cannot be undone instead of offering the undo hint", () => {
    const s = describeDeletion({
      ok: true,
      ops: [],
      removedNodes: ["a"],
      removedEdges: [],
      explicitEdges: [],
      invisibleEdges: [],
      rewrittenViews: ["overview"],
    });
    expect(s).toContain("overview");
    expect(s).toContain("undo does not restore");
  });
});

/**
 * **A dead session override does not come back** (#54). `pruneHidden` cleared only `hidden`: if the
 * `sessionCollapsed` entry of a deleted node stayed, **the old session value overrode the document
 * value again when undo brought the same id back**. This is the same class of problem as the reason
 * `hidden` gets cleaned up (§5.6, "there is no way to revert it").
 *
 * This test was first written with a hand-built op list, and **re-verification caught that**: the view
 * references were not fixed, so E205 remained, `recompute` returned early and the cleanup never ran.
 * The point is to use the planner.
 */
describe("leaves no session override behind after a deletion (#54)", () => {
  it("drops the sessionCollapsed entry of a deleted node, and undo does not revive it", async () => {
    const store = await loaded();
    await store.toggleSessionCollapse("live-captions");
    expect(store.getState().viewState.sessionCollapsed.has("live-captions")).toBe(true);

    const plan = planNodeDeletion({ model: modelOf(store), scene: sceneOf(store), nodeId: "live-captions" });
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().viewState.sessionCollapsed.has("live-captions")).toBe(false);

    await store.undo();
    expect(store.getState().model!.nodes.has("live-captions")).toBe(true);
    // The node comes back but the session value does not: the document value wins.
    expect(store.getState().viewState.sessionCollapsed.has("live-captions")).toBe(false);
  });
});

/**
 * **Multi-selection delete: pins down in bytes why the planner must not be called N times.**
 *
 * The first two of the three fail loudly (`E999`, atomic rejection), but **the third produces an
 * invalid document while looking successful**: two `view.upsert` ops each rewrite the same view, and
 * the later one revives an id that the earlier one removed. That silence is why this group of tests
 * exists.
 */
describe("planDeletion: union over a multi-selection", () => {
  it("does not delete the edge between two nodes **twice**", async () => {
    const store = await loaded();
    const model = modelOf(store);
    const scene = sceneOf(store);

    // Concatenating separate calls overlaps: that is today's trap.
    const a = planNodeDeletion({ model, scene, nodeId: "rds" });
    const b = planNodeDeletion({ model, scene, nodeId: "encoder" });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    const naiveEdges = [...a.removedEdges, ...b.removedEdges];
    expect(naiveEdges.length).toBeGreaterThan(new Set(naiveEdges).size); // The duplicate really exists.

    const plan = planDeletion({ model, scene, nodeIds: ["rds", "encoder"], edgeIds: [] });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.removedEdges.length).toBe(new Set(plan.removedEdges).size);

    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
  });

  it("deletes **only the topmost** when an ancestor and its descendant are both selected", async () => {
    const store = await loaded();
    const plan = planDeletion({
      model: modelOf(store),
      scene: sceneOf(store),
      nodeIds: ["svcs", "channels"],
      edgeIds: [],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const removes = plan.ops.filter((o) => o.op === "node.remove").map((o) => (o as { id: string }).id);
    expect(removes).toEqual(["svcs"]); // channels is a descendant, so it gets no op of its own.
    expect(plan.removedNodes).toContain("channels");

    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
  });

  it("emits **exactly one** `view.upsert` for two nodes that touch the same view", async () => {
    const store = await loaded();
    const model = modelOf(store);
    const scene = sceneOf(store);

    // The collapse list of the `overview` view holds both.
    const overview = model.views.find((v) => v.id === "overview");
    expect(overview?.collapse).toEqual(expect.arrayContaining(["live-captions", "svcs"]));

    const plan = planDeletion({ model, scene, nodeIds: ["live-captions", "svcs"], edgeIds: [] });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const upserts = plan.ops.filter((o) => o.op === "view.upsert");
    expect(upserts.length).toBe(1);
    // That single op must remove **both**: the collapse key disappears entirely.
    expect((upserts[0] as { view: { collapse?: string[] } }).view.collapse).toBeUndefined();

    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
    // **This is the key point**: with concatenated separate calls, E205 (a view pointing to a missing
    // node) would remain here.
    expect(store.getState().doc?.views?.find((v) => v.id === "overview")?.collapse).toBeUndefined();
  });

  it("accepts a mixed selection of nodes and edges", async () => {
    const store = await loaded();
    const model = modelOf(store);
    const otherEdge = model.edges.find((e) => e.from !== "encoder" && e.to !== "encoder")!;
    const plan = planDeletion({
      model,
      scene: sceneOf(store),
      nodeIds: ["encoder"],
      edgeIds: [otherEdge.id],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.removedEdges).toContain(otherEdge.id);
    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().doc?.edges?.length).toBe(
      (model.edges.length as number) - plan.removedEdges.length,
    );
  });

  it("emits an explicitly selected edge only once when the node cascade already includes it", async () => {
    const store = await loaded();
    const model = modelOf(store);
    const touching = model.edges.find((e) => e.from === "encoder" || e.to === "encoder")!;
    const plan = planDeletion({
      model,
      scene: sceneOf(store),
      nodeIds: ["encoder"],
      edgeIds: [touching.id],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const removeIds = plan.ops.filter((o) => o.op === "edge.remove").map((o) => (o as { id: string }).id);
    expect(removeIds.filter((id) => id === touching.id).length).toBe(1);
    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
  });

  it("emits **all sources** of merged parallel edges in descending document index order", async () => {
    const src = [
      "version: 1",
      "nodes: [{id: a}, {id: b}, {id: c}]",
      "edges:",
      '  - "a -> b"',
      '  - "a -> b"',
      '  - "a -> b"',
      '  - "c -> b"',
      "",
    ].join("\n");
    const store = await loaded(src);
    // Parallel edges are **one line** on screen (three `sources`, a `×3` badge): selecting that one line
    // deletes all three.
    expect(sceneOf(store).edges.find((e) => e.id === "a->b~0")?.sources).toEqual([
      "a->b~0",
      "a->b~1",
      "a->b~2",
    ]);

    const plan = planDeletion({ model: modelOf(store), scene: sceneOf(store), nodeIds: [], edgeIds: ["a->b~0"] });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    // **Descending**: in ascending order, deleting an earlier one shifts the later ordinals and the
    // wrong edge gets deleted.
    expect(plan.ops.map((o) => (o as { id: string }).id)).toEqual(["a->b~2", "a->b~1", "a->b~0"]);

    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
    // The source is the source of truth (P1): compare the remaining lines in bytes.
    expect(store.getState().source).toBe('version: 1\nnodes: [{id: a}, {id: b}, {id: c}]\nedges:\n  - "c -> b"\n');
  });

  it("merges different pairs selected together in descending document order", async () => {
    const src = [
      "version: 1",
      "nodes: [{id: a}, {id: b}, {id: c}]",
      "edges:",
      '  - "a -> b"',
      '  - "c -> b"',
      '  - "a -> c"',
      "",
    ].join("\n");
    const store = await loaded(src);
    const plan = planDeletion({
      model: modelOf(store),
      scene: sceneOf(store),
      nodeIds: [],
      edgeIds: ["a->b~0", "a->c~0"],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.ops.map((o) => (o as { id: string }).id)).toEqual(["a->c~0", "a->b~0"]);
    expect(await store.dispatch(plan.ops)).toBe(true);
    expect(reErrors(store)).toEqual([]);
    expect(store.getState().source).toBe('version: 1\nnodes: [{id: a}, {id: b}, {id: c}]\nedges:\n  - "c -> b"\n');
  });

  it("rejects an empty selection", async () => {
    const store = await loaded();
    const plan = planDeletion({ model: modelOf(store), scene: sceneOf(store), nodeIds: [], edgeIds: [] });
    expect(plan.ok).toBe(false);
  });

  it("rejects an unknown id without applying anything partially", async () => {
    const store = await loaded();
    const model = modelOf(store);
    const scene = sceneOf(store);
    expect(planDeletion({ model, scene, nodeIds: ["encoder", "nope"], edgeIds: [] }).ok).toBe(false);
    expect(planDeletion({ model, scene, nodeIds: [], edgeIds: ["a->b~9"] }).ok).toBe(false);
  });
});
