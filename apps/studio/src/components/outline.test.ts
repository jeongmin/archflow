/**
 * Outline tree model (03-ux §1.3 tab B): row list, drop zones, drop resolution, edge list.
 *
 * The quietest failure in tree DnD is the **insertion index**. The `node.move` index is relative to
 * the list after removal (core does remove → insert), so passing the row index as is inserts one slot
 * early when moving down within the same parent. The canvas blocked this structurally with the
 * `exclude` of `insertionAt` (#42), and the tree must have the same property, so a sweep locks it
 * here.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import type { NodeId } from "@archflow/core";
import { createEditorStore } from "../store/editorStore.js";
import { allContainers, edgeRows, outlineRows, resolveDrop, withAncestorsExpanded, zoneAt } from "./outline.js";
import { planReparent } from "./reparent.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loadedStore() {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return store;
}
type Store = Awaited<ReturnType<typeof loadedStore>>;
const st = (s: Store) => s.getState();
const rowsOf = (s: Store, expanded?: ReadonlySet<NodeId>) =>
  outlineRows({
    model: st(s).model,
    scene: st(s).scene,
    expanded: expanded ?? allContainers(st(s).model),
    manualHidden: st(s).viewState.hidden,
  });

describe("outlineRows", () => {
  it("flattens the document hierarchy in DFS parent-first order", async () => {
    const store = await loadedStore();
    const rows = rowsOf(store);
    const ids = rows.map((r) => r.id);
    // Parents come before children
    const model = st(store).model!;
    for (const r of rows) {
      const p = model.nodes.get(r.id)!.parentId;
      if (p !== null) expect(ids.indexOf(p), r.id).toBeLessThan(ids.indexOf(r.id));
    }
    // Every node of the document is present (all expanded)
    expect(rows.length).toBe(model.nodes.size);
  });

  it("depth equals the number of ancestors", async () => {
    const store = await loadedStore();
    const model = st(store).model!;
    for (const r of rowsOf(store)) {
      let d = 0;
      for (let p = model.nodes.get(r.id)!.parentId; p !== null; p = model.nodes.get(p)!.parentId) d++;
      expect(d, r.id).toBe(r.depth);
    }
  });

  it("omits descendants of a collapsed container, **including grandchildren**", async () => {
    const store = await loadedStore();
    const all = allContainers(st(store).model);
    const collapsed = new Set(all);
    collapsed.delete("cloud"); // cloud ⊃ app-server ⊃ svcs
    const ids = rowsOf(store, collapsed).map((r) => r.id);
    expect(ids).toContain("cloud");
    expect(ids).not.toContain("app-server");
    expect(ids).not.toContain("svcs");
  });

  it("**an empty container is still a container**: judged by declaration (the children key)", async () => {
    const store = await loadedStore();
    await store.dispatch([{ op: "node.add", parentId: null, node: { id: "empty-box", children: [] } }]);
    const row = rowsOf(store).find((r) => r.id === "empty-box");
    expect(row?.container).toBe(true); // Judged by scene.isContainer it would be false
    expect(row?.childCount).toBe(0);
  });

  it("uses the id when the label is omitted; the icon is the value the scene resolved", async () => {
    const store = await loadedStore();
    const rows = rowsOf(store);
    const scene = st(store).scene!;
    for (const r of rows) {
      const sn = scene.nodes.find((n) => n.id === r.id)!;
      expect(r.label, r.id).toBe(st(store).model!.nodes.get(r.id)!.def.label ?? r.id);
      if (sn.icon !== undefined && sn.icon !== "") expect(r.icon, r.id).toBe(sn.icon);
    }
  });

  it("manual hide sets both `manuallyHidden` and `hidden`; descendants get only hidden", async () => {
    const store = await loadedStore();
    await store.toggleHidden("svcs");
    const rows = rowsOf(store);
    const svcs = rows.find((r) => r.id === "svcs")!;
    expect(svcs.manuallyHidden).toBe(true);
    expect(svcs.hidden).toBe(true);
    const child = st(store).model!.nodes.get("svcs")!.childIds[0]!;
    const childRow = rows.find((r) => r.id === child)!;
    // Descendants are hidden too but **not targeted directly**: the eye icon must show targeting
    expect(childRow.hidden).toBe(true);
    expect(childRow.manuallyHidden).toBe(false);
  });

  it("returns an empty list without a model", () => {
    expect(outlineRows({ model: null, scene: null, expanded: new Set() })).toEqual([]);
  });

  /**
   * Descendants of a container with document `collapsed: true` are **not in the scene at all**: layout
   * creates no rect, so `compileNodes` omits the `SceneNode`. The fixtures lack this condition (all
   * `collapsed: false`), so the golden tests were silent, and `hidden: sn?.hidden ?? false` answered
   * "visible", drawing **nodes not on the canvas exactly like nodes that are**. Review caught this by
   * measurement.
   */
  it("marks nodes not in the scene (document-collapsed descendants) as `hidden`, not visible by default", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    label: Box",
      "    position: [900, 600]",
      "    collapsed: true",
      "    children:",
      "      - {id: inner, label: Inner, position: [40, 30]}",
      "  - {id: other, label: Other, position: [40, 40]}",
      "",
    ].join("\n");
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", src));
    await store.load(src);
    // Precondition: inner is not in the scene
    expect(st(store).scene!.nodes.map((n) => n.id)).not.toContain("inner");
    const rows = rowsOf(store);
    expect(rows.map((r) => r.id)).toContain("inner"); // The row exists (tree expansion is independent of canvas collapse)
    expect(rows.find((r) => r.id === "inner")!.hidden, "not in the scene = not drawn").toBe(true);
    expect(rows.find((r) => r.id === "other")!.hidden).toBe(false);
  });

  it("moving a document-collapsed descendant does **not** reinterpret its position (916px jump bug)", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    label: Box",
      "    position: [900, 600]",
      "    collapsed: true",
      "    children:",
      "      - {id: inner, label: Inner, position: [40, 30]}",
      "  - {id: other, label: Other, position: [40, 40]}",
      "",
    ].join("\n");
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", src));
    await store.load(src);
    const target = resolveDrop({ model: st(store).model, dragId: "inner", rowId: null, zone: "into" })!;
    const plan = planReparent({
      model: st(store).model,
      nodeId: "inner",
      parentId: target.parentId,
      index: target.index,
      anchor: null, // The value the outline gives, since there is no scene rect
      toRelativeIn: (pp, a) => store.toRelativePositionIn(pp, a),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    // If the stale `{x:40,y:30}` remained, it would read as top-level (40,30), over `other`(40,40)
    expect(st(store).model!.nodes.get("inner")!.def.position).toBeUndefined();
    const inner = st(store).scene!.nodes.find((n) => n.id === "inner")!.rect;
    const other = st(store).scene!.nodes.find((n) => n.id === "other")!.rect;
    expect(inner.x === other.x && inner.y === other.y, "two nodes do not land on the same spot").toBe(false);
  });
});

describe("emits no op for an in-place drop (prevents undo pollution)", () => {
  it("rejects as `noop` a drop onto its original slot under the same parent", async () => {
    const store = await loadedStore();
    const kids = st(store).model!.nodes.get("svcs")!.childIds;
    const first = kids[0]!;
    const second = kids[1]!;
    // First child into the **before of the next sibling** = its original slot
    const t1 = resolveDrop({ model: st(store).model, dragId: first, rowId: second, zone: "before" })!;
    const p1 = planReparent({
      model: st(store).model,
      nodeId: first,
      parentId: t1.parentId,
      index: t1.index,
      toRelativeIn: (pp, a) => store.toRelativePositionIn(pp, a),
    });
    expect(p1.ok).toBe(false);
    expect(!p1.ok && p1.reason).toBe("noop");

    // Last child into the parent's `into` (= end) = its original slot
    const last = kids[kids.length - 1]!;
    const t2 = resolveDrop({ model: st(store).model, dragId: last, rowId: "svcs", zone: "into" })!;
    const p2 = planReparent({
      model: st(store).model,
      nodeId: last,
      parentId: t2.parentId,
      index: t2.index,
      toRelativeIn: (pp, a) => store.toRelativePositionIn(pp, a),
    });
    expect(!p2.ok && p2.reason).toBe("noop");
  });

  it("does not reject drops that really move something (guards against over-blocking)", async () => {
    const store = await loadedStore();
    const kids = st(store).model!.nodes.get("svcs")!.childIds;
    const t = resolveDrop({ model: st(store).model, dragId: kids[0]!, rowId: kids[2]!, zone: "after" })!;
    const p = planReparent({
      model: st(store).model,
      nodeId: kids[0]!,
      parentId: t.parentId,
      index: t.index,
      toRelativeIn: (pp, a) => store.toRelativePositionIn(pp, a),
    });
    expect(p.ok).toBe(true);
  });

  it("keeps history clean even through the store", async () => {
    const store = await loadedStore();
    expect(st(store).canUndo).toBe(false);
    const kids = st(store).model!.nodes.get("svcs")!.childIds;
    const t = resolveDrop({ model: st(store).model, dragId: kids[0]!, rowId: kids[1]!, zone: "before" })!;
    const p = planReparent({
      model: st(store).model,
      nodeId: kids[0]!,
      parentId: t.parentId,
      index: t.index,
      toRelativeIn: (pp, a) => store.toRelativePositionIn(pp, a),
    });
    if (p.ok) await store.dispatch(p.ops); // If rejected, do nothing
    expect(st(store).canUndo, "nothing to undo after dropping in place").toBe(false);
    expect(st(store).dirty).toBe(false);
  });
});

describe("manual hide is reconciled with the model", () => {
  it("drops hidden nodes that leave the document from the set, leaving no irreversible counter", async () => {
    const store = await loadedStore();
    await store.toggleHidden("clips");
    expect(st(store).viewState.hidden?.has("clips")).toBe(true);
    // Delete that node from the document: with no outline row, the eye icon cannot revert it
    await store.dispatch({ op: "node.remove", id: "clips" });
    expect(st(store).viewState.hidden?.has("clips"), "an orphan id would leave the status bar at `1 hidden` forever").toBe(false);
    expect(st(store).viewState.hidden?.size).toBe(0);
  });

  it("the same holds when undo removes the node", async () => {
    const store = await loadedStore();
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "temp", label: "T" } });
    await store.toggleHidden("temp");
    expect(st(store).viewState.hidden?.size).toBe(1);
    await store.undo();
    expect(st(store).viewState.hidden?.size).toBe(0);
  });

  it("does not touch live ids: an unrelated edit must not undo the hide", async () => {
    const store = await loadedStore();
    await store.toggleHidden("clips");
    await store.dispatch({ op: "node.set", id: "encoder", field: "label", value: "crm2" });
    expect(st(store).viewState.hidden?.has("clips")).toBe(true);
  });
});

describe("zoneAt", () => {
  it("splits a container 25/50/25", () => {
    const o = { canAcceptInto: true, suppressAfter: false };
    expect(zoneAt(0.1, o)).toBe("before");
    expect(zoneAt(0.5, o)).toBe("into");
    expect(zoneAt(0.9, o)).toBe("after");
  });

  it("folds into top and bottom halves for a leaf, which has no 'inside'", () => {
    const o = { canAcceptInto: false, suppressAfter: false };
    expect(zoneAt(0.4, o)).toBe("before");
    expect(zoneAt(0.6, o)).toBe("after");
    expect(zoneAt(0.5, o)).toBe("after"); // The boundary goes to the bottom
  });

  it("absorbs the bottom band of an expanded container into `into` so preview and result agree", () => {
    expect(zoneAt(0.9, { canAcceptInto: true, suppressAfter: true })).toBe("into");
    expect(zoneAt(0.1, { canAcceptInto: true, suppressAfter: true })).toBe("before"); // The top band stays as is
  });
});

describe("resolveDrop", () => {
  it("`into` = the end of that container", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const n = model!.nodes.get("svcs")!.childIds.length;
    expect(resolveDrop({ model, dragId: "nginx", rowId: "svcs", zone: "into" })).toEqual({ parentId: "svcs", index: n });
  });

  it("`before`/`after` = sibling slot of the target", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const kids = model!.nodes.get("svcs")!.childIds;
    const second = kids[1]!;
    expect(resolveDrop({ model, dragId: "nginx", rowId: second, zone: "before" })).toEqual({ parentId: "svcs", index: 1 });
    expect(resolveDrop({ model, dragId: "nginx", rowId: second, zone: "after" })).toEqual({ parentId: "svcs", index: 2 });
  });

  it("**counts the index after removing the dragged node**, so a same-parent move is not one slot early", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const kids = model!.nodes.get("svcs")!.childIds; // [a, b, c, d]
    const a = kids[0]!;
    const c = kids[2]!;
    // Move a after c: the list after removal is [b, c, d], so after c = 2
    expect(resolveDrop({ model, dragId: a, rowId: c, zone: "after" })).toEqual({ parentId: "svcs", index: 2 });
    // Forgetting the removal gives 3 and inserts after d: this value catches that mistake
  });

  it("index is an integer in 0…sibling count for every (drag, target, zone) combination under one parent", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const kids = model!.nodes.get("svcs")!.childIds;
    for (const drag of kids) {
      for (const row of kids) {
        for (const zone of ["before", "after"] as const) {
          const r = resolveDrop({ model, dragId: drag, rowId: row, zone });
          if (r === null) continue; // Onto itself: rejection is correct
          expect(Number.isInteger(r.index), `${drag}/${row}/${zone}`).toBe(true);
          expect(r.index, `${drag}/${row}/${zone}`).toBeGreaterThanOrEqual(0);
          expect(r.index, `${drag}/${row}/${zone}`).toBeLessThanOrEqual(kids.length - 1);
        }
      }
    }
  });

  it("rejects dropping into itself or its own descendants (cycle)", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    expect(resolveDrop({ model, dragId: "cloud", rowId: "cloud", zone: "into" })).toBeNull();
    expect(resolveDrop({ model, dragId: "cloud", rowId: "app-server", zone: "into" })).toBeNull();
    expect(resolveDrop({ model, dragId: "cloud", rowId: "svcs", zone: "into" })).toBeNull();
    // Sibling slots of a descendant are rejected too: the parent is inside its own subtree
    expect(resolveDrop({ model, dragId: "cloud", rowId: "svcs", zone: "before" })).toBeNull();
  });

  it("rejects the top and bottom bands of its own row: moving to the end would be an unintended reorder", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    expect(resolveDrop({ model, dragId: "nginx", rowId: "nginx", zone: "before" })).toBeNull();
    expect(resolveDrop({ model, dragId: "nginx", rowId: "nginx", zone: "after" })).toBeNull();
  });

  it("empty area (rowId null) = top-level end, count excluding itself", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const roots = model!.rootIds;
    expect(resolveDrop({ model, dragId: "nginx", rowId: null, zone: "into" })).toEqual({
      parentId: null,
      index: roots.length, // nginx is not top-level, so it is not removed
    });
    expect(resolveDrop({ model, dragId: roots[0]!, rowId: null, zone: "into" })).toEqual({
      parentId: null,
      index: roots.length - 1, // It was top-level, so it is removed
    });
  });

  it("resolves top-level sibling slots too", async () => {
    const store = await loadedStore();
    const model = st(store).model;
    const roots = model!.rootIds;
    expect(resolveDrop({ model, dragId: "nginx", rowId: roots[1]!, zone: "before" })).toEqual({ parentId: null, index: 1 });
  });
});

describe("resolveDrop → planReparent → store (full path)", () => {
  it("dragging into a container changes the document accordingly", async () => {
    const store = await loadedStore();
    const target = resolveDrop({ model: st(store).model, dragId: "nginx", rowId: "live-captions", zone: "into" });
    expect(target).not.toBeNull();
    const plan = planReparent({
      model: st(store).model,
      nodeId: "nginx",
      parentId: target!.parentId,
      index: target!.index,
      toRelativeIn: (p, a) => store.toRelativePositionIn(p, a),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    const model = st(store).model!;
    expect(model.nodes.get("nginx")!.parentId).toBe("live-captions");
    expect(model.nodes.get("live-captions")!.childIds.at(-1)).toBe("nginx");
    expect(st(store).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("moving down within the same parent lands **exactly there**, with no off-by-one", async () => {
    const store = await loadedStore();
    const kids0 = [...st(store).model!.nodes.get("svcs")!.childIds];
    const drag = kids0[0]!;
    const target = resolveDrop({ model: st(store).model, dragId: drag, rowId: kids0[2]!, zone: "after" });
    const plan = planReparent({
      model: st(store).model,
      nodeId: drag,
      parentId: target!.parentId,
      index: target!.index,
      toRelativeIn: (p, a) => store.toRelativePositionIn(p, a),
    });
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    // Move a after c in [a,b,c,d] → [b,c,a,d]
    expect(st(store).model!.nodes.get("svcs")!.childIds).toEqual([kids0[1], kids0[2], drag, kids0[3]]);
  });
});

describe("edgeRows", () => {
  it("**every** document edge becomes a row; built from the scene, merge and lift would drop some", async () => {
    const store = await loadedStore();
    const rows = edgeRows(st(store).model, st(store).scene);
    expect(rows.length).toBe(st(store).model!.edges.length);
    expect(rows.length).toBeGreaterThan(st(store).scene!.edges.length - 1); // At least not fewer than in the scene
  });

  it("holds from → to, kind and color", async () => {
    const store = await loadedStore();
    const row = edgeRows(st(store).model, st(store).scene).find((r) => r.kind === "auth")!;
    expect(row.from.length).toBeGreaterThan(0);
    expect(row.to.length).toBeGreaterThan(0);
    expect(row.color).toBe("#c0392b"); // The auth color in the fixture
  });

  it("becomes `visible: false` when lifted or merged by collapse: it stays in the list, dimmed", async () => {
    const store = await loadedStore();
    const before = edgeRows(st(store).model, st(store).scene);
    expect(before.filter((r) => !r.visible).length).toBe(0);
    await store.toggleSessionCollapse("live-captions"); // apigw, lambda and caption are lifted
    const after = edgeRows(st(store).model, st(store).scene);
    expect(after.length).toBe(before.length); // The row count stays the same
    expect(after.filter((r) => !r.visible).length).toBeGreaterThan(0);
  });

  it("manual hide **lifts an edge to the visible ancestor** when the other end is outside that ancestor", async () => {
    const store = await loadedStore();
    // `waf` (top level) → `signin` (app-server ⊂ cloud). Hiding signin lifts it to app-server,
    // and waf is outside that, so it is not a containment relation → it survives.
    await store.toggleHidden("signin");
    const rows = edgeRows(st(store).model, st(store).scene);
    const fromCircle = rows.filter((r) => r.from === "waf" && r.to === "signin");
    expect(fromCircle.length).toBeGreaterThan(0);
    expect(fromCircle.every((r) => r.visible)).toBe(true);
    // It really was lifted: the visible endpoint of the scene edge is not signin
    const scene = st(store).scene!;
    for (const r of fromCircle) expect(scene.edges.find((e) => e.id === r.id)?.to).not.toBe("signin");
  });

  it("drops an edge whose lift is a **containment** relation: it would run through its box (R12/E211)", async () => {
    const store = await loadedStore();
    // Hiding rds in `svcs -> rds : data` lifts rds → cloud, and svcs is **inside** that.
    // That edge is "a line to the box that contains it", so routing is undefined (what E211 forbids).
    await store.toggleHidden("rds");
    const rows = edgeRows(st(store).model, st(store).scene);
    const toRds = rows.filter((r) => r.to === "rds");
    expect(toRds.length).toBeGreaterThan(0);
    expect(toRds.every((r) => !r.visible), "edges lifted onto an ancestor drop out of the scene").toBe(true);
    // The scene must have no ancestor↔descendant edge: this invariant catches the regression
    const model = st(store).model!;
    const isAnc = (a: string, b: string): boolean => {
      for (let p = model.nodes.get(b)?.parentId ?? null; p !== null; p = model.nodes.get(p)?.parentId ?? null) {
        if (p === a) return true;
      }
      return false;
    };
    for (const e of st(store).scene!.edges) {
      expect(isAnc(e.from, e.to) || isAnc(e.to, e.from), `${e.from}→${e.to}`).toBe(false);
    }
  });

  it("leaves the scene and is `visible: false` with no ancestor to lift to (hidden top-level node)", async () => {
    const store = await loadedStore();
    const root = st(store).model!.rootIds.find((id) => edgeRows(st(store).model, st(store).scene).some((r) => r.from === id || r.to === id))!;
    await store.toggleHidden(root);
    const rows = edgeRows(st(store).model, st(store).scene);
    const touching = rows.filter((r) => r.from === root || r.to === root);
    expect(touching.length).toBeGreaterThan(0);
    expect(touching.every((r) => !r.visible)).toBe(true);
  });

  it("returns an empty list without a model", () => {
    expect(edgeRows(null, null)).toEqual([]);
  });
});

describe("withAncestorsExpanded", () => {
  it("expands all ancestors of the selected node", async () => {
    const store = await loadedStore();
    const next = withAncestorsExpanded(st(store).model, new Set(), "svcs");
    expect(next.has("cloud")).toBe(true);
    expect(next.has("app-server")).toBe(true);
    expect(next.has("svcs")).toBe(false); // The node itself need not be expanded
  });

  it("returns the **same reference** if already expanded, avoiding needless re-renders", async () => {
    const store = await loadedStore();
    const cur = allContainers(st(store).model);
    expect(withAncestorsExpanded(st(store).model, cur, "svcs")).toBe(cur);
  });

  it("a top-level node has no ancestor to expand", async () => {
    const store = await loadedStore();
    const cur: ReadonlySet<NodeId> = new Set();
    expect(withAncestorsExpanded(st(store).model, cur, st(store).model!.rootIds[0]!)).toBe(cur);
  });
});

describe("allContainers", () => {
  it("every node that **declared** a container (including empty ones)", async () => {
    const store = await loadedStore();
    const set = allContainers(st(store).model);
    expect(set.has("svcs")).toBe(true);
    expect(set.has("nginx")).toBe(false);
    expect(set.size).toBeGreaterThan(2);
  });
});
