/**
 * Grouping and ungrouping: backlog #59.
 *
 * **Bytes are the real oracle of this feature.** The composed workaround moves subtrees with
 * `node.move`; if io falls back to reserialising, dispatch succeeds and diagnostics stay at 0 while
 * **comments and notation disappear**. A tree comparison does not show that failure.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { validate, type NodeDef, type ResolvedModel, type Scene, type Vec2 } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { contentOffset, resolveOptions, toLayoutOptions } from "@archflow/layout";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { groupScope, planGroup, planUngroup } from "./grouping.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
  await store.load(src);
  return store;
}
const M = (s: EditorStore): ResolvedModel => s.getState().model!;
const S = (s: EditorStore): Scene => s.getState().scene!;
const W = (s: EditorStore): ReadonlySet<string> => s.getState().writableNodes;
const sel = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "node", id }));
const reErrors = (s: EditorStore) =>
  validate(parseDocument(s.getState().source).data).diagnostics.filter((d) => d.severity === "error");

/** Computes offsets with the **same** layout options the store uses (no literal 16, see #35). */
const offsetOf = (s: EditorStore) => {
  const opts = resolveOptions(toLayoutOptions(s.getState().doc?.defaults?.layout));
  return (def: Readonly<NodeDef>): Vec2 => contentOffset(def, opts);
};

const group = (s: EditorStore, ids: string[], label?: string) =>
  planGroup({
    writable: W(s),
    model: M(s),
    scene: S(s),
    targets: sel(...ids),
    ...(label === undefined ? {} : { label }),
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
    contentOffsetOf: offsetOf(s),
  });

const ungroup = (s: EditorStore, id: string) =>
  planUngroup({
    model: M(s),
    scene: S(s),
    doc: s.getState().doc,
    containerId: id,
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
  });

/** Absolute rect snapshot, for judging displacement. */
const rects = (s: EditorStore) => new Map(S(s).nodes.map((n) => [n.id, { ...n.rect }]));

/**
 * A document where siblings **all have positions**: `bakeTargets` is an empty array.
 *
 * This is needed to talk about round-trip bytes: bake is an **intended permanent change** that writes
 * positions of unpositioned siblings into the document (same as alignment), so ungrouping does not
 * revert it. Only the structural round trip, without that noise, is examined.
 */
const NO_BAKE = [
  "version: 1",
  "nodes:",
  "  - id: box",
  "    position: {x: 0, y: 0}",
  "    size: {w: 600, h: 400}",
  "    children:",
  "      - {id: a, position: {x: 0, y: 0}}",
  "      - {id: b, position: {x: 300, y: 0}}",
  "      - {id: c, position: {x: 0, y: 200}}",
  "",
].join("\n");

describe("groupScope: four of the five guards", () => {
  it("rejects fewer than two", async () => {
    const s = await loaded();
    expect(groupScope({ model: M(s), scene: S(s), targets: sel("rds") }).ok).toBe(false);
  });

  it("rejects different parents, which **the composed path simply lets through**", async () => {
    const s = await loaded();
    const r = groupScope({ model: M(s), scene: S(s), targets: sel("rds", "nginx") });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("mixed-parent");
  });

  it("rejects inside a row/column parent, where absolute child positions cannot be kept", async () => {
    const s = await loaded();
    const r = groupScope({ model: M(s), scene: S(s), targets: sel("channels", "wishlist") });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("managed");
  });

  it("free siblings pass", async () => {
    const s = await loaded();
    const r = groupScope({ model: M(s), scene: S(s), targets: sel("rds", "encoder-host") });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.parentId).toBe("cloud");
  });
});

describe("planGroup: byte preservation is the contract", () => {
  it("comments and flow notation stay **exactly as in the source**", async () => {
    const s = await loaded();
    const p = group(s, ["svcs", "signin"]);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(await s.dispatch(p.ops)).toBe(true);
    const src = s.getState().source;
    // Comments inside the moved subtree must survive **down to the column alignment**.
    expect(src).toContain("# ← row band: order only, no positions");
    expect(reErrors(s)).toEqual([]);
  });

  it("(control) composing a move into an empty container reserialises, hence io's placeholder fallback", async () => {
    const s = await loaded();
    const before = s.getState().source;
    // Built by hand with `children: []`, bypassing the planner: this is the path we avoid.
    await s.dispatch([
      { op: "node.add", parentId: "cloud", index: 0, node: { id: "bad", children: [] } as NodeDef },
      { op: "node.move", id: "rds", parentId: "bad" },
    ]);
    const after = s.getState().source;
    expect(after).not.toBe(before);
    // The original one-line flow of rds does not survive.
    const hadInline = /- \{id: rds,[^\n]*variant: aws\}/.test(before);
    expect(hadInline).toBe(true);
    expect(/- \{id: rds,[^\n]*variant: aws\}/.test(after), "the notation breaks without a placeholder").toBe(false);
  });

  it("keeps children's absolute positions: 0px displacement", async () => {
    const s = await loaded();
    const before = rects(s);
    const p = group(s, ["rds", "encoder-host"]);
    if (!p.ok) throw new Error("plan failed");
    expect(await s.dispatch(p.ops)).toBe(true);
    const after = rects(s);
    for (const [id, b] of before) {
      const a = after.get(id);
      if (a === undefined) continue;
      expect({ id, x: a.x, y: a.y }, id).toEqual({ id, x: b.x, y: b.y });
    }
  });

  it("undo restores the original **bytes**", async () => {
    const s = await loaded();
    const src = s.getState().source;
    const p = group(s, ["rds", "encoder-host"]);
    if (!p.ok) throw new Error("plan failed");
    await s.dispatch(p.ops);
    expect(s.getState().source).not.toBe(src);
    await s.undo();
    expect(s.getState().source).toBe(src);
    expect(s.getState().dirty).toBe(false);
  });

  it("op list shape: the only structural op is `node.wrap`, and ids are in document order (#67)", async () => {
    const s = await loaded();
    // Deliberately given in **reverse order**: the planner must sort into document order.
    const p = group(s, ["live-captions", "rds"]);
    if (!p.ok) throw new Error("plan failed");
    const structural = p.ops.filter((o) => o.op !== "node.set");
    expect(structural).toEqual([{ op: "node.wrap", ids: ["rds", "live-captions"], container: { id: p.containerId, label: "Group" } }]);
    // The container goes where the first selected item was.
    const rdsIdx = M(s).nodes.get("rds")!.orderIndex;
    expect(await s.dispatch(p.ops)).toBe(true);
    expect(M(s).nodes.get(p.containerId)!.orderIndex).toBe(rdsIdx);
  });

  it("a comment above a grouped item follows it into the group (composed, it stayed on the next one) (#67)", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    position: {x: 0, y: 0}",
      "    size: {w: 600, h: 400}",
      "    children:",
      "      # a note",
      "      - {id: a, position: {x: 0, y: 0}}",
      "      - {id: b, position: {x: 300, y: 0}}",
      "      # c note",
      "      - {id: c, position: {x: 0, y: 200}}",
      "",
    ].join("\n");
    const s = await loaded(src);
    const p = group(s, ["a", "b"]);
    if (!p.ok) throw new Error("plan failed");
    expect(await s.dispatch(p.ops)).toBe(true);
    const out = s.getState().source;
    expect(out).toMatch(/children:\n {10}# a note\n {10}- \{id: a,/);
    expect(out).toMatch(/ {6}# c note\n {6}- \{id: c,/);
    expect(out).not.toContain("-tmp");
    await s.undo();
    expect(s.getState().source).toBe(src);
  });

  it("**the round trip breaks if selection order is not kept**: why the sort guard exists", async () => {
    // Uses a document where siblings all have positions, so **bake is 0**: the `position` left by bake is
    // an intended permanent change like alignment, and is noise when discussing round-trip bytes.
    const s = await loaded(NO_BAKE);
    const src = s.getState().source;
    const p = group(s, ["b", "a"]); // Document order is a → b
    if (!p.ok) throw new Error("plan failed");
    await s.dispatch(p.ops);
    const gid = p.containerId;
    const u = ungroup(s, gid);
    expect(u.ok).toBe(true);
    if (!u.ok) return;
    await s.dispatch(u.ops);
    // Without sorting, the order of a and b would swap and the bytes would differ.
    expect(s.getState().source).toBe(src);
  });

  it("the container id does not clash", async () => {
    const src = "version: 1\nnodes: [{id: group}, {id: a}, {id: b}]\n";
    const s = await loaded(src);
    const p = group(s, ["a", "b"]);
    if (!p.ok) throw new Error("plan failed");
    expect(p.containerId).not.toBe("group");
    expect(await s.dispatch(p.ops)).toBe(true);
    expect(reErrors(s)).toEqual([]);
  });

  it("takes `contentOffset` by injection, with 0 displacement even in documents with other padding", async () => {
    // Using the literal 16 would be off by (24,24) here (the defect #35 fixed).
    const src = [
      "version: 1",
      "defaults: {layout: {padding: 40}}",
      "nodes:",
      "  - id: box",
      "    children:",
      "      - {id: a, position: {x: 0, y: 0}}",
      "      - {id: b, position: {x: 300, y: 0}}",
      "",
    ].join("\n");
    const s = await loaded(src);
    const before = rects(s);
    const p = group(s, ["a", "b"]);
    if (!p.ok) throw new Error("plan failed");
    await s.dispatch(p.ops);
    const after = rects(s);
    for (const id of ["a", "b"]) {
      expect({ id, ...after.get(id)! }, id).toMatchObject({ x: before.get(id)!.x, y: before.get(id)!.y });
    }
  });
});

describe("planUngroup", () => {
  it("lifts children to the grandparent and deletes the container", async () => {
    const s = await loaded();
    const p = ungroup(s, "svcs");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.promotedCount).toBe(4);
    expect(await s.dispatch(p.ops)).toBe(true);
    expect(M(s).nodes.has("svcs")).toBe(false);
    expect(M(s).nodes.get("channels")?.parentId).toBe("app-server");
    expect(reErrors(s)).toEqual([]);
  });

  it("also deletes edges that pointed to the container: leaving them is E201", async () => {
    const s = await loaded();
    const p = ungroup(s, "svcs");
    if (!p.ok) throw new Error("plan failed");
    expect(p.removedEdges.length).toBeGreaterThan(0);
    await s.dispatch(p.ops);
    expect(reErrors(s)).toEqual([]);
  });

  it("**without the shadow model, edges pointing to the children are deleted too**", async () => {
    // The stock fixture passes by coincidence: a variant with one more edge on a child is needed.
    const src = fixture.replace(
      '  - "svcs -> rds          : data"',
      '  - "svcs -> rds          : data"\n  - "series -> rds     : data"',
    );
    expect(src).not.toBe(fixture);
    const s = await loaded(src);
    const p = ungroup(s, "svcs");
    if (!p.ok) throw new Error("plan failed");
    // series **moves up** to the grandparent, so that edge must survive.
    expect(p.removedEdges).not.toContain("series->rds~0");
    await s.dispatch(p.ops);
    expect(reErrors(s)).toEqual([]);
    expect(s.getState().source).toContain("series -> rds");
  });

  it("rejects a container without children and a leaf", async () => {
    const s = await loaded();
    expect(ungroup(s, "rds").ok).toBe(false);
    expect(ungroup(s, "nope").ok).toBe(false);
  });

  it("group → ungroup round trip is **byte identical** (when there is no bake)", async () => {
    const s = await loaded(NO_BAKE);
    const src = s.getState().source;
    const p = group(s, ["a", "b"]);
    if (!p.ok) throw new Error("plan failed");
    await s.dispatch(p.ops);
    const u = ungroup(s, p.containerId);
    if (!u.ok) throw new Error("ungroup failed");
    await s.dispatch(u.ops);
    expect(s.getState().source).toBe(src);
  });

  it("op order: `node.remove` must come after every `node.move`", async () => {
    const s = await loaded();
    const p = ungroup(s, "svcs");
    if (!p.ok) throw new Error("plan failed");
    const lastMove = p.ops.map((o) => o.op).lastIndexOf("node.move");
    const removeAt = p.ops.findIndex((o) => o.op === "node.remove" && (o as { id: string }).id === "svcs");
    expect(removeAt).toBeGreaterThan(lastMove);
  });
});
