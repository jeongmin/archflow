/**
 * Op expansion for `diagram_patch` (spec ai-feedback-loop §6, "`diagram_patch` op expansion").
 *
 * Three things happen to the `DocPatchOp` list sent by the AI before it goes to io.
 *
 * 1. **Position writes are rejected**: if `node.set`, `node.add` or `node.wrap` tries to write
 *    `position`/`size`, it is rejected before the guard (AGENTS.md §1). The guard catches the same
 *    thing, but rejecting at the op stage says exactly which op is wrong.
 * 2. **position is removed after ops that change the parent**: when `node.move` (and `node.wrap`
 *    and `node.unwrap`, which behave the same way) changes a node's parent, a `node.set` that
 *    removes that node's `position` is appended. position is relative to the parent, so under a new
 *    parent it means a different place (AGENTS.md §3, "hierarchy changes").
 * 3. **`node.remove` cascades (always)**: for every edge referencing the node or any descendant, an
 *    `edge.remove` is added before it, and a `view.upsert` that drops those ids from the view's
 *    `match.nodes`, `collapse` and `expand` is added after it (decision #54: without the cascade
 *    the result is always rejected with E201/E205, so a flag would be pointless).
 *
 * Expansion happens **for each op against the document state at that point**, because if an earlier
 * op moved a node or removed an edge, the cascade of a later op has to know. So each op's expansion
 * is applied temporarily through io to get the next state. No string manipulation: applying text is
 * entirely io's job. The policy matches the studio's delete planner
 * (`apps/studio/src/components/deletion.ts`): edges in descending order, exact matches only, globs
 * preserved.
 */
import { parse } from "yaml";
import type { DocPatchOp, NodeDef, ViewDef } from "@archflow/core";
import { applyOpsToSource } from "@archflow/io";
import { edgeRefs, isObj, type EdgeRef } from "./edges.js";

export type ExpandResult =
  | {
      ok: true;
      /** The expanded op list to pass to io (including cascade and position removal). */
      ops: DocPatchOp[];
      /** Composed `node.rename` results of this batch (old id → final id). Used by the guard. */
      renames: Map<string, string>;
    }
  | { ok: false; errors: string[] };

const COORD_FIELDS = new Set(["position", "size"]);

export function expandOps(source: string, ops: readonly DocPatchOp[]): ExpandResult {
  const refused = ops.flatMap((op, i) => coordinateWrites(op).map((m) => `op #${i} (${op.op}): ${m}`));
  if (refused.length > 0) return { ok: false, errors: refused };

  const out: DocPatchOp[] = [];
  const renames = new Map<string, string>();
  let state = source;
  for (const [i, op] of ops.entries()) {
    const expanded = expandOne(state, op);
    try {
      state = applyOpsToSource(state, expanded);
    } catch (e) {
      return { ok: false, errors: [`op #${i} (${op.op}): ${(e as Error).message}`] };
    }
    out.push(...expanded);
    if (op.op === "node.rename") recordRename(renames, op.id, op.newId);
  }
  return { ok: true, ops: out, renames };
}

/** Whether this op writes positions; if so, the list of reasons. */
function coordinateWrites(op: DocPatchOp): string[] {
  switch (op.op) {
    case "node.set":
      return COORD_FIELDS.has(op.field)
        ? [`${op.field} of "${op.id}" cannot be written; coordinates are placed by people in the UI (AGENTS.md §1)`]
        : [];
    case "node.add":
      return coordsInTree(op.node).map((p) => `${p} cannot be set on a new node; leave coordinates out and auto layout places it`);
    case "node.wrap":
      return coordsInTree(op.container).map((p) => `${p} cannot be set on a new container; leave coordinates out and auto layout places it`);
    default:
      return [];
  }
}

/** Paths of position fields in a node definition, children included (`api.position`). */
function coordsInTree(node: NodeDef | undefined): string[] {
  if (node === null || typeof node !== "object") return [];
  const raw = node as unknown as Record<string, unknown>;
  const here = [...COORD_FIELDS].filter((f) => raw[f] !== undefined).map((f) => `${String(raw.id ?? "?")}.${f}`);
  const kids = Array.isArray(raw.children) ? (raw.children as NodeDef[]).flatMap(coordsInTree) : [];
  return [...here, ...kids];
}

function recordRename(renames: Map<string, string>, from: string, to: string): void {
  // a→b followed by b→c folds into a→c (the guard finds the old node by the original id).
  for (const [orig, cur] of renames) {
    if (cur === from) {
      renames.set(orig, to);
      return;
    }
  }
  renames.set(from, to);
}

// ── Reading document state ───────────────────────────────────────────

interface TreeNode {
  parentId: string | null;
  childIds: string[];
  hasPosition: boolean;
}

interface DocState {
  tree: Map<string, TreeNode>;
  edges: EdgeRef[];
  views: Record<string, unknown>[];
}

function readState(source: string): DocState {
  const tree = new Map<string, TreeNode>();
  const views: Record<string, unknown>[] = [];
  let data: Record<string, unknown> = {};
  try {
    const d = parse(source) as unknown;
    if (d !== null && typeof d === "object" && !Array.isArray(d)) data = d as Record<string, unknown>;
  } catch {
    return { tree, edges: [], views };
  }

  const walk = (list: unknown, parentId: string | null): void => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      if (!isObj(raw) || typeof raw.id !== "string") continue;
      const id = raw.id;
      if (!tree.has(id)) tree.set(id, { parentId, childIds: [], hasPosition: raw.position != null });
      if (parentId !== null) tree.get(parentId)?.childIds.push(id);
      walk(raw.children, id);
    }
  };
  walk(data.nodes, null);

  if (Array.isArray(data.views)) for (const v of data.views) if (isObj(v) && typeof v.id === "string") views.push(v);
  return { tree, edges: edgeRefs(data.edges), views };
}

function subtree(tree: Map<string, TreeNode>, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    stack.push(...(tree.get(cur)?.childIds ?? []));
  }
  return out;
}

// ── Expanding one op ─────────────────────────────────────────────────

const clearPosition = (id: string): DocPatchOp => ({ op: "node.set", id, field: "position", value: undefined });

function expandOne(source: string, op: DocPatchOp): DocPatchOp[] {
  if (op.op !== "node.remove" && op.op !== "node.move" && op.op !== "node.wrap" && op.op !== "node.unwrap") {
    return [op];
  }
  const state = readState(source);
  switch (op.op) {
    case "node.remove": {
      // A missing node is passed through: io rejects it with "node not found" and the AI gets that text.
      if (!state.tree.has(op.id)) return [op];
      const doomed = subtree(state.tree, op.id);
      return [...edgeRemovals(state.edges, doomed), op, ...viewRewrites(state.views, doomed)];
    }
    case "node.move": {
      const cur = state.tree.get(op.id);
      const parentChanged = cur !== undefined && cur.parentId !== (op.parentId ?? null);
      return parentChanged && cur.hasPosition ? [op, clearPosition(op.id)] : [op];
    }
    case "node.wrap": {
      // Grouped nodes get the new container as parent: drop position for the same reason as node.move.
      const positioned = op.ids.filter((id) => state.tree.get(id)?.hasPosition === true);
      return [op, ...positioned.map(clearPosition)];
    }
    case "node.unwrap": {
      // Children are promoted to the grandparent, so their parent changes too.
      const kids = state.tree.get(op.id)?.childIds ?? [];
      const positioned = kids.filter((id) => state.tree.get(id)?.hasPosition === true);
      return [op, ...positioned.map(clearPosition)];
    }
  }
}

/**
 * Deletes edges pointing into the deleted subtree in **descending document index order**. The
 * ordinal `~n` of a derived id is recounted on every op, so deleting in ascending order would shift
 * later ordinals down as soon as an earlier one is removed, deleting the wrong edge.
 */
function edgeRemovals(edges: readonly EdgeRef[], doomed: ReadonlySet<string>): DocPatchOp[] {
  return edges
    .filter((e) => doomed.has(e.from) || doomed.has(e.to))
    .sort((a, b) => b.index - a.index)
    .map((e) => ({ op: "edge.remove", id: e.id }));
}

/**
 * Removes deleted ids from a view's `collapse`, `expand` and `match.nodes` **by exact match only**.
 * Globs (`svc-*`) survive automatically, because an id pattern has no `*` and so cannot be among
 * the doomed: deletion never rewrites selectors a person wrote. An array that becomes empty has its
 * field removed (the "default value = delete the field" convention).
 */
function viewRewrites(views: readonly Record<string, unknown>[], doomed: ReadonlySet<string>): DocPatchOp[] {
  const ops: DocPatchOp[] = [];
  for (const v of views) {
    const next: Record<string, unknown> = structuredClone(v);
    let changed = false;
    for (const key of ["collapse", "expand"] as const) {
      const cur = v[key];
      if (!Array.isArray(cur)) continue;
      const kept = cur.filter((id) => !(typeof id === "string" && doomed.has(id)));
      if (kept.length === cur.length) continue;
      changed = true;
      if (kept.length === 0) delete next[key];
      else next[key] = kept;
    }
    const match = v.match;
    if (isObj(match) && Array.isArray(match.nodes)) {
      const sels = match.nodes;
      const kept = sels.filter((s) => !(typeof s === "string" && doomed.has(s)));
      if (kept.length !== sels.length) {
        changed = true;
        const m: Record<string, unknown> = { ...(next.match as Record<string, unknown>) };
        if (kept.length === 0) delete m.nodes;
        else m.nodes = kept;
        next.match = m;
      }
    }
    if (changed) ops.push({ op: "view.upsert", view: next as unknown as ViewDef });
  }
  return ops;
}
