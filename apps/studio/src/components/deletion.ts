/**
 * Deletion policy planner: computes "delete this" **as an op list** (backlog #54).
 *
 * It sits in the same layer as `planReparent`, `planNodeCreation` and `planEdgeCreation`, and is pure
 * for the same reason: with the policy in App, regression tests do not go through it. They rebuild the
 * ops by hand and lock in the very behaviour the policy is meant to prevent (the lesson of #42). Three
 * more consumers will need the same policy: multi-selection delete, the outline row context menu, and
 * MCP `remove_node` (05-ai-bridge §6.1).
 *
 * ## Why the cascade is mandatory is not that "the canvas stops"
 *
 * The first design said: *"if the incident edges are not deleted, E201 puts the document in an error
 * state and 03-ux §2.1 freezes the canvas at the last valid state"*. **That was wrong** (measured).
 * `dispatch` did not revalidate the document, and §2.1 is a rule of the source panel pipeline. What
 * actually happened was much quieter and worse:
 *
 * 1. 0 diagnostics: the panel and the status bar are clean.
 * 2. `compile` silently drops the dangling edges, so **on screen it looks properly deleted**.
 * 3. `save()` has no validity guard, so **the invalid document is written to disk and dirty clears**.
 * 4. After that, source panel edits are rejected for good (the baseline downgrade in `checkSource`
 *    exists only for **syntax** errors).
 * 5. E201 first appears on the next open, and that is when you get `scene: null`.
 *
 * So (a) this planner **must be complete**, (b) only tests enforce that (the acceptance criterion is
 * not the store diagnostics but **revalidating the source** and seeing 0 errors), and (c) to remove
 * the silence itself, the store now revalidates after dispatch (see the `revalidate` comment in
 * editorStore).
 *
 * ## Edge ops must be in **descending** document index order
 *
 * An edge id is derived (`{from}->{to}~{n}`), where `n` is **the occurrence number of that pair**, and
 * core and io recount it for every op. With several edges of the same pair, deleting in ascending
 * order shifts the later ordinals as soon as an earlier one is gone, so **the wrong edge is silently
 * deleted** (measured: `[a->b~0, a->b~1]` removes the first and the **third**, with 0 diagnostics). In
 * descending order, the ordinals of the earlier items not yet touched do not change.
 */
import { plural } from "@archflow/core";
import { subtreeOf } from "./insertionIndex.js";
import type { DocPatchOp, EdgeId, NodeId, ResolvedModel, Scene, ViewDef } from "@archflow/core";

export type DeletionRefusalReason = "missing" | "nomodel";

export interface DeletionPlan {
  ok: true;
  /** Returned as **one array**: the store treats the array as a single undo step. */
  ops: DocPatchOp[];
  /** The nodes to delete (targets plus all descendants). Empty for an edge deletion. */
  removedNodes: readonly NodeId[];
  /** All **document** edges to delete (named ones plus incidental ones). */
  removedEdges: readonly EdgeId[];
  /**
   * The ones among them that the user **named directly**: the result of expanding a merged group (one
   * line on screen is N document edges).
   *
   * The UI has to subtract these when it counts what is "deleted along with it". Otherwise, selecting
   * one line and deleting it reads `Delete (also 1 edge)`, **calling the deleted line itself a side
   * effect**.
   */
  explicitEdges: readonly EdgeId[];
  /**
   * The ones among them that were **not on screen**: the part the user cannot see disappear.
   * (Without a `scene` nothing is judged and the array is empty: saying "unknown" is better than saying
   * "none".)
   */
  invisibleEdges: readonly EdgeId[];
  /**
   * The views rewritten with `view.upsert`: their **internal comments and inline notation are lost and
   * undo does not bring them back** (the limitation pinned by #11). The UI must tell the user this.
   */
  rewrittenViews: readonly string[];
}

export interface DeletionRefusal {
  ok: false;
  reason: DeletionRefusalReason;
  /** The sentence to show the user as is. */
  message: string;
}

const refuse = (reason: DeletionRefusalReason, message: string): DeletionRefusal => ({ ok: false, reason, message });

/** The set of **document** edge ids the scene actually draws. Lifted, merged or hidden ones are absent. */
function visibleEdgeIds(scene: Scene | null): Set<EdgeId> | null {
  if (scene === null) return null;
  const out = new Set<EdgeId>();
  for (const e of scene.edges) {
    if (e.hidden) continue;
    for (const s of e.sources) out.add(s);
  }
  return out;
}

/**
 * Edges pointing into the deleted subtrees, in **descending document index order**. Internal edges
 * (both ends being deleted) must be included too: leaving one raises E201 twice, for from and for to.
 */
function edgeOpsFor(model: ResolvedModel, doomed: ReadonlySet<NodeId>): { ops: DocPatchOp[]; ids: EdgeId[] } {
  const hits = model.edges
    .map((e, i) => ({ i, id: e.id, hit: doomed.has(e.from) || doomed.has(e.to) }))
    .filter((x) => x.hit)
    .sort((a, b) => b.i - a.i);
  return { ops: hits.map((h) => ({ op: "edge.remove", id: h.id })), ids: hits.map((h) => h.id) };
}

/**
 * Removes references to dead nodes from the views.
 *
 * - Removes only **exact matches** in `collapse`, `expand` and `match.nodes`.
 * - **Globs are left alone**: `svc*` with 0 matches is only W310 (warning), and a deletion must not
 *   rewrite a selector someone wrote by hand.
 * - `expand` is not checked by validate (no diagnostic), but `node.rename` rewrites all three places.
 *   Do not create an asymmetry where rename handles it and remove does not. The view is being
 *   rewritten anyway, so it is free.
 * - `match.tags`, `kinds` and `variants` hold no node ids, so they are irrelevant (validate does not
 *   check tags at all).
 */
function viewOpsFor(model: ResolvedModel, doomed: ReadonlySet<NodeId>): { ops: DocPatchOp[]; ids: string[] } {
  const ops: DocPatchOp[] = [];
  const ids: string[] = [];
  for (const v of model.views) {
    const next = structuredClone(v) as ViewDef & Record<string, unknown>;
    let changed = false;

    for (const key of ["collapse", "expand"] as const) {
      const cur = v[key];
      if (cur === undefined) continue;
      const kept = cur.filter((id) => !doomed.has(id));
      if (kept.length === cur.length) continue;
      changed = true;
      // Delete the field instead of leaving an empty array: this repo's "default = delete the field" rule.
      if (kept.length === 0) delete next[key];
      else next[key] = kept;
    }

    const sels = v.match?.nodes;
    if (sels !== undefined) {
      // Globs (`svc*`) **survive automatically**: `doomed` is a set of node ids and the id pattern (R3)
      // has no `*`, so a glob string is never in that set. At first `sel.includes("*") ||` came first, and
      // the mutant sweep showed it was **unreachable** (removing it gives the same result). The intent is
      // recorded here: a glob with 0 matches is W310 (warning), so a deletion must not touch a selector
      // someone wrote by hand.
      const kept = sels.filter((sel) => !doomed.has(sel));
      if (kept.length !== sels.length) {
        changed = true;
        const match = { ...next.match } as Record<string, unknown>;
        if (kept.length === 0) delete match.nodes;
        else match.nodes = kept;
        next.match = match as ViewDef["match"];
      }
    }

    if (changed) {
      ops.push({ op: "view.upsert", view: next });
      ids.push(v.id);
    }
  }
  return { ops, ids };
}

/**
 * **Multi-selection delete: plans the union in one go.**
 *
 * Do not call the planner per target and concatenate the ops. Three failures were measured, and
 * **the third is the dangerous one**:
 *
 * | Input | If separate calls are concatenated |
 * |---|---|
 * | `["rds", "encoder"]` | The edge between them is deleted **twice** → `E999 No such edge: encoder->rds~0` (atomic rejection) |
 * | `["svcs", "channels"]` (ancestor and descendant) | The descendant is already gone → `E999 No such node: channels` (atomic rejection) |
 * | `["live-captions", "svcs"]` | **`view.upsert` passes silently**: both plans rewrite the same view, so **the later one revives an id the earlier one removed**. `applied: true`, yet E205 stays in the document |
 *
 * The first two fail loudly, but the third **produces an invalid document while looking successful**:
 * exactly the kind of silence that #54 removed. So view ops must be computed exactly once over the
 * doomed **union**.
 *
 * Edges are computed once over the union for the same reason (the descending ordinal rule only holds
 * within the union: if counted in two passes, the second sort does not know the ordinals left after
 * the first one's deletions).
 */
export function planDeletion(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  nodeIds: readonly NodeId[];
  edgeIds: readonly EdgeId[];
}): DeletionPlan | DeletionRefusal {
  const { model, scene, nodeIds, edgeIds } = args;
  if (model === null) return refuse("nomodel", "No document yet");
  if (nodeIds.length === 0 && edgeIds.length === 0) return refuse("missing", "Nothing is selected");

  const missing = nodeIds.find((id) => !model.nodes.has(id));
  if (missing !== undefined) return refuse("missing", `No such node: ${missing}`);

  // ① Union of the node subtrees
  const doomed = new Set<NodeId>();
  for (const id of nodeIds) for (const d of subtreeOf(model, id)) doomed.add(d);

  // ② `node.remove` only for the **topmost ones, with no ancestor in doomed**. Emitting descendants
  //    too would make the second op fail with "no such node" and drop the whole batch.
  const roots = nodeIds.filter((id) => {
    for (const other of nodeIds) {
      if (other === id) continue;
      if (subtreeOf(model, other).has(id) && other !== id) return false;
    }
    return true;
  });
  // Also removes duplicate targets (the same id twice).
  const uniqueRoots = [...new Set(roots)];

  // ③ Explicitly selected edges: **expand merged groups first** (one line on screen is N document
  //    edges).
  const explicit = new Set<EdgeId>();
  for (const id of edgeIds) {
    const group = scene?.edges.find((e) => e.id === id || e.sources.includes(id));
    for (const s of group ? group.sources : [id]) explicit.add(s);
  }
  const unknownEdge = [...explicit].find((id) => !model.edges.some((e) => e.id === id));
  if (unknownEdge !== undefined) return refuse("missing", `No such edge: ${unknownEdge}`);

  // ④ Incidental edges (once over the union) ⑤ drop explicit edges that ④ already removed
  const cascade = edgeOpsFor(model, doomed);
  const already = new Set(cascade.ids);
  const extra = model.edges
    .map((e, i) => ({ i, id: e.id }))
    .filter((x) => explicit.has(x.id) && !already.has(x.id))
    .sort((a, b) => b.i - a.i);

  // ⑥ Views also once over the union: this is the main reason this function exists.
  const views = viewOpsFor(model, doomed);
  const visible = visibleEdgeIds(scene);
  const removedEdges = [...cascade.ids, ...extra.map((x) => x.id)];

  return {
    ok: true,
    ops: [
      ...cascade.ops,
      ...extra.map((x): DocPatchOp => ({ op: "edge.remove", id: x.id })),
      ...views.ops,
      ...uniqueRoots.map((id): DocPatchOp => ({ op: "node.remove", id })),
    ],
    removedNodes: [...doomed],
    removedEdges,
    // The named set is not `explicit` as is but its **intersection with what is actually deleted**:
    // ids already removed by the incidental edges of ④ drop out of `extra`, but they were still named.
    explicitEdges: removedEdges.filter((id) => explicit.has(id)),
    invisibleEdges: visible === null ? [] : removedEdges.filter((id) => !visible.has(id)),
    rewrittenViews: views.ids,
  };
}

/** Deletes nodes (and descendants), cleaning up incident edges and view references in one op list. */
export function planNodeDeletion(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  nodeId: NodeId;
}): DeletionPlan | DeletionRefusal {
  return planDeletion({ ...args, nodeIds: [args.nodeId], edgeIds: [] });
}

/**
 * Deletes an edge.
 *
 * **One line on screen can be N document edges**: when endpoints are lifted to a collapsed container,
 * several edges merge into one (`SceneEdge.sources`, `mergedCount`) and the selected id is their
 * representative. Deleting only the representative leaves the line and just lowers the `×N` badge.
 * `EdgeInspector` already sets the precedent of propagating an edit to all `sources` (as one history
 * entry), so deletion does the same.
 *
 * An id that is not in the scene (such as a document edge row in the outline) deletes just that one.
 */
export function planEdgeDeletion(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  edgeId: EdgeId;
}): DeletionPlan | DeletionRefusal {
  return planDeletion({ ...args, nodeIds: [], edgeIds: [args.edgeId] });
}

/** The deletion result in one sentence, used by the banner. Sentences are assembled in the UI layer. */
export function describeDeletion(plan: DeletionPlan): string {
  const parts: string[] = [];
  if (plan.removedNodes.length > 0) parts.push(`${plural(plan.removedNodes.length, "node")}`);
  if (plan.removedEdges.length > 0) {
    const invisible = plan.invisibleEdges.length;
    parts.push(`${plural(plan.removedEdges.length, "edge")}${invisible > 0 ? ` (${invisible} not on screen)` : ""}`);
  }
  const head = parts.length === 0 ? "Deleted" : `Deleted ${parts.join(" · ")}`;
  if (plan.rewrittenViews.length === 0) return `${head} · Mod+Z to undo`;
  return (
    `${head} · rewrote ${plural(plan.rewrittenViews.length, "view")} (${plan.rewrittenViews.join(", ")}); ` +
    "undo does not restore comments and formatting in those views"
  );
}
