/**
 * Nudge planner (§4.4): positions for free, order for auto.
 *
 * Contracts locked here:
 * 1. **No positions are written to auto children** (W303); their order moves instead.
 * 2. **The cross axis does nothing**: ↑ in a row must have no effect (forcing a move would make the
 *    result disagree with the direction).
 * 3. **Never past the ends of the list**: do not pollute the undo stack with ops that have nothing to
 *    undo.
 * 4. **Order moves are single selection only**: several would step on each other's indices.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { Vec2 } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "../store/editorStore.js";
import { describeNudge, planNudge } from "./nudgeMove.js";
import type { SelectionTarget } from "../selectionVisibility.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function storeOf() {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return { store, ...store.getState() };
}
const idToRel = (_p: string | null, abs: Vec2): Vec2 => abs;
const nodes = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "node", id }) as const);

async function planOf(targets: SelectionTarget[], dir: "left" | "right" | "up" | "down", step = 1) {
  const { model, scene, writableNodes } = await storeOf();
  return planNudge({ model, scene, targets, dir, step, writable: writableNodes, toRelativeIn: idToRel });
}

describe("free parent: writes positions", () => {
  it("1px to the right", async () => {
    const { model, scene, writableNodes } = await storeOf();
    const r = scene!.nodes.find((n) => n.id === "user")!.rect;
    const plan = planNudge({ model, scene, targets: nodes("user"), dir: "right", step: 1, writable: writableNodes, toRelativeIn: idToRel });
    expect(plan.ops).toEqual([{ op: "node.set", id: "user", field: "position", value: { x: r.x + 1, y: r.y } }]);
    expect(plan.wrotePosition).toBe(true);
    expect(plan.skipped).toBe(0);
  });

  it("Shift moves 10px, and up decreases y", async () => {
    const { model, scene, writableNodes } = await storeOf();
    const r = scene!.nodes.find((n) => n.id === "user")!.rect;
    const plan = planNudge({ model, scene, targets: nodes("user"), dir: "up", step: 10, writable: writableNodes, toRelativeIn: idToRel });
    expect((plan.ops[0] as { value: Vec2 }).value).toEqual({ x: r.x, y: r.y - 10 });
  });

  it("moves all together when several are selected, like alignment", async () => {
    const plan = await planOf(nodes("user", "waf"), "right");
    expect(plan.ops).toHaveLength(2);
    expect(plan.skipped).toBe(0);
  });
});

describe("auto parent: moves the order", () => {
  it("in a row, → is index +1", async () => {
    const { model } = await storeOf();
    const src = model!.nodes.get("channels")!;
    const plan = await planOf(nodes("channels"), "right");
    expect(plan.ops).toEqual([{ op: "node.move", id: "channels", parentId: "svcs", index: src.orderIndex + 1 }]);
    expect(plan.wrotePosition).toBe(false); // No position was written, so no bake either
    expect(plan.reordered).toBe(1);
  });

  it("in a row, ← is index −1", async () => {
    const { model } = await storeOf();
    const src = model!.nodes.get("channels")!;
    const plan = await planOf(nodes("channels"), "left");
    expect((plan.ops[0] as { index: number }).index).toBe(src.orderIndex - 1);
  });

  it("**the cross axis (↑↓) of a row does nothing**: the result must not disagree with the direction", async () => {
    for (const dir of ["up", "down"] as const) {
      const plan = await planOf(nodes("channels"), dir);
      expect(plan.ops, dir).toEqual([]);
      expect(plan.skipped, dir).toBe(1);
      expect(plan.block, dir).toBe("cross-axis");
      expect(describeNudge(plan)).toContain("cross axis");
    }
  });

  it("does not go past either end of the list", async () => {
    const first = await planOf(nodes("series"), "left"); // orderIndex 0
    expect(first.ops).toEqual([]);
    expect(describeNudge(first)).toBe("This is the end of the list");
    const last = await planOf(nodes("clips"), "right"); // Last
    expect(last.ops).toEqual([]);
    expect(last.block).toBe("list-end");
  });

  it("order moves are **single selection only**: with several, skips and states the reason", async () => {
    const plan = await planOf(nodes("channels", "wishlist"), "right");
    expect(plan.ops).toEqual([]);
    expect(plan.skipped).toBe(2);
    expect(plan.block).toBe("multi-auto");
    expect(describeNudge(plan)).toContain("one at a time");
  });
});

describe("guards", () => {
  it("skips edge selections", async () => {
    const plan = await planOf([{ kind: "edge", id: "user->waf~0" }], "right");
    expect(plan.ops).toEqual([]);
    expect(plan.skipped).toBe(1);
    expect(describeNudge(plan)).toContain("select a node");
  });

  it("skips nodes that cannot be written to the source (same guard as #81)", async () => {
    const { model, scene } = await storeOf();
    const plan = planNudge({
      model, scene, targets: nodes("user"), dir: "right", step: 1,
      writable: new Set<string>(), // Nothing can be written
      toRelativeIn: idToRel,
    });
    expect(plan.ops).toEqual([]);
    expect(plan.skipped).toBe(1);
    expect(plan.block).toBe("unwritable");
  });

  it("returns an empty plan without a model or scene", async () => {
    const plan = planNudge({
      model: null, scene: null, targets: nodes("a"), dir: "right", step: 1,
      writable: new Set<string>(), toRelativeIn: idToRel,
    });
    expect(plan).toEqual({ ops: [], wrotePosition: false, reordered: 0, skipped: 0, block: null });
  });

  it("stays quiet on pure success: the banner appears only when something was skipped", async () => {
    expect(describeNudge(await planOf(nodes("user"), "right"))).toBeNull();
  });
});

describe("is the result really a valid document", () => {
  it("dispatching a position move gives 0 diagnostic errors", async () => {
    const { store } = await storeOf();
    const st = store.getState();
    const plan = planNudge({
      model: st.model, scene: st.scene, targets: nodes("user"), dir: "right", step: 10,
      writable: st.writableNodes, toRelativeIn: (p, a) => store.toRelativePositionIn(p, a),
    });
    expect(await store.dispatch([...plan.ops])).toBe(true);
    expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("dispatching an order move really changes the document order", async () => {
    const { store } = await storeOf();
    const st = store.getState();
    const before = st.model!.nodes.get("svcs")!.childIds;
    const plan = planNudge({
      model: st.model, scene: st.scene, targets: nodes("channels"), dir: "right", step: 1,
      writable: st.writableNodes, toRelativeIn: (p, a) => store.toRelativePositionIn(p, a),
    });
    expect(await store.dispatch([...plan.ops])).toBe(true);
    const after = store.getState();
    expect(after.model!.nodes.get("svcs")!.childIds).not.toEqual(before);
    expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    // **Not a single position was created**: an order move leaves no dead field in the file.
    expect(after.source.includes("position")).toBe(st.source.includes("position"));
  });
});

/**
 * Merged key repeats (`times`): used when [[editQueue]] merges not-yet-started inputs into one job.
 * free ignores `times` since the merged distance is already in `step`; auto moves one step per input.
 */
describe("merged repeats: times", () => {
  const plan3 = async (id: string, dir: "left" | "right" | "up" | "down", times: number, step = 1) => {
    const { model, scene, writableNodes } = await storeOf();
    return planNudge({ model, scene, targets: nodes(id), dir, step, times, writable: writableNodes, toRelativeIn: idToRel });
  };

  it("free ignores times: the merged distance is already in step", async () => {
    const { scene } = await storeOf();
    const r = scene!.nodes.find((n) => n.id === "user")!.rect;
    const plan = await plan3("user", "right", 3, 3);
    expect((plan.ops[0] as { value: Vec2 }).value).toEqual({ x: r.x + 3, y: r.y }); // 3, not 9
  });

  it("moves times slots in a row", async () => {
    const plan = await plan3("channels", "right", 2); // 1 → 3
    expect(plan.ops).toEqual([{ op: "node.move", id: "channels", parentId: "svcs", index: 3 }]);
  });

  it("stops at the end when steps overshoot: repeats do not leak out of the list", async () => {
    const plan = await plan3("channels", "right", 9);
    expect((plan.ops[0] as { index: number }).index).toBe(3); // Last slot
  });

  it("does nothing if already at the end, however large times is", async () => {
    const plan = await plan3("clips", "right", 5);
    expect(plan.ops).toEqual([]);
    expect(plan.block).toBe("list-end");
  });
});

describe("merged repeats: grid keeps row units", () => {
  // 0 1 / 2 3 / 4 — cols 2
  const gridSource = [
    "version: 1",
    "nodes:",
    "  - id: g",
    "    layout: {mode: grid, cols: 2}",
    "    children:",
    "      - {id: a}",
    "      - {id: b}",
    "      - {id: c}",
    "      - {id: d}",
    "      - {id: e}",
    "",
  ].join("\n");
  const planGrid = async (id: string, dir: "left" | "right" | "up" | "down", times = 1) => {
    const store = createEditorStore(new MemoryFilePort("g.arch.yaml", gridSource));
    await store.load(gridSource);
    const { model, scene, writableNodes } = store.getState();
    return planNudge({ model, scene, targets: nodes(id), dir, step: 1, times, writable: writableNodes, toRelativeIn: idToRel });
  };

  it("↓ twice is two rows: goes only as many whole rows as fit", async () => {
    expect((await planGrid("a", "down", 2)).ops).toEqual([{ op: "node.move", id: "a", parentId: "g", index: 4 }]);
    // There is no slot two rows below b(1) (5): only one row (3). Clamping to the end index (4) would
    // land in a **different column**.
    expect((await planGrid("b", "down", 2)).ops).toEqual([{ op: "node.move", id: "b", parentId: "g", index: 3 }]);
  });

  it("↑ on the top row does nothing: clamping at the end would turn 'up' into 'left'", async () => {
    const plan = await planGrid("b", "up", 3);
    expect(plan.ops).toEqual([]);
    expect(plan.block).toBe("list-end");
  });
});
