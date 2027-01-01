/**
 * A position gesture rearranging the whole document: backlog #81 (03-ux §3.4, §4.4).
 *
 * It started from a user report: *"when I move one component, the rest get rearranged far too much."*
 * Measured (20px drag): `app-server` → 11 siblings shook, the `live-captions` subtree moved **902px**.
 *
 * The oracle of this file is one thing: **"nothing moves except what was dragged"**. It is checked in
 * scene coordinates after dispatching to the real store: this is the kind of defect that shows only
 * when ELK runs again, even if the planner builds plausible ops (#58 was verified the same way for the
 * same reason), so unit-level assertions are not enough.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { NodeId, ResolvedModel, Scene } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import { describeBake, planBake } from "./bake.js";
import { planCreationBake, planFreeMove, planResizeCommit } from "./freeMove.js";
import { planReparent } from "./reparent.js";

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
const rects = (s: EditorStore) => new Map(S(s).nodes.map((n) => [n.id, { ...n.rect }]));

/** The largest movement among **everything except** the dragged node. The oracle of this file. */
function maxDriftExcept(before: ReturnType<typeof rects>, after: ReturnType<typeof rects>, moved: readonly NodeId[]) {
  let worst = { id: "", d: 0 };
  for (const [id, b] of before) {
    if (moved.includes(id)) continue;
    const a = after.get(id);
    if (a === undefined) continue;
    const d = Math.round(Math.hypot(a.x - b.x, a.y - b.y));
    if (d > worst.d) worst = { id, d };
  }
  return worst;
}

describe("planFreeMove: nothing moves except what was dragged", () => {
  it("dragging an auto-placed node by 20px does not shake its siblings: the reason for this item", async () => {
    const s = await loaded();
    const before = rects(s);
    const cur = before.get("app-server")!;
    const plan = planFreeMove({
      model: M(s),
      scene: S(s),
      writable: W(s),
      nodeId: "app-server",
      absolute: { x: cur.x + 20, y: cur.y + 20 },
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(await s.dispatch(plan.ops)).toBe(true);

    // The dragged node and **its descendants** move together (the subtree follows its parent).
    const subtree = ["app-server", "nginx", "svcs", "series", "channels", "wishlist", "clips", "signin"];
    const worst = maxDriftExcept(before, rects(s), subtree);
    expect(worst, `${worst.id} shifted by ${worst.d}px`).toEqual({ id: "", d: 0 });

    // And the dragged node really moved 20px.
    const after = rects(s).get("app-server")!;
    expect([after.x - cur.x, after.y - cur.y]).toEqual([20, 20]);
  });

  it("sending the same op without bake shakes things by 902px (control)", async () => {
    const s = await loaded();
    const before = rects(s);
    const cur = before.get("app-server")!;
    await s.dispatch({
      op: "node.set",
      id: "app-server",
      field: "position",
      value: s.toRelativePosition("app-server", { x: cur.x + 20, y: cur.y + 20 }),
    });
    const subtree = ["app-server", "nginx", "svcs", "series", "channels", "wishlist", "clips", "signin"];
    const worst = maxDriftExcept(before, rects(s), subtree);
    expect(worst.d).toBeGreaterThan(500);
  });

  it("baked positions are **exactly where things are now**: bake itself moves nothing", async () => {
    const s = await loaded();
    const before = rects(s);
    const bake = planBake({
      model: M(s),
      scene: S(s),
      writable: W(s),
      levels: ["app-server"],
      exclude: new Set<NodeId>(),
      toRelativeIn: rel(s),
    });
    expect(bake.bakedCount).toBeGreaterThan(0);
    expect(await s.dispatch(bake.ops)).toBe(true);
    const worst = maxDriftExcept(before, rects(s), []);
    expect(worst).toEqual({ id: "", d: 0 });
  });

  it("an in-place drag emits no op, so a 0px gesture does not pollute history", async () => {
    const s = await loaded();
    // First give it a position, then commit the same spot again.
    const cur = rects(s).get("app-server")!;
    const first = planFreeMove({ model: M(s), scene: S(s), writable: W(s), nodeId: "app-server", absolute: { x: cur.x + 20, y: cur.y }, toRelativeIn: rel(s) });
    if (!first.ok) throw new Error("first move failed");
    await s.dispatch(first.ops);
    const at = rects(s).get("app-server")!;
    const again = planFreeMove({ model: M(s), scene: S(s), writable: W(s), nodeId: "app-server", absolute: { x: at.x, y: at.y }, toRelativeIn: rel(s) });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe("noop");
  });

  it("bake and move are one array, so one undo restores everything (R35)", async () => {
    const s = await loaded();
    const src0 = s.getState().source;
    const cur = rects(s).get("app-server")!;
    const plan = planFreeMove({ model: M(s), scene: S(s), writable: W(s), nodeId: "app-server", absolute: { x: cur.x + 20, y: cur.y + 20 }, toRelativeIn: rel(s) });
    if (!plan.ok) throw new Error("plan failed");
    expect(plan.ops.length).toBeGreaterThan(1); // bake + move
    await s.dispatch(plan.ops);
    await s.undo();
    expect(s.getState().source).toBe(src0);
  });

  it("sends **only one** position op to the dragged node: bake must not write itself again", async () => {
    const s = await loaded();
    const cur = rects(s).get("app-server")!;
    const plan = planFreeMove({
      model: M(s), scene: S(s), writable: W(s), nodeId: "app-server",
      absolute: { x: cur.x + 20, y: cur.y }, toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    const mine = plan.ops.filter((o) => o.op === "node.set" && o.field === "position" && (o as { id: string }).id === "app-server");
    expect(mine).toHaveLength(1);
  });

  it("shows no banner when there was nothing to bake and nothing that failed to bake", () => {
    expect(describeBake({ ops: [], bakedCount: 0, skipped: [] })).toBeNull();
    expect(describeBake({ ops: [], bakedCount: 2, skipped: [] })).toContain("2 positions");
    expect(describeBake({ ops: [], bakedCount: 0, skipped: ["tpl"] })).toContain("could not be fixed");
  });
});

describe("planResizeCommit: the exclusion is not 'the dragged node' but 'the node that writes position'", () => {
  it("if the origin does not move, **bakes itself too**, or it would jump", async () => {
    const s = await loaded();
    const plan = planResizeCommit({
      model: M(s),
      scene: S(s),
      writable: W(s),
      nodeId: "app-server",
      sizeOp: { op: "node.set", id: "app-server", field: "size", value: { w: 1100, h: 400 } },
      origin: null,
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const bakedIds = plan.bake.ops.map((o) => (o as { id: string }).id);
    expect(bakedIds).toContain("app-server");
  });

  it("excludes itself when the origin is written: the same node must not get two ops", async () => {
    const s = await loaded();
    const cur = rects(s).get("app-server")!;
    const plan = planResizeCommit({
      model: M(s),
      scene: S(s),
      writable: W(s),
      nodeId: "app-server",
      sizeOp: null,
      origin: { x: cur.x - 10, y: cur.y },
      toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    const positionOps = plan.ops.filter((o) => o.op === "node.set" && o.field === "position");
    const ids = positionOps.map((o) => (o as { id: string }).id);
    expect(new Set(ids).size).toBe(ids.length); // No duplicates
    expect(ids.filter((id) => id === "app-server")).toHaveLength(1);
  });

  it("rejects when nothing changed", async () => {
    const s = await loaded();
    const plan = planResizeCommit({
      model: M(s), scene: S(s), writable: W(s), nodeId: "app-server", sizeOp: null, origin: null, toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(false);
  });
});

describe("planReparent: bakes both chains together", () => {
  it("bakes both the old and new parent, writing overlapping ancestors only once", async () => {
    const s = await loaded();
    const cur = rects(s).get("nginx")!;
    const plan = planReparent({
      model: M(s),
      scene: S(s),
      writable: W(s),
      nodeId: "nginx",
      parentId: "cloud", // app-server → cloud (the ancestor chains overlap)
      anchor: { x: cur.x, y: cur.y },
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const ids = plan.ops.filter((o) => o.op === "node.set" && o.field === "position").map((o) => (o as { id: string }).id);
    expect(new Set(ids).size).toBe(ids.length); // Check the dedupe
    expect(plan.bake.bakedCount).toBeGreaterThan(0);
    // The moved node's position is written by the main op, not by bake.
    expect(plan.bake.ops.map((o) => (o as { id: string }).id)).not.toContain("nginx");
  });

  it("does not bake the moved subtree: it is reinterpreted in the new parent's frame", async () => {
    const s = await loaded();
    const cur = rects(s).get("svcs")!;
    const plan = planReparent({
      model: M(s), scene: S(s), writable: W(s), nodeId: "svcs", parentId: "cloud",
      anchor: { x: cur.x, y: cur.y }, toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    const baked = plan.bake.ops.map((o) => (o as { id: string }).id);
    for (const child of ["series", "channels", "wishlist", "clips"]) expect(baked).not.toContain(child);
  });

  /**
   * These three are the oracle for reparenting. `signin` (no position) moves from `app-server` to `cloud`:
   * a layout where both **the level of the parent left** (the sibling `svcs` of `app-server`) and **the
   * level of the parent entered** (the siblings `encoder-host`, `live-captions`, `rds` in `cloud`) can shake.
   */
  it("nothing but the moved node moves, checked with a real dispatch", async () => {
    const s = await loaded();
    const before = rects(s);
    const cur = before.get("signin")!;
    const plan = planReparent({
      model: M(s), scene: S(s), writable: W(s), nodeId: "signin", parentId: "cloud",
      anchor: { x: cur.x, y: cur.y }, toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(await s.dispatch(plan.ops)).toBe(true);
    const worst = maxDriftExcept(before, rects(s), ["signin"]);
    expect(worst, `${worst.id} shifted by ${worst.d}px`).toEqual({ id: "", d: 0 });
  });

  it("also bakes siblings at **the old parent's level**, which drift if only the new chain is baked", async () => {
    const s = await loaded();
    const cur = rects(s).get("signin")!;
    const plan = planReparent({
      model: M(s), scene: S(s), writable: W(s), nodeId: "signin", parentId: "cloud",
      anchor: { x: cur.x, y: cur.y }, toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    const baked = plan.bake.ops.map((o) => (o as { id: string }).id);
    expect(baked, "siblings at the level it left (app-server)").toContain("svcs");
    expect(baked, "siblings at the level it entered (cloud)").toContain("encoder-host");
  });

  /**
   * In the tests above the new parent is an **ancestor** of the old one, so walking one chain happens to
   * cover everything. This is the layout where the chains really split: moving `signin` (inside
   * `app-server`) into the **sibling container** `encoder-host`, the child `encoder` of `encoder-host` is **only
   * in the new chain**.
   */
  it("when the chains split, both must be walked: walking one misses `encoder`", async () => {
    const s = await loaded();
    const before = rects(s);
    const cur = before.get("signin")!;
    const plan = planReparent({
      model: M(s), scene: S(s), writable: W(s), nodeId: "signin", parentId: "encoder-host",
      anchor: { x: cur.x, y: cur.y }, toRelativeIn: rel(s),
    });
    expect(plan.ok, plan.ok ? "" : plan.message).toBe(true);
    if (!plan.ok) return;
    const baked = plan.bake.ops.map((o) => (o as { id: string }).id);
    expect(baked, "siblings only on the new parent chain").toContain("encoder");
    expect(baked, "siblings only on the old parent chain").toContain("svcs");
  });

  it("does not bake the moved node itself: the main op writes the position", async () => {
    const s = await loaded();
    const cur = rects(s).get("signin")!;
    const plan = planReparent({
      model: M(s), scene: S(s), writable: W(s), nodeId: "signin", parentId: "cloud",
      anchor: { x: cur.x, y: cur.y }, toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    const mine = plan.ops.filter((o) => o.op === "node.set" && o.field === "position" && (o as { id: string }).id === "signin");
    expect(mine).toHaveLength(1);
    expect(plan.bake.ops.map((o) => (o as { id: string }).id)).not.toContain("signin");
  });

  it("without `scene` and `writable`, behaves as before with no bake", async () => {
    const s = await loaded();
    const plan = planReparent({
      model: M(s), nodeId: "nginx", parentId: "cloud", anchor: { x: 0, y: 0 }, toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    expect(plan.bake.bakedCount).toBe(0);
  });
});

describe("planCreationBake: creation also bakes siblings", () => {
  it("creating in a free parent bakes that level", async () => {
    const s = await loaded();
    const bake = planCreationBake({ model: M(s), scene: S(s), writable: W(s), parentId: "cloud", toRelativeIn: rel(s) });
    expect(bake.bakedCount).toBeGreaterThan(0);
  });

  it("creating in an auto parent still bakes **the free ancestor levels**, as auto sizes spread upward", async () => {
    const s = await loaded();
    const bake = planCreationBake({ model: M(s), scene: S(s), writable: W(s), parentId: "svcs", toRelativeIn: rel(s) });
    const ids = bake.ops.map((o) => (o as { id: string }).id);
    // `svcs` itself (a child at an auto level) is not baked, but the free level above it is.
    expect(ids).not.toContain("channels");
    expect(bake.bakedCount).toBeGreaterThan(0);
  });

  it("returns an empty plan without a document", () => {
    const bake = planCreationBake({ model: null, scene: null, writable: new Set(), parentId: null, toRelativeIn: (_p, a) => a });
    expect(bake).toEqual({ ops: [], bakedCount: 0, skipped: [] });
  });
});
