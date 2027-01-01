/**
 * Duplication (§9.1 `Mod+D`, R25 `Alt+drag`).
 *
 * Four contracts are locked:
 * 1. **The original `def` is copied**, not the resolved values (writing defaults into the file
 *    violates P5).
 * 2. **Every id is newly assigned**, descendants included. A clash invalidates the document with E202.
 * 3. **No position is written under an auto parent** (W303); the index right after the original is
 *    used instead.
 * 4. **Edges are skipped**: it is ambiguous where the copy's edges should connect.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { NodeDef, Vec2 } from "@archflow/core";
import { createEditorStore } from "../store/editorStore.js";
import { MemoryFilePort } from "@archflow/io";
import { describeDuplicate, DUPLICATE_OFFSET, planDuplicate } from "./duplicate.js";
import type { SelectionTarget } from "../selectionVisibility.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function storeOf(source: string) {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
  await store.load(source);
  return { store, ...store.getState() };
}

const idToRel = (_p: string | null, abs: Vec2): Vec2 => abs;
const nodes = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "node", id }) as const);

describe("planDuplicate", () => {
  it("duplicating a node under a free parent gives a new id and an offset position", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({ model, scene, targets: nodes("user"), toRelativeIn: idToRel });
    expect(plan.ids).toEqual(["user-2"]);
    expect(plan.ops).toHaveLength(1);
    const op = plan.ops[0] as { op: "node.add"; parentId: string | null; node: NodeDef };
    expect(op.op).toBe("node.add");
    expect(op.parentId).toBeNull(); // Same parent as the original
    const src = scene!.nodes.find((n) => n.id === "user")!.rect;
    expect(op.node.position).toEqual({ x: src.x + DUPLICATE_OFFSET, y: src.y + DUPLICATE_OFFSET });
  });

  it("**copies only the original def**, so inherited values are not written into the file", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // The fixture's `nginx` has no variant written (measured). The copy must not have one either.
    const plan = planDuplicate({ model, scene, targets: nodes("nginx"), toRelativeIn: idToRel });
    const node = (plan.ops[0] as { node: NodeDef }).node;
    expect(Object.keys(node).sort()).toEqual(["id", "label", "position", "sublabel"]);
    expect(model!.nodes.get("nginx")!.effectiveStyle).toBeDefined(); // The resolved value exists
    expect("variant" in node).toBe(false); // but it does not go into the copy
  });

  it("brings a container **with its whole subtree** and assigns new ids to all descendants", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({ model, scene, targets: nodes("svcs"), toRelativeIn: idToRel });
    const node = (plan.ops[0] as { node: NodeDef }).node;
    expect(node.id).toBe("svcs-2");
    const kids = node.children!.map((k) => k.id);
    expect(kids).toEqual(["series-2", "channels-2", "wishlist-2", "clips-2"]);
    // No original id remains anywhere in the copy: if one did, it would be E202.
    const all = JSON.stringify(node);
    for (const orig of ["\"series\"", "\"channels\"", "\"wishlist\"", "\"clips\"", "\"svcs\""]) {
      expect(all.includes(orig), orig).toBe(false);
    }
  });

  it("duplicates **only the ancestor** when a descendant is also selected, as the subtree comes along", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({ model, scene, targets: nodes("svcs", "wishlist"), toRelativeIn: idToRel });
    expect(plan.ids).toEqual(["svcs-2"]);
    expect(plan.ops).toHaveLength(1);
  });

  it("puts a child of an auto parent (row) **right after the original, without a position**", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const src = model!.nodes.get("channels")!;
    expect(model!.nodes.get(src.parentId!)!.def.layout?.mode).toBe("row"); // Check the premise
    const plan = planDuplicate({ model, scene, targets: nodes("channels"), toRelativeIn: idToRel });
    const op = plan.ops[0] as { node: NodeDef; index?: number; parentId: string | null };
    expect(op.node.position).toBeUndefined(); // W303: writing it would make a dead field
    expect(op.index).toBe(src.orderIndex + 1);
    expect(op.parentId).toBe("svcs");
  });

  it("skips edges and duplicates only the nodes in a mixed selection", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const targets: SelectionTarget[] = [{ kind: "node", id: "user" }, { kind: "edge", id: "user->waf~0" }];
    const plan = planDuplicate({ model, scene, targets, toRelativeIn: idToRel });
    expect(plan.ids).toEqual(["user-2"]);
    expect(plan.skippedEdges).toBe(1);
    expect(describeDuplicate(plan)).toBe("Duplicated: user-2 (skipped 1 edge)");
  });

  it("emits no op and states the reason when only edges are selected", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({ model, scene, targets: [{ kind: "edge", id: "user->waf~0" }], toRelativeIn: idToRel });
    expect(plan.ops).toEqual([]);
    expect(describeDuplicate(plan)).toContain("Edges cannot be duplicated");
  });

  it("goes to the given drop point and parent (the `Alt+drag` path)", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({
      model, scene, targets: nodes("user"), at: { x: 777, y: 888 }, parentId: null, toRelativeIn: idToRel,
    });
    const op = plan.ops[0] as { node: NodeDef };
    expect(op.node.position).toEqual({ x: 777, y: 888 });
  });

  it("appends **at the end** when dropped into another auto parent, where the original order is moot", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({
      model, scene, targets: nodes("user"), parentId: "svcs", at: { x: 1, y: 1 }, toRelativeIn: idToRel,
    });
    const op = plan.ops[0] as { index?: number; node: NodeDef };
    expect(op.index).toBeUndefined(); // Omitted = append at the end
    expect(op.node.position).toBeUndefined(); // svcs is a row
  });

  /**
   * Handling of carried-over positions, checked **in both directions**. The first case below was a real
   * bug (the test caught it): `def` was copied as is, so the position from a free parent followed into
   * an auto parent and became a dead field (W303).
   */
  it("removes the carried-over position when duplicating from free to auto (W303)", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    expect(model!.nodes.get("user")!.def.position).toBeDefined(); // Premise: the original has a position
    const plan = planDuplicate({
      model, scene, targets: nodes("user"), parentId: "svcs", at: { x: 1, y: 1 }, toRelativeIn: idToRel,
    });
    expect((plan.ops[0] as { node: NodeDef }).node.position).toBeUndefined();
  });

  it("assigns a new position from auto to free, or else ELK would place the copy somewhere", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    expect(model!.nodes.get("channels")!.def.position).toBeUndefined(); // Premise: the original has no position
    const plan = planDuplicate({
      model, scene, targets: nodes("channels"), parentId: null, at: { x: 500, y: 600 }, toRelativeIn: idToRel,
    });
    expect((plan.ops[0] as { node: NodeDef }).node.position).toEqual({ x: 500, y: 600 });
  });

  it("keeps `size`, because row/column also respects child sizes", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // Find a node that really has a size, not a synthetic one.
    const sized = [...model!.nodes.values()].find((n) => n.def.size !== undefined && n.def.position !== undefined);
    if (sized === undefined) return; // If the fixture has none, this contract cannot be locked here
    const plan = planDuplicate({
      model, scene, targets: nodes(sized.id), parentId: "svcs", at: { x: 1, y: 1 }, toRelativeIn: idToRel,
    });
    const node = (plan.ops[0] as { node: NodeDef }).node;
    expect(node.size).toEqual(sized.def.size);
    expect(node.position).toBeUndefined();
  });

  it("assigns non-clashing ids when duplicating several at once", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({ model, scene, targets: nodes("user", "waf"), toRelativeIn: idToRel });
    expect(plan.ids).toEqual(["user-2", "waf-2"]);
    expect(new Set(plan.ids).size).toBe(2);
    expect(describeDuplicate(plan)).toBe("Duplicated 2 nodes");
  });

  /**
   * **`level` is the parent of the original**: it cannot be derived from the copy's id (it is not in
   * the document yet, so `model.nodes.get` is undefined). The first wiring fell into exactly that trap,
   * and the level for bake and overlap prediction was always the root (`null`). A self-review caught it,
   * and this test keeps it from slipping back.
   */
  it("level points to the original's parent, a value the copy's id cannot provide", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    // A node inside an auto parent
    expect(planDuplicate({ model, scene, targets: nodes("channels"), toRelativeIn: idToRel }).level).toBe("svcs");
    // A top-level free node
    expect(planDuplicate({ model, scene, targets: nodes("user"), toRelativeIn: idToRel }).level).toBeNull();
    // A nested container
    expect(planDuplicate({ model, scene, targets: nodes("svcs"), toRelativeIn: idToRel }).level).toBe(
      model!.nodes.get("svcs")!.parentId,
    );
    // When drag-duplication names a parent, that is the level
    expect(
      planDuplicate({ model, scene, targets: nodes("user"), parentId: "svcs", at: { x: 1, y: 1 }, toRelativeIn: idToRel }).level,
    ).toBe("svcs");
  });

  it("the level of an empty plan is null", async () => {
    const { model, scene } = await storeOf(fixtureSource);
    expect(planDuplicate({ model, scene, targets: [], toRelativeIn: idToRel }).level).toBeNull();
  });

  it("returns a silent empty plan without a model or for an unknown id", async () => {
    expect(planDuplicate({ model: null, scene: null, targets: nodes("a"), toRelativeIn: idToRel }).ops).toEqual([]);
    const { model, scene } = await storeOf(fixtureSource);
    expect(planDuplicate({ model, scene, targets: nodes("nope"), toRelativeIn: idToRel }).ops).toEqual([]);
  });
});

describe("the duplication result is a valid document", () => {
  it("dispatching yields 0 error diagnostics: no id clashes", async () => {
    const { store, model, scene } = await storeOf(fixtureSource);
    const plan = planDuplicate({
      model, scene, targets: nodes("svcs"),
      toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
    });
    expect(await store.dispatch([...plan.ops])).toBe(true);
    const after = store.getState();
    expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(after.model!.nodes.has("svcs-2")).toBe(true);
    expect(after.model!.nodes.has("wishlist-2")).toBe(true);
  });

  it("keeps producing new ids when **duplicating twice in a row**", async () => {
    const { store } = await storeOf(fixtureSource);
    for (const expected of ["user-2", "user-3"]) {
      const st = store.getState();
      const plan = planDuplicate({
        model: st.model, scene: st.scene, targets: nodes("user"),
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      expect(plan.ids).toEqual([expected]);
      expect(await store.dispatch([...plan.ops])).toBe(true);
    }
    expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });
});
