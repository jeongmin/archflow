/**
 * The pure contract of palette node creation (§1.3) + that `node.add` goes through the store.
 *
 * A mistake on this path **breaks the document on the next load**: a duplicate id violates the
 * schema, and if positions are not made parent-relative, a node created inside a container flies off
 * screen (R10).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "../store/editorStore.js";
import { BASIC_ITEMS, planNodeCreation, resolvePaletteItem, uniqueNodeId } from "./nodeCreation.js";
import { containerAt } from "./insertionIndex.js";
import { planCreationBake } from "./freeMove.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loadedStore() {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return store;
}

const rectOf = (store: Awaited<ReturnType<typeof loadedStore>>, id: string) =>
  store.getState().scene!.nodes.find((n) => n.id === id)!.rect;

describe("uniqueNodeId", () => {
  it("keeps an unused name as is", () => {
    expect(uniqueNodeId("node", new Set())).toBe("node");
  });

  it("steps aside to -2, -3 … on collision", () => {
    expect(uniqueNodeId("node", new Set(["node"]))).toBe("node-2");
    expect(uniqueNodeId("node", new Set(["node", "node-2", "node-3"]))).toBe("node-4");
  });
});

describe("containerAt", () => {
  it("returns the innermost container for a point inside containers", async () => {
    const store = await loadedStore();
    const svcs = rectOf(store, "svcs");
    const center = { x: svcs.x + svcs.w / 2, y: svcs.y + svcs.h / 2 };
    // svcs is inside app-server ⊂ cloud: the innermost one must be picked
    expect(containerAt(store.getState().scene, store.getState().model, center)).toBe("svcs");
  });

  it("returns null outside every container, creating at the top level", async () => {
    const store = await loadedStore();
    expect(containerAt(store.getState().scene, store.getState().model, { x: -9999, y: -9999 })).toBeNull();
  });

  it("excludes collapsed containers: nothing is created where it cannot be seen", async () => {
    const store = await loadedStore();
    const before = containerAt(store.getState().scene, store.getState().model, centerOf(rectOf(store, "svcs")));
    expect(before).toBe("svcs");

    await store.toggleSessionCollapse("svcs");
    const after = containerAt(store.getState().scene, store.getState().model, centerOf(rectOf(store, "svcs")));
    expect(after).not.toBe("svcs");
    // Falls back to a visible ancestor (the top level or a container in between)
    expect(after === null || store.getState().scene!.nodes.some((n) => n.id === after && !n.hidden)).toBe(true);
  });

  it("returns null when there is no scene", () => {
    expect(containerAt(null, null, { x: 0, y: 0 })).toBeNull();
  });

  // A defect found in cleanup review: `resolve` sets `isContainer` only when `children.length > 0`, so
  // judging by that flag means **nothing can be put into an empty container just created from the
  // palette** (measured: all 5 items had isContainer=false, a 160×84 leaf card). The criterion must be
  // "did it declare a container".
  it("accepts drops into a freshly created **empty** container", async () => {
    const store = await loadedStore();
    const item = BASIC_ITEMS.find((i) => i.key === "container-free")!;
    await store.dispatch({ op: "node.add", parentId: null, node: item.make("box") });

    const s = store.getState();
    const box = s.scene!.nodes.find((n) => n.id === "box")!;
    // Precondition: the scene does not treat it as a container (no children, drawn as a card: correct)
    expect(box.isContainer).toBe(false);
    // It must still be a drop target
    expect(containerAt(s.scene, s.model, centerOf(box.rect))).toBe("box");

    // A child really goes in, and from that moment it is a true container
    await store.dispatch({ op: "node.add", parentId: "box", node: { id: "inner", label: "inner" } });
    const after = store.getState();
    expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(after.scene!.nodes.find((n) => n.id === "box")!.isContainer).toBe(true);
    expect(after.scene!.nodes.find((n) => n.id === "inner")!.parentId).toBe("box");
  });

  it("does not treat a leaf as a drop target: it did not declare children", async () => {
    const store = await loadedStore();
    const s = store.getState();
    const encoder = s.scene!.nodes.find((n) => n.id === "encoder")!;
    expect(containerAt(s.scene, s.model, centerOf(encoder.rect))).not.toBe("encoder");
  });
});

const centerOf = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

describe("palette item → node.add", () => {
  it("every built-in item produces a valid document (0 diagnostics)", async () => {
    for (const item of BASIC_ITEMS) {
      const store = await loadedStore();
      const id = uniqueNodeId(item.key, store.getState().model!.nodes);
      await store.dispatch({ op: "node.add", parentId: null, node: item.make(id) });

      const s = store.getState();
      expect(s.diagnostics.filter((d) => d.severity === "error"), item.key).toEqual([]);
      expect(s.scene!.nodes.some((n) => n.id === id), item.key).toBe(true);
      // It also went into the source with minimal intrusion (P1)
      expect(s.source, item.key).toContain(id);
    }
  });

  // The policy is verified **by going through the planner**. At first the op was hand-built here, which
  // wrote `position` into `svcs`, a row container, **locking in the behavior the policy is meant to
  // block** (`dispatch` does not rerun validate, so no W303 fired and it stayed green). The cleanup
  // review caught this hole.
  it("writes no position under an auto layout (row) parent", async () => {
    const store = await loadedStore();
    const { model, scene } = store.getState();
    const svcs = rectOf(store, "svcs");
    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at: { x: svcs.x + 40, y: svcs.y + 20 },
      toRelative: (p, a) => store.toRelativePositionIn(p, a),
    });
    const op = plan.ops[0]!;
    expect(op.op).toBe("node.add");
    if (op.op !== "node.add") return;
    expect(op.parentId).toBe("svcs"); // The innermost container at the drop point
    expect(op.node.position, "a row parent ignores child positions").toBeUndefined();
    // An **insertion index** is carried instead of a position (§39). x = svcs.x+40 = 312 is left of the
    // first child's midpoint 368, so it goes first. This drop used to always append at the end.
    expect(op.index, "an auto parent must carry an index").toBe(0);
  });

  // The point of §39: is the drop location reflected as **order**? Checking only the planner's return
  // value is not enough (io/core could insert elsewhere even with index set), so the recompiled
  // document order is checked too.
  it("reflects the drop location on an auto layout (row) parent in the children order", async () => {
    const store = await loadedStore();
    const { model, scene } = store.getState();
    // Between the midpoints of channels and wishlist → index 2. No absolute x is hardcoded: the parent layout
    // decides the svcs origin.
    const mag = rectOf(store, "channels");
    const lin = rectOf(store, "wishlist");
    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at: { x: (mag.x + mag.w / 2 + lin.x + lin.w / 2) / 2, y: mag.y + 40 },
      toRelative: () => {
        throw new Error("an auto parent must not call the coordinate transform");
      },
    });
    const op = plan.ops[0]!;
    if (op.op !== "node.add") throw new Error("must be node.add");
    expect(op.index).toBe(2);

    await store.dispatch(plan.ops);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    // The document order (source of truth) was inserted at that spot
    expect(s.model!.nodes.get("svcs")!.childIds).toEqual([
      "series",
      "channels",
      plan.id,
      "wishlist",
      "clips",
    ]);
    // The layout rearranged in that order too: right of channels, left of wishlist
    const made = s.scene!.nodes.find((n) => n.id === plan.id)!.rect;
    expect(made.x).toBeGreaterThan(s.scene!.nodes.find((n) => n.id === "channels")!.rect.x);
    expect(made.x).toBeLessThan(s.scene!.nodes.find((n) => n.id === "wishlist")!.rect.x);
  });

  it("really inserts at the front too: index 0 is not lost as an omission", async () => {
    const store = await loadedStore();
    const { model, scene } = store.getState();
    const first = rectOf(store, "series");
    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at: { x: first.x - 1, y: first.y + 10 },
      toRelative: () => {
        throw new Error("an auto parent must not call the coordinate transform");
      },
    });
    const op = plan.ops[0]!;
    if (op.op !== "node.add") throw new Error("must be node.add");
    expect(op.index).toBe(0);
    await store.dispatch(plan.ops);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.model!.nodes.get("svcs")!.childIds[0]).toBe(plan.id);
  });

  it("creates at the top level if the drop point is NaN: it does not pick a parent without grounds", async () => {
    const store = await loadedStore();
    const { model, scene } = store.getState();
    expect(containerAt(scene, model, { x: Number.NaN, y: Number.NaN })).toBeNull();
  });

  it("writes parent content-box relative positions under a free layout parent (R10)", async () => {
    const store = await loadedStore();
    // Make one free layout container and drop into it
    await store.dispatch({ op: "node.add", parentId: null, node: resolvePaletteItem("container-free")!.make("box") });
    const { model, scene } = store.getState();
    const box = scene!.nodes.find((n) => n.id === "box")!.rect;
    const at = { x: box.x + 30, y: box.y + 40 };
    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at,
      toRelative: (p, a) => store.toRelativePositionIn(p, a),
    });
    const op = plan.ops[0]!;
    if (op.op !== "node.add") throw new Error("must be node.add");
    expect(op.parentId).toBe("box");
    // Position and index are exclusive (§6 solution 4): a free parent uses only the position
    expect(op.index, "a free parent carries no index").toBeUndefined();
    // The value must be reduced by the parent origin + content offset → smaller than the absolute one
    expect(op.node.position).toBeDefined();
    expect(op.node.position!.x).toBeLessThan(at.x);
    expect(op.node.position!.y).toBeLessThan(at.y);

    // Apply through the same path as App: creation bakes the siblings at ancestor levels (#81). Without
    // baking, the top-level ELK repositions the grown `box` and the drop point is off entirely (measured
    // 64px after inter-container edges were reflected in the top-level layout). This test looks at the
    // R10 relative position round trip, not the path that skips baking.
    const bake = planCreationBake({
      model,
      scene,
      writable: store.getState().writableNodes,
      parentId: plan.parentId,
      toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
    });
    await store.dispatch([...bake.ops, ...plan.ops]);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const made = s.scene!.nodes.find((n) => n.id === plan.id)!;
    expect(made.parentId).toBe("box");
    // The absolute position the layout restores must match the drop point (free uses positions as is)
    expect(Math.abs(made.rect.x - at.x)).toBeLessThan(2);
    expect(Math.abs(made.rect.y - at.y)).toBeLessThan(2);
  });

  // The case above uses the fixture (padding default 16) and asserts with an inequality (`< 2`), so it
  // missed the defect where positions shift entirely when the document sets padding (backlog #35).
  // The same round trip is asserted for **exact integer match** with `defaults.layout.padding: 40`.
  // The existing case stays to watch the 16 path.
  it("reflects document defaults.layout.padding in free layout parent positions (R10 · #35)", async () => {
    const source = `version: 1
meta: {title: pad}
defaults:
  layout: {padding: 40}
nodes:
  - id: box
    label: box
    variant: container
    position: {x: 100, y: 100}
    children: []
`;
    // **Pin** the container: without a pin, the root ELK reruns when a child enters and changes its size,
    // and the oracle wobbles for reasons unrelated to padding.
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
    await store.load(source);
    const { model, scene } = store.getState();
    const box = scene!.nodes.find((n) => n.id === "box")!.rect;
    const at = { x: box.x + 45, y: box.y + 75 };

    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at,
      toRelative: (p, a) => store.toRelativePositionIn(p, a),
    });
    const op = plan.ops[0]!;
    if (op.op !== "node.add") throw new Error("must be node.add");
    expect(op.parentId).toBe("box");
    // contentOffset = (40, 28+40=68) → relative position (45−40, 75−68) = (5, 7)
    // While the defect existed (hardcoded 16), this value was (29, 31)
    expect(op.node.position).toEqual({ x: 5, y: 7 });

    await store.dispatch(plan.ops);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    // The absolute position the layout restores must match the drop point **exactly**
    const made = s.scene!.nodes.find((n) => n.id === plan.id)!.rect;
    expect({ x: made.x, y: made.y }).toEqual(at);
  });

  it("creates without position when there is none (viewport center unknown): ELK places it", async () => {
    const store = await loadedStore();
    const { model, scene } = store.getState();
    const plan = planNodeCreation({
      model,
      scene,
      item: resolvePaletteItem("leaf")!,
      at: null,
      toRelative: () => {
        throw new Error("must not call the transform without a position");
      },
    });
    const op = plan.ops[0]!;
    if (op.op !== "node.add") throw new Error("must be node.add");
    expect(op.parentId).toBeNull();
    expect(op.node.position).toBeUndefined();
    expect(op.index, "the top level is not index-resolved").toBeUndefined();
  });

  it("resolvePaletteItem: an unknown key is null", () => {
    expect(resolvePaletteItem("nope")).toBeNull();
    expect(resolvePaletteItem("leaf")?.key).toBe("leaf");
  });

  it("creates no duplicate id: creating the same item twice appends -2", async () => {
    const store = await loadedStore();
    const first = uniqueNodeId("leaf", store.getState().model!.nodes);
    await store.dispatch({ op: "node.add", parentId: null, node: { id: first, label: first } });
    const second = uniqueNodeId("leaf", store.getState().model!.nodes);
    expect(second).not.toBe(first);
    await store.dispatch({ op: "node.add", parentId: null, node: { id: second, label: second } });
    expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("undo reverts the creation", async () => {
    const store = await loadedStore();
    const before = store.getState().source;
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "temp", label: "temp" } });
    expect(store.getState().source).not.toBe(before);
    await store.undo();
    expect(store.getState().source).toBe(before);
    expect(store.getState().scene!.nodes.some((n) => n.id === "temp")).toBe(false);
  });
});
