/**
 * Back to auto layout + overlap forecast: backlog #81-D.
 *
 * Since baking (#58, #81) plants positions, there has to be a **way to clear them**, or it is a
 * one-way ticket. This file has two oracles: (1) the reverted document is **byte-identical to the
 * original**, (2) only overlaps newly created at the baked levels are reported.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { NodeId, ResolvedModel, Scene } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import { countSiblingOverlaps, describeNewOverlap } from "./bake.js";
import { planFreeMove } from "./freeMove.js";
import { describeUnbake, planUnbake } from "./unbake.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
  await store.load(src);
  await store.setActiveView(null);
  return store;
}
const M = (s: EditorStore): ResolvedModel => s.getState().model!;
const S = (s: EditorStore): Scene => s.getState().scene!;
const W = (s: EditorStore): ReadonlySet<NodeId> => s.getState().writableNodes;
const rel = (s: EditorStore) => (pid: NodeId | null, abs: { x: number; y: number }) => s.toRelativePositionIn(pid, abs);

describe("planUnbake: clear positions and return to auto layout", () => {
  it("reverting a document baked by dragging makes it **byte-identical to the original**", async () => {
    const s = await loaded();
    const src0 = s.getState().source;
    const cur = S(s).nodes.find((n) => n.id === "app-server")!.rect;
    const move = planFreeMove({
      model: M(s), scene: S(s), writable: W(s), nodeId: "app-server",
      absolute: { x: cur.x + 20, y: cur.y + 20 }, toRelativeIn: rel(s),
    });
    if (!move.ok) throw new Error("move failed");
    await s.dispatch(move.ops);
    expect(s.getState().source).not.toBe(src0);

    // everything baked plus everything turned off: covers both the root level and the cloud level.
    for (const container of [null, "cloud"]) {
      const plan = planUnbake({ model: M(s), nodeId: container ?? "cloud", scope: container === null ? "self" : "children" });
      if (plan.ok) await s.dispatch(plan.ops);
    }
    const child = planUnbake({ model: M(s), nodeId: "app-server", scope: "self" });
    if (child.ok) await s.dispatch(child.ops);

    expect(s.getState().source).toBe(src0);
  });

  it("`self` clears only that node", async () => {
    const s = await loaded();
    const plan = planUnbake({ model: M(s), nodeId: "user", scope: "self" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.count).toBe(1);
    expect(plan.ops).toEqual([{ op: "node.set", id: "user", field: "position", value: undefined }]);
  });

  it("`children` clears **direct children only** and leaves grandchildren alone", async () => {
    const s = await loaded();
    // Plant positions on the children of `svcs`.
    await s.dispatch([
      { op: "node.set", id: "series", field: "position", value: { x: 1, y: 1 } },
      { op: "node.set", id: "channels", field: "position", value: { x: 2, y: 2 } },
      { op: "node.set", id: "nginx", field: "position", value: { x: 3, y: 3 } },
    ]);
    const plan = planUnbake({ model: M(s), nodeId: "svcs", scope: "children" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const ids = plan.ops.map((o) => (o as { id: string }).id);
    expect(ids).toEqual(expect.arrayContaining(["series", "channels"]));
    expect(ids).not.toContain("nginx"); // a child of `app-server`, a sibling of `svcs`
  });

  it("`children` **does not clear the node's own position**: the container has a separate button", async () => {
    const s = await loaded();
    await s.dispatch([
      { op: "node.set", id: "svcs", field: "position", value: { x: 9, y: 9 } },
      { op: "node.set", id: "channels", field: "position", value: { x: 2, y: 2 } },
    ]);
    const plan = planUnbake({ model: M(s), nodeId: "svcs", scope: "children" });
    if (!plan.ok) return;
    expect(plan.ops.map((o) => (o as { id: string }).id)).not.toContain("svcs");
  });

  it("refuses when already on auto layout, so no button does nothing", async () => {
    const s = await loaded();
    const plan = planUnbake({ model: M(s), nodeId: "app-server", scope: "self" });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toBe("none");
  });

  it("refuses a missing node or a missing document", () => {
    expect(planUnbake({ model: null, nodeId: "x", scope: "self" }).ok).toBe(false);
  });

  it("the banner states how many were cleared", async () => {
    const s = await loaded();
    const plan = planUnbake({ model: M(s), nodeId: "user", scope: "self" });
    if (!plan.ok) return;
    expect(describeUnbake(plan)).toContain("1 position");
    expect(describeUnbake(plan)).toContain("auto layout");
  });
});

describe("overlap forecast: the automatic avoidance that baking loses", () => {
  const OVERLAP = [
    "version: 1",
    "nodes:",
    "  - id: box",
    "    children:",
    "      - {id: a, position: {x: 0, y: 0}}",
    "      - {id: b, position: {x: 0, y: 0}}",
    "      - {id: c, position: {x: 400, y: 400}}",
    "",
  ].join("\n");

  it("counts siblings overlapping in the same spot", async () => {
    const s = await loaded(OVERLAP);
    expect(countSiblingOverlaps(M(s), S(s), "box")).toBe(1);
  });

  it("returns 0 when nothing overlaps", async () => {
    const s = await loaded(OVERLAP.replace("{id: b, position: {x: 0, y: 0}}", "{id: b, position: {x: 400, y: 0}}"));
    expect(countSiblingOverlaps(M(s), S(s), "box")).toBe(0);
  });

  it("returns 0 without a document or scene", () => {
    expect(countSiblingOverlaps(null, null, null)).toBe(0);
  });

  it("**exactly touching is not an overlap**: alignment results must not always raise a warning", async () => {
    // `a` is 160×84 at (0,0). Putting `b` at x=160 makes the edges touch exactly.
    const s = await loaded(OVERLAP.replace("{id: b, position: {x: 0, y: 0}}", "{id: b, position: {x: 160, y: 0}}"));
    expect(countSiblingOverlaps(M(s), S(s), "box")).toBe(0);
  });

  it("does not count collapsed containers: their rect is the shrunk card and would raise false alarms", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    children:",
      "      - {id: a, position: {x: 0, y: 0}}",
      "      - id: grp",
      "        collapsed: true",
      "        position: {x: 0, y: 0}",
      "        children: [{id: g1}]",
      "",
    ].join("\n");
    const s = await loaded(src);
    // Same spot, but collapsed, so not counted.
    expect(S(s).nodes.find((n) => n.id === "grp")?.collapsed).toBe(true);
    expect(countSiblingOverlaps(M(s), S(s), "box")).toBe(0);
  });

  it("reports **only an increase**: overlaps that were already there are not this gesture's fault", () => {
    expect(describeNewOverlap(0, 0)).toBeNull();
    expect(describeNewOverlap(2, 2)).toBeNull();
    expect(describeNewOverlap(3, 1)).toBeNull();
    expect(describeNewOverlap(0, 2)).toContain("2 more pairs");
  });

  it("forecasts when a drag covers a sibling, a case with 0 diagnostics", async () => {
    const s = await loaded(OVERLAP.replace("{id: b, position: {x: 0, y: 0}}", "{id: b, position: {x: 400, y: 0}}"));
    const before = countSiblingOverlaps(M(s), S(s), "box");
    expect(before).toBe(0);
    const a = S(s).nodes.find((n) => n.id === "a")!.rect;
    const plan = planFreeMove({
      model: M(s), scene: S(s), writable: W(s), nodeId: "b",
      absolute: { x: a.x, y: a.y }, toRelativeIn: rel(s),
    });
    if (!plan.ok) throw new Error("move failed");
    await s.dispatch(plan.ops);
    const after = countSiblingOverlaps(M(s), S(s), "box");
    expect(after).toBeGreaterThan(before);
    expect(describeNewOverlap(before, after)).toContain("pair of nodes overlaps");
    // And the diagnostics stay quiet, which is why the banner is needed.
    expect(s.getState().diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
  });
});
