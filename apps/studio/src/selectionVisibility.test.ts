/**
 * §2.2 contract that source → canvas selection **never picks something not on screen**.
 *
 * Canvas clicks can only pick what is visible, so this invariant came for free, but the source caret
 * can also sit on the definition of a collapsed descendant or a hidden node and break it (measured:
 * in the overview view, clicking the line of `series`, a descendant of the collapsed `svcs`, showed "1
 * node selected" in the status bar with no ring, inspector or handles).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "./store/editorStore.js";
import {
  ancestorChain,
  applyClick,
  edgeIdsOf,
  nodeIdsOf,
  pruneSelection,
  visibleTarget,
  type SelectionTarget,
} from "./selectionVisibility.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

async function loadedStore() {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return store;
}

describe("ancestorChain", () => {
  it("returns ancestors from the nearest parent up to the root", async () => {
    const { doc } = (await loadedStore()).getState();
    expect(ancestorChain(doc!.nodes, "series")).toEqual(["svcs", "app-server", "cloud"]);
  });

  it("a top-level node gives an empty array, and so does a missing id", async () => {
    const { doc } = (await loadedStore()).getState();
    expect(ancestorChain(doc!.nodes, "cloud")).toEqual([]);
    expect(ancestorChain(doc!.nodes, "nope")).toEqual([]);
  });
});

describe("visibleTarget", () => {
  it("a visible node passes through as is", async () => {
    const { doc, scene } = (await loadedStore()).getState();
    expect(visibleTarget(doc, scene, { kind: "node", id: "encoder" })).toEqual({ kind: "node", id: "encoder" });
  });

  it("a descendant of a collapsed container is replaced by that container", async () => {
    const store = await loadedStore();
    await store.setActiveView("overview"); // collapse: [live-captions, svcs]
    const { doc, scene } = store.getState();
    // premise: series is not on the canvas in this view
    expect(scene!.nodes.some((n) => n.id === "series" && !n.hidden)).toBe(false);
    expect(visibleTarget(doc, scene, { kind: "node", id: "series" })).toEqual({ kind: "node", id: "svcs" });
  });

  it("climbs several levels too: the nearest visible ancestor", async () => {
    const store = await loadedStore();
    await store.toggleSessionCollapse("app-server"); // collapse the parent of svcs → svcs is not visible either
    const { doc, scene } = store.getState();
    expect(scene!.nodes.some((n) => n.id === "svcs" && !n.hidden)).toBe(false);
    expect(visibleTarget(doc, scene, { kind: "node", id: "series" })).toEqual({ kind: "node", id: "app-server" });
  });

  // An edge that is only lifted **keeps its original id** (measured: in the overview view
  // `svcs->apigw~0` stays and only from/to change to `svcs->live-captions`), so it is found directly and
  // needs no substitution.
  it("a lifted edge keeps its id and passes through directly", async () => {
    const store = await loadedStore();
    await store.setActiveView("overview"); // collapse: [live-captions, svcs]
    const { doc, scene } = store.getState();
    const promoted = scene!.edges.find((e) => e.to === "live-captions")!;
    expect(promoted.id).toBe("svcs->apigw~0"); // its name from before lifting
    expect(visibleTarget(doc, scene, { kind: "edge", id: promoted.id })).toEqual({
      kind: "edge",
      id: promoted.id,
    });
  });

  // When two edges are lifted to the same container they merge into one (R8 §4.4, ×N badge): only then
  // does the original id disappear from the scene, so the stand-in has to be found through `sources`.
  // No fixture has this combination, so it is synthesized.
  it("a merged edge is replaced by the visible edge that carries the original", async () => {
    const merging = [
      "version: 1",
      "kinds: {call: {label: call}}",
      "nodes:",
      "  - {id: outside}",
      "  - id: box",
      "    collapsed: true",
      "    children: [{id: in1}, {id: in2}]",
      "edges:",
      '  - "outside -> in1 : call"',
      '  - "outside -> in2 : call"',
      "",
    ].join("\n");
    const store = createEditorStore(new MemoryFilePort("m.yaml", merging));
    await store.load(merging);
    const { doc, scene } = store.getState();
    expect(scene, "the synthetic document must be valid").not.toBeNull();
    const merged = scene!.edges.find((e) => e.mergedCount > 1);
    expect(merged, "both edges must be lifted to box and merged").toBeDefined();
    const lost = merged!.sources.find((s) => s !== merged!.id)!;
    expect(scene!.edges.some((e) => e.id === lost)).toBe(false); // the original is not in the scene
    expect(visibleTarget(doc, scene, { kind: "edge", id: lost })).toEqual({ kind: "edge", id: merged!.id });
  });

  // An edge **inside** a collapsed container is neither lifted nor merged but disappears entirely:
  // there is no stand-in of the same kind, so it is deselected (picking the container node would be a
  // leap where clicking an edge brings up the node inspector).
  it("an edge inside a collapsed container has no stand-in and is deselected", async () => {
    const store = await loadedStore();
    await store.setActiveView("overview");
    const { doc, scene } = store.getState();
    const inner = "apigw->lambda~0"; // inside live-captions: disappears when collapsed
    expect(scene!.edges.some((e) => e.id === inner || e.sources.includes(inner))).toBe(false);
    expect(visibleTarget(doc, scene, { kind: "edge", id: inner })).toBeNull();
  });

  it("deselects without a stand-in: missing id, null, no scene", async () => {
    const { doc, scene } = (await loadedStore()).getState();
    expect(visibleTarget(doc, scene, { kind: "node", id: "ghost" })).toBeNull();
    expect(visibleTarget(doc, scene, { kind: "edge", id: "ghost->nope~0" })).toBeNull();
    expect(visibleTarget(doc, scene, null)).toBeNull();
    expect(visibleTarget(doc, null, { kind: "node", id: "encoder" })).toBeNull();
  });
});

// ── multiple selection (backlog: multi select) ────────────────────────────────────
//
// `visibleTarget` above and `pruneSelection` below go in **opposite directions**. The former **lifts**
// the definition the source caret points to into its on-screen stand-in; this one **drops** what is
// not on screen from what is already selected. When building multi select it is tempting to just map
// over the former, but that squashes N→1. The first test below records that collapse as measured.

const nodeT = (id: string): SelectionTarget => ({ kind: "node", id });
const edgeT = (id: string): SelectionTarget => ({ kind: "edge", id });

describe("pruneSelection: a filter, not a lift", () => {
  it("the four children of a collapsed container filter down to **0** (lifting would give 1)", async () => {
    const store = await loadedStore();
    await store.setActiveView("overview"); // collapse: [live-captions, svcs]
    const { scene, doc } = store.getState();
    const kids = [nodeT("series"), nodeT("channels"), nodeT("wishlist"), nodeT("clips")];

    const promoted = kids.map((k) => visibleTarget(doc, scene, k));
    expect(new Set(promoted.map((p) => p?.id)).size).toBe(1);
    expect(promoted[0]?.id).toBe("svcs");

    expect(pruneSelection(scene, kids)).toEqual([]);
  });

  it("keeps only visible ones and **preserves order**", async () => {
    const store = await loadedStore();
    const kept = pruneSelection(store.getState().scene, [
      nodeT("encoder"),
      nodeT("nope"),
      nodeT("rds"),
      nodeT("nginx"),
    ]);
    expect(nodeIdsOf(kept)).toEqual(["encoder", "rds", "nginx"]);
  });

  it("counts the same target once even if passed twice", async () => {
    const store = await loadedStore();
    expect(pruneSelection(store.getState().scene, [nodeT("encoder"), nodeT("encoder")])).toEqual([nodeT("encoder")]);
  });

  it("mixed nodes and edges are each judged against their own list", async () => {
    const store = await loadedStore();
    const scene = store.getState().scene!;
    const anEdge = scene.edges.find((e) => !e.hidden)!.id;
    const kept = pruneSelection(scene, [nodeT("encoder"), edgeT(anEdge), edgeT("nope->nope~0")]);
    expect(nodeIdsOf(kept)).toEqual(["encoder"]);
    expect(edgeIdsOf(kept)).toEqual([anEdge]);
  });

  it("nothing is selected without a scene", () => {
    expect(pruneSelection(null, [nodeT("encoder")])).toEqual([]);
  });

  it("**edges are guarded too**: previously only edges were unguarded", async () => {
    // No fixture has this condition (every document edge is in the scene under its own id), so a document
    // is built for the purpose. Parallel edges are **merged** into one line on screen, so an original id
    // that is not the representative is absent from the scene (measured).
    const src = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - "a -> b"\n  - "a -> b"\n';
    const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
    await store.load(src);
    const scene = store.getState().scene!;
    expect(scene.edges.map((e) => e.id)).toEqual(["a->b~0"]);
    expect(scene.edges[0]!.sources).toEqual(["a->b~0", "a->b~1"]);

    // An id that exists in the document but not on screen under its own name: left selected, it is a ghost.
    expect(pruneSelection(scene, [edgeT("a->b~1")])).toEqual([]);
    expect(pruneSelection(scene, [edgeT("a->b~0")])).toEqual([edgeT("a->b~0")]);
  });
});

describe("applyClick: §3.1 Shift is a toggle", () => {
  it("a plain click replaces", () => {
    expect(applyClick([nodeT("a"), nodeT("b")], nodeT("c"), false)).toEqual([nodeT("c")]);
  });

  it("Shift click adds if absent", () => {
    expect(applyClick([nodeT("a")], nodeT("b"), true)).toEqual([nodeT("a"), nodeT("b")]);
  });

  it("Shift click **removes if present**: a wrong pick is taken back with the same gesture", () => {
    expect(applyClick([nodeT("a"), nodeT("b"), nodeT("c")], nodeT("b"), true)).toEqual([
      nodeT("a"),
      nodeT("c"),
    ]);
  });

  it("the same id with a different kind is a different target", () => {
    expect(applyClick([nodeT("x")], edgeT("x"), true)).toEqual([nodeT("x"), edgeT("x")]);
  });

  it("removing the last one with Shift leaves an empty selection", () => {
    expect(applyClick([nodeT("a")], nodeT("a"), true)).toEqual([]);
  });

  it("**a click on empty canvas (null) clears the selection**, with or without Shift", () => {
    // With this branch only at the call site, clicking empty canvas blanked the app (measured in a real browser).
    expect(applyClick([nodeT("a"), nodeT("b")], null, false)).toEqual([]);
    expect(applyClick([nodeT("a")], null, true)).toEqual([]);
  });
});
