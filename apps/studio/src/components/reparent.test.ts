/**
 * Reparent policy (02-boxmodel §1, §40): do canvas drag and outline row DnD go through **the same
 * policy**?
 *
 * While this policy sat inline in Canvas, tests verified by building ops by hand, and the #34 cleanup
 * review revealed they were **locking in exactly the case the policy is meant to block** (a
 * regression test writing position into a row container). `dispatch` does not rerun validate, so no
 * W303 fired and it stayed green.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import type { Vec2 } from "@archflow/core";
import { createEditorStore } from "../store/editorStore.js";
import { isAutoParent, planReparent } from "./reparent.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loadedStore() {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return store;
}
type Store = Awaited<ReturnType<typeof loadedStore>>;
const modelOf = (s: Store) => s.getState().model;
const rectOf = (s: Store, id: string) => s.getState().scene!.nodes.find((n) => n.id === id)!.rect;
/** The store owns the conversion: tests use the real one too (a mirror would bring #35 back). */
const relIn = (s: Store) => (parentId: string | null, abs: Vec2) => s.toRelativePositionIn(parentId, abs);

describe("isAutoParent", () => {
  it("row/column/grid are auto; free, unspecified and top level are not", async () => {
    const model = modelOf(await loadedStore());
    expect(isAutoParent(model, "svcs")).toBe(true); // row
    expect(isAutoParent(model, "live-captions")).toBe(true); // column
    expect(isAutoParent(model, null)).toBe(false); // Top level: ELK respects positions
    expect(isAutoParent(model, "cloud")).toBe(false); // free
  });
});

describe("planReparent: auto parent", () => {
  it("**removes** the position: it would be an ignored dead field (W303)", async () => {
    const store = await loadedStore();
    // `user` is top level (has a position) and no edge would form containment with `svcs`. With `nginx`,
    // the `nginx -> svcs` edge gets it rejected as `hierarchy` (separate test below).
    const a = planReparent({ model: modelOf(store), nodeId: "user", parentId: "svcs", index: 0, toRelativeIn: relIn(store) });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.ops).toEqual([
      { op: "node.move", id: "user", parentId: "svcs", index: 0 },
      { op: "node.set", id: "user", field: "position", value: undefined },
    ]);
  });

  it("creates no removal op if there is no position: an empty op must not touch the source", async () => {
    const store = await loadedStore();
    const first = modelOf(store)!.nodes.get("svcs")!.childIds[0]!;
    const r = planReparent({ model: modelOf(store), nodeId: first, parentId: "live-captions", index: 0, toRelativeIn: relIn(store) });
    expect(r.ok && r.ops).toEqual([{ op: "node.move", id: first, parentId: "live-captions", index: 0 }]);
  });

  it("writes no position to an auto parent even when given `anchor`", async () => {
    const store = await loadedStore();
    const r = planReparent({
      model: modelOf(store),
      nodeId: "nginx",
      parentId: "svcs",
      index: 1,
      anchor: { x: 999, y: 999 },
      toRelativeIn: relIn(store),
    });
    expect(r.ok && r.ops.some((o) => o.op === "node.set" && o.value !== undefined)).toBe(false);
  });
});

describe("planReparent: free parent and top level", () => {
  it("converts `anchor` to be relative to the new parent (§40)", async () => {
    const store = await loadedStore();
    const anchor = rectOf(store, "nginx"); // Where it is now: the value the outline gives
    const r = planReparent({
      model: modelOf(store),
      nodeId: "nginx",
      parentId: "cloud",
      anchor: { x: anchor.x, y: anchor.y },
      toRelativeIn: relIn(store),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ops[0]).toEqual({ op: "node.move", id: "nginx", parentId: "cloud" });
    const set = r.ops[1];
    expect(set?.op).toBe("node.set");
    // The conversion really happened: carrying the absolute value as is violates R10
    expect(set).not.toEqual({ op: "node.set", id: "nginx", field: "position", value: { x: anchor.x, y: anchor.y } });
  });

  it("**removes** the position if the parent changes without `anchor`, so no stale value is reread", async () => {
    const store = await loadedStore();
    // The only reason for a missing anchor is that the node has no scene rect (document `collapsed`
    // subtree), and then there is no screen position to keep. Left in place, a value relative to the old
    // parent is read relative to the new one (measured 916px).
    const r = planReparent({ model: modelOf(store), nodeId: "nginx", parentId: null, toRelativeIn: relIn(store) });
    expect(r.ok && r.ops).toEqual([
      { op: "node.move", id: "nginx", parentId: null },
      { op: "node.set", id: "nginx", field: "position", value: undefined },
    ]);
  });

  it("no removal op if there is no position: an empty op must not touch the source", async () => {
    const store = await loadedStore();
    const inRow = modelOf(store)!.nodes.get("svcs")!.childIds[0]!; // row child → no position
    const r = planReparent({ model: modelOf(store), nodeId: inRow, parentId: null, toRelativeIn: relIn(store) });
    expect(r.ok && r.ops).toEqual([{ op: "node.move", id: inRow, parentId: null }]);
  });

  it("the top level is not auto: positions are kept", async () => {
    const store = await loadedStore();
    const a = rectOf(store, "encoder");
    const r = planReparent({
      model: modelOf(store),
      nodeId: "encoder",
      parentId: null,
      anchor: { x: a.x, y: a.y },
      toRelativeIn: relIn(store),
    });
    expect(r.ok && r.ops.length).toBe(2);
    expect(r.ok && r.ops[1]!.op).toBe("node.set");
  });
});

describe("planReparent: rejection", () => {
  it("into itself (cycle)", async () => {
    const r = planReparent({ model: modelOf(await loadedStore()), nodeId: "svcs", parentId: "svcs", toRelativeIn: () => ({ x: 0, y: 0 }) });
    expect(!r.ok && r.reason).toBe("cycle");
  });

  it("into its own descendant (cycle), down to grandchildren", async () => {
    const store = await loadedStore();
    const model = modelOf(store)!;
    // cloud ⊃ app-server ⊃ svcs
    for (const target of ["app-server", "svcs"]) {
      const r = planReparent({ model, nodeId: "cloud", parentId: target, toRelativeIn: relIn(store) });
      expect(!r.ok && r.reason, target).toBe("cycle");
    }
  });

  it("the reverse (a descendant into an ancestor) is fine: guards against over-blocking", async () => {
    const store = await loadedStore();
    expect(planReparent({ model: modelOf(store), nodeId: "svcs", parentId: "cloud", toRelativeIn: relIn(store) }).ok).toBe(true);
  });

  it("rejects negative and decimal index: the domain where core and io diverge (#11)", async () => {
    const store = await loadedStore();
    for (const index of [-1, 1.5, NaN]) {
      const r = planReparent({ model: modelOf(store), nodeId: "user", parentId: "svcs", index, toRelativeIn: relIn(store) });
      expect(!r.ok && r.reason, String(index)).toBe("index");
    }
    // 0 and above the sibling count are legal (the range where core and io agree)
    expect(planReparent({ model: modelOf(store), nodeId: "user", parentId: "svcs", index: 0, toRelativeIn: relIn(store) }).ok).toBe(true);
    expect(planReparent({ model: modelOf(store), nodeId: "user", parentId: "svcs", index: 99, toRelativeIn: relIn(store) }).ok).toBe(true);
  });

  it("missing node, missing parent, no model", async () => {
    const store = await loadedStore();
    expect(!planReparent({ model: modelOf(store), nodeId: "ghost", parentId: "svcs", toRelativeIn: relIn(store) }).ok).toBe(true);
    expect(!planReparent({ model: modelOf(store), nodeId: "nginx", parentId: "ghost", toRelativeIn: relIn(store) }).ok).toBe(true);
    expect(!planReparent({ model: null, nodeId: "a", parentId: null, toRelativeIn: relIn(store) }).ok).toBe(true);
  });
});

describe("goes through the store", () => {
  it("moving to an auto parent leaves no position in the source and changes the order", async () => {
    const store = await loadedStore();
    const r = planReparent({ model: modelOf(store), nodeId: "nginx", parentId: "svcs", index: 0, toRelativeIn: relIn(store) });
    if (!r.ok) return;
    await store.dispatch(r.ops);
    const model = store.getState().model!;
    expect(model.nodes.get("nginx")!.parentId).toBe("svcs");
    expect(model.nodes.get("svcs")!.childIds[0]).toBe("nginx");
    expect(model.nodes.get("nginx")!.def.position).toBeUndefined();
    expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("moving to a free parent **keeps the on-screen position**: the purpose of this policy", async () => {
    const store = await loadedStore();
    const before = rectOf(store, "nginx");
    const r = planReparent({
      model: modelOf(store),
      nodeId: "nginx",
      parentId: "cloud",
      anchor: { x: before.x, y: before.y },
      toRelativeIn: relIn(store),
    });
    if (!r.ok) return;
    await store.dispatch(r.ops);
    const after = rectOf(store, "nginx");
    // R17 rounds to integers, so 1px is allowed
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  });

  it("goes out as one array, so a single undo reverts everything (§40 atomic command)", async () => {
    const store = await loadedStore();
    const source0 = store.getState().source;
    const before = rectOf(store, "nginx");
    const parent0 = modelOf(store)!.nodes.get("nginx")!.parentId;
    const pos0 = modelOf(store)!.nodes.get("nginx")!.def.position;
    const r = planReparent({
      model: modelOf(store),
      nodeId: "nginx",
      parentId: "cloud",
      anchor: { x: before.x, y: before.y },
      toRelativeIn: relIn(store),
    });
    if (!r.ok) return;
    expect(r.ops.length).toBe(2); // move + position: **one array**, so one undo reverts both together
    await store.dispatch(r.ops);
    await store.undo();

    // The values come back completely: this is the atomicity contract
    const model = store.getState().model!;
    expect(model.nodes.get("nginx")!.parentId).toBe(parent0);
    expect(model.nodes.get("nginx")!.def.position).toEqual(pos0);
    expect(store.getState().canUndo).toBe(false);

    // **Restored down to the bytes** (#50). Before, one line differed here: the `position: [280, 20]`
    // shorthand became the `{x: …, y: …}` map, restoring the value but not the punctuation. Now that the
    // writer keeps the original notation, undo restores the source exactly as it was.
    expect(store.getState().source).toBe(source0);
  });
});

/**
 * **Rejects a move that creates an ancestor↔descendant edge** (E211 / R12). `planEdgeCreation` blocked
 * the same rule on the edge-creating side, but the moving side had nothing: the same violation could
 * be made from the other direction. Previously `dispatch` did not revalidate, so it **passed with 0
 * diagnostics** and an invalid document went all the way to save (#54).
 */
describe("planReparent: containment edges (E211/R12)", () => {
  it("rejects nginx → svcs in the fixture: the `nginx -> svcs` edge becomes a containment relation", async () => {
    const store = await loadedStore();
    const r = planReparent({ model: modelOf(store), nodeId: "nginx", parentId: "svcs", index: 0, toRelativeIn: relIn(store) });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe("hierarchy");
    expect(!r.ok && r.message).toContain("nginx");
  });

  it("checks the edges of descendants taken along too", async () => {
    // `apigw` inside `live-captions` has `svcs -> apigw` → moving live-captions into svcs makes containment.
    const store = await loadedStore();
    const r = planReparent({ model: modelOf(store), nodeId: "live-captions", parentId: "svcs", toRelativeIn: relIn(store) });
    expect(!r.ok && r.reason).toBe("hierarchy");
  });

  it("does not reject for edges **inside** the subtree, since their relation is unchanged", async () => {
    // Both ends of `apigw -> lambda` inside live-captions move, so their relation stays the same.
    const store = await loadedStore();
    const r = planReparent({ model: modelOf(store), nodeId: "live-captions", parentId: null, toRelativeIn: relIn(store) });
    expect(r.ok).toBe(true);
  });

  it("checks the domain first: a bad index is caught before hierarchy", async () => {
    const store = await loadedStore();
    const r = planReparent({ model: modelOf(store), nodeId: "nginx", parentId: "svcs", index: -1, toRelativeIn: relIn(store) });
    expect(!r.ok && r.reason).toBe("index");
  });
});
