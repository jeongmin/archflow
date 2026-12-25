/**
 * applyOps: the only path for edits (R35). Also produces the inverse (undo) of each op.
 * Pure: mutates a copy of the input doc and returns the new doc + inverse (the input is unchanged).
 *
 * Invariant: applyOps(applyOps(doc,[op]).doc, applyOps(doc,[op]).inverse).doc ≡ doc
 * (among structural ops, node.wrap assumes a contiguous sibling selection; see the comment below).
 */
import type { ArchDoc, DocPatchOp, EdgeDef, NodeDef, PatchOutcome, ViewDef } from "./types.js";
import { deriveEdgeId } from "./normalize.js";

class PatchError extends Error {}

/**
 * The domain of the insertion `index`: **an integer of 0 or more, or omitted** (omitted = append).
 *
 * 03-ux §1.3 had written this domain down as **producer discipline**: *"the return value comes from
 * counting, so it is always an integer in `0…childCount` … they diverge on negatives, so the
 * contract is never to enter that domain at all."* So no layer had a duty to check, and when the
 * discipline broke, it broke **silently** (measured in backlog #11):
 *
 * - **Negative**: core counts from the back with `splice(-1)` semantics, while io fails the
 *   `index >= 0` condition and appends at the end → `doc` (canvas and save hash) and `source`
 *   (bytes on disk) are committed out of step with 0 diagnostics. No guard in the repo compares the
 *   two representations.
 * - **Fraction or NaN**: core silently accepts it because `splice` truncates, while io throws a raw
 *   `TypeError` while computing the insertion point (not even a `SourcePatchError`).
 *
 * The discipline is now **enforced**: the spec does not forbid it, and turning a silent divergence
 * into a loud one is always better. Why reject instead of clamp: (1) `apps/studio/.../reparent.ts`
 * already sets a precedent by rejecting the same domain (its comment cites #11), and (2) with clamp,
 * negatives would newly enter the "insert in the middle" path and touch the anchor (#9·#39) and
 * comment run (#38·#52) surfaces, dragging in open decisions.
 *
 * io uses the same predicate (`applyOpsToSource`): the cause of the defect was that the two
 * interpreters each had their own rules.
 */
export function isValidInsertIndex(index: unknown): boolean {
  return index === undefined || (typeof index === "number" && Number.isInteger(index) && index >= 0);
}

function assertInsertIndex(op: string, index: unknown): void {
  if (!isValidInsertIndex(index)) {
    throw new PatchError(`${op} needs an index that is an integer of 0 or more: ${String(index)}`);
  }
}

export function applyOps(doc: ArchDoc, ops: DocPatchOp[]): PatchOutcome {
  const next: ArchDoc = structuredClone(doc);
  const inverses: DocPatchOp[] = [];
  for (const op of ops) {
    inverses.unshift(...applyOne(next, op));
  }
  return { doc: next, inverse: inverses };
}

/**
 * Tail of the `node.wrap` inverse: the `node.move` list that restores the original sibling order
 * after unwrap has released the children **as one block** where the container was (#68).
 *
 * Unwrap alone is not enough. Wrapping p and r in the non-contiguous siblings `[p,q,r,s]` and
 * unwrapping gives `[p,r,q,s]`, and the order is also flipped when ids are given out of document
 * order (`[r,p]`).
 *
 * Only the wrapped nodes are moved back to their original index, in **descending order of original
 * index**. The block sits at the original first position (`insertPos`), so a node not yet moved is
 * always ahead of the target of the node being moved, and therefore everything after the target
 * matches the original at every step. Ascending order is wrong: wrapping three of `[X,a,b,Y,Z]` and
 * unwrapping leaves Z inside the block ahead of Y's target, giving `[X,a,Y,b,Z]`. The number of
 * moves is at most the number of wrapped nodes, and nodes already in place are skipped (the array is
 * empty if they were contiguous and ids were in document order).
 */
function restoreOrder(
  before: readonly string[],
  ids: readonly string[],
  insertPos: number,
  parentId: string | null,
): DocPatchOp[] {
  const wrapped = new Set(ids);
  const now = before.filter((id) => !wrapped.has(id));
  now.splice(insertPos, 0, ...ids);
  const moves: DocPatchOp[] = [];
  const targets = ids.map((id) => before.indexOf(id)).sort((a, b) => b - a);
  for (const k of targets) {
    const id = before[k]!;
    const at = now.indexOf(id);
    if (at === k) continue;
    now.splice(at, 1);
    now.splice(k, 0, id);
    moves.push({ op: "node.move", id, parentId, index: k });
  }
  return moves;
}

// ── Node tree traversal ───────────────────────────
interface NodeCtx { list: NodeDef[]; index: number; node: NodeDef; parentId: string | null }

function findNode(doc: ArchDoc, id: string): NodeCtx | null {
  const rec = (list: NodeDef[], parentId: string | null): NodeCtx | null => {
    for (let i = 0; i < list.length; i++) {
      const node = list[i]!;
      if (node.id === id) return { list, index: i, node, parentId };
      if (node.children) {
        const hit = rec(node.children, node.id);
        if (hit) return hit;
      }
    }
    return null;
  };
  return rec(doc.nodes, null);
}

function childListOf(doc: ArchDoc, parentId: string | null): NodeDef[] {
  if (parentId === null) return doc.nodes;
  const ctx = findNode(doc, parentId);
  if (!ctx) throw new PatchError(`No such parent node: ${parentId}`);
  if (!ctx.node.children) ctx.node.children = [];
  return ctx.node.children;
}

// ── Derived edge id map (R26) ─────────────────────
function edgeIds(doc: ArchDoc): string[] {
  const counter = new Map<string, number>();
  return (doc.edges ?? []).map((e) => {
    const key = `${e.from}->${e.to}`;
    const n = counter.get(key) ?? 0;
    counter.set(key, n + 1);
    return e.id ?? deriveEdgeId(e.from, e.to, n);
  });
}

/**
 * Reverses an edge definition in place. It must be an involution: calling it twice gives back the
 * original.
 *
 * `fromSide`/`toSide` are swapped **including whether they exist**. Swapping only values and leaving
 * the keys would give an edge that has only `fromSide` a new `toSide: auto` after reversal, growing
 * the document for no reason.
 */
export function reverseEdgeDef(e: EdgeDef): void {
  [e.from, e.to] = [e.to, e.from];
  const { fromSide, toSide } = e;
  delete e.fromSide;
  delete e.toSide;
  if (toSide !== undefined) e.fromSide = toSide;
  if (fromSide !== undefined) e.toSide = fromSide;
  if (e.waypoints !== undefined) e.waypoints = [...e.waypoints].reverse();
}

// ── Apply a single op → inverse[] ─────────────────
function applyOne(doc: ArchDoc, op: DocPatchOp): DocPatchOp[] {
  switch (op.op) {
    case "node.add": {
      assertInsertIndex("node.add", op.index);
      const list = childListOf(doc, op.parentId);
      const at = op.index ?? list.length;
      list.splice(at, 0, structuredClone(op.node));
      return [{ op: "node.remove", id: op.node.id }];
    }
    case "node.remove": {
      const ctx = findNode(doc, op.id);
      if (!ctx) throw new PatchError(`No such node: ${op.id}`);
      const removed = structuredClone(ctx.node);
      ctx.list.splice(ctx.index, 1);
      return [{ op: "node.add", parentId: ctx.parentId, index: ctx.index, node: removed }];
    }
    case "node.move": {
      assertInsertIndex("node.move", op.index);
      const ctx = findNode(doc, op.id);
      if (!ctx) throw new PatchError(`No such node: ${op.id}`);
      const { parentId: oldParent, index: oldIndex } = ctx;
      const [moved] = ctx.list.splice(ctx.index, 1);
      const dest = childListOf(doc, op.parentId);
      const at = op.index ?? dest.length;
      dest.splice(at, 0, moved!);
      return [{ op: "node.move", id: op.id, parentId: oldParent, index: oldIndex }];
    }
    case "node.set": {
      const ctx = findNode(doc, op.id);
      if (!ctx) throw new PatchError(`No such node: ${op.id}`);
      const rec = ctx.node as unknown as Record<string, unknown>;
      const old = rec[op.field];
      if (op.value === undefined) delete rec[op.field];
      else rec[op.field] = structuredClone(op.value);
      return [{ op: "node.set", id: op.id, field: op.field, value: old }];
    }
    case "node.rename": {
      const ctx = findNode(doc, op.id);
      if (!ctx) throw new PatchError(`No such node: ${op.id}`);
      if (findNode(doc, op.newId)) throw new PatchError(`The id already exists: ${op.newId}`);
      ctx.node.id = op.newId;
      rewriteRefs(doc, op.id, op.newId);
      return [{ op: "node.rename", id: op.newId, newId: op.id }];
    }
    case "node.wrap": {
      // Assumes ids are siblings of one parent. They need not be contiguous; **ids order** is used inside.
      if (op.ids.length === 0) throw new PatchError("Nothing to wrap");
      // Accepting duplicates would copy the same node twice and give a document with colliding ids.
      if (new Set(op.ids).size !== op.ids.length) throw new PatchError("The ids to wrap contain duplicates");
      const ctxs = op.ids.map((id) => {
        const c = findNode(doc, id);
        if (!c) throw new PatchError(`No such node: ${id}`);
        return c;
      });
      const parentId = ctxs[0]!.parentId;
      if (ctxs.some((c) => c.parentId !== parentId)) throw new PatchError("The nodes to wrap must be siblings");
      if (findNode(doc, op.container.id)) throw new PatchError(`The container id already exists: ${op.container.id}`);
      const list = ctxs[0]!.list;
      const before = list.map((n) => n.id);
      const insertPos = Math.min(...ctxs.map((c) => c.index));
      // collect the children in ids order and remove them from the original
      const idSet = new Set(op.ids);
      const children = op.ids.map((id) => structuredClone(list.find((n) => n.id === id)!));
      for (let i = list.length - 1; i >= 0; i--) if (idSet.has(list[i]!.id)) list.splice(i, 1);
      const container: NodeDef = { ...structuredClone(op.container), children };
      // Only insertPos unwrapped siblings precede insertPos, so this position is always valid.
      list.splice(insertPos, 0, container);
      return [{ op: "node.unwrap", id: op.container.id }, ...restoreOrder(before, op.ids, insertPos, parentId)];
    }
    case "node.unwrap": {
      const ctx = findNode(doc, op.id);
      if (!ctx) throw new PatchError(`No such node: ${op.id}`);
      const children = ctx.node.children ?? [];
      const containerSansChildren: NodeDef = { ...structuredClone(ctx.node) };
      delete containerSansChildren.children;
      const childIds = children.map((c) => c.id);
      // replace the container with its children (order preserved)
      ctx.list.splice(ctx.index, 1, ...children.map((c) => structuredClone(c)));
      return [{ op: "node.wrap", ids: childIds, container: containerSansChildren }];
    }
    case "edge.add": {
      assertInsertIndex("edge.add", op.index);
      if (!doc.edges) doc.edges = [];
      const at = op.index ?? doc.edges.length;
      // Build the inverse from the **effective position of the inserted item**. Using `at` as is makes
      // `ids[at]` `undefined` in the domain where `splice` clamps (`at > len`, negative), the inverse
      // becomes `{op:"edge.remove", id: undefined}` and **undo fails permanently**
      // (`No such edge: undefined`). The studio puts a failed undo entry back on the stack, so `Mod+Z` stays blocked.
      const added = structuredClone(op.edge);
      doc.edges.splice(at, 0, added);
      const pos = doc.edges.indexOf(added);
      const ids = edgeIds(doc);
      return [{ op: "edge.remove", id: ids[pos]! }];
    }
    case "edge.remove": {
      const ids = edgeIds(doc);
      const idx = ids.indexOf(op.id);
      if (idx < 0) throw new PatchError(`No such edge: ${op.id}`);
      const removed = structuredClone(doc.edges![idx]!);
      doc.edges!.splice(idx, 1);
      return [{ op: "edge.add", edge: removed, index: idx }];
    }
    case "edge.set": {
      const ids = edgeIds(doc);
      const idx = ids.indexOf(op.id);
      if (idx < 0) throw new PatchError(`No such edge: ${op.id}`);
      const edge = doc.edges![idx]! as unknown as Record<string, unknown>;
      const old = edge[op.field];
      if (op.value === undefined) delete edge[op.field];
      else edge[op.field] = structuredClone(op.value);
      return [{ op: "edge.set", id: op.id, field: op.field, value: old }];
    }
    case "edge.reverse": {
      const idx = edgeIds(doc).indexOf(op.id);
      if (idx < 0) throw new PatchError(`No such edge: ${op.id}`);
      reverseEdgeDef(doc.edges![idx]!);
      // The inverse reverses the **id after reversal** again. The derived id changes to `{to}->{from}~n`
      // and the ordinal is reassigned within that pair (#54), so compute it. An explicit id stays.
      return [{ op: "edge.reverse", id: edgeIds(doc)[idx]! }];
    }
    case "view.upsert": {
      if (!doc.views) doc.views = [];
      const idx = doc.views.findIndex((v) => v.id === op.view.id);
      if (idx >= 0) {
        const old = structuredClone(doc.views[idx]!);
        doc.views[idx] = structuredClone(op.view);
        return [{ op: "view.upsert", view: old }];
      }
      doc.views.push(structuredClone(op.view));
      return [{ op: "view.remove", id: op.view.id }];
    }
    case "view.remove": {
      const idx = (doc.views ?? []).findIndex((v) => v.id === op.id);
      if (idx < 0) throw new PatchError(`No such view: ${op.id}`);
      const removed = structuredClone(doc.views![idx]!) as ViewDef;
      doc.views!.splice(idx, 1);
      return [{ op: "view.upsert", view: removed }];
    }
  }
}

/** Rewrites all edge and view references when a node id changes (R35). */
function rewriteRefs(doc: ArchDoc, from: string, to: string): void {
  for (const e of doc.edges ?? []) {
    if (e.from === from) e.from = to;
    if (e.to === from) e.to = to;
  }
  for (const v of doc.views ?? []) {
    if (v.collapse) v.collapse = v.collapse.map((id) => (id === from ? to : id));
    if (v.expand) v.expand = v.expand.map((id) => (id === from ? to : id));
    if (v.match?.nodes) v.match.nodes = v.match.nodes.map((id) => (id === from ? to : id));
  }
}
