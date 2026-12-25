/**
 * **Reparent policy**: everything about "which ops go out when the parent changes". 02-boxmodel §1 and
 * §40, 03-ux §3.4.
 *
 * This policy existed **only inline** in `Canvas.handleNodeDragStop`. With one consumer that was fine,
 * but when outline row DnD (03-ux §1.3 tab B) appeared as a second consumer that must make the same
 * decision **without coordinates**, the policy was about to be duplicated. It is extracted as a pure
 * planner for the same reason as `planNodeCreation`: leaving assembly in the UI layer really did let a
 * test build ops by hand without going through the policy and **lock in the opposite behavior** (#34
 * cleanup review).
 *
 * The only difference between the two consumers is **where the position to keep comes from**. The
 * canvas gives the mouse drop point (`node.position`), the outline gives where the node **is now** (the
 * origin of its `scene` rect). So `anchor` is a parameter: both are the same contract, "rewrite this
 * absolute position relative to the new parent".
 *
 * Rejection is returned as a value, not thrown (same shape as `planEdgeCreation`). Cycles matter
 * especially: `applyOps` has no descendant check, so a cycle op comes out as `PatchError` ("No such
 * parent node") → **E999 diagnostic**. On the canvas the geometry path (`excludeSubtree` of
 * `containerAt`) never makes such a drop, but for callers that bring only an index this is the only
 * line of defense.
 */
import { ignoresChildPosition, type DocPatchOp, type NodeId, type ResolvedModel, type Scene, type Vec2 } from "@archflow/core";
import { planBake, type BakePlan } from "./bake.js";
import { subtreeOf } from "./insertionIndex.js";

export type ReparentRefusalReason = "missing" | "cycle" | "index" | "noop" | "hierarchy";

export interface ReparentPlan {
  ok: true;
  /** Must go out as **one array**: the store treats it as one undo (§40 "one atomic command"). */
  ops: DocPatchOp[];
  /** Bake result (#81), read by the banner. All 0 or empty array without `scene` and `writable`. */
  bake: BakePlan;
}

export interface ReparentRefusal {
  ok: false;
  reason: ReparentRefusalReason;
  message: string;
}

const refuse = (reason: ReparentRefusalReason, message: string): ReparentRefusal => ({ ok: false, reason, message });

/** Does the parent ignore child positions? The top level (`null`) is **not auto** (ELK respects). */
export function isAutoParent(model: ResolvedModel | null, parentId: NodeId | null): parentId is NodeId {
  return parentId !== null && ignoresChildPosition(model?.nodes.get(parentId)?.def.layout?.mode);
}

/**
 * The ops that move a node to a new parent (or the top level).
 *
 * - `index` is relative to the list **after removal** (`core.patch` does remove → insert). The caller
 *   must already give it in that coordinate system: `insertionAt` matches it with `exclude`, the
 *   outline by counting with itself removed from the siblings. Here **only the domain is checked**:
 *   with negatives or decimals, core (memory) and io (source) diverge and doc↔source drift with 0
 *   diagnostics (backlog #11).
 * - Moving to an auto parent **removes** `position`. Left in place it is an ignored dead field (W303),
 *   and since `dispatch` does not rerun validate, no warning appears until the next load.
 * - Moving to a free parent or the top level converts `anchor` to be relative to the new parent (§40's
 *   `newRel = childAbs − newParentAbs − contentOffset(newParent)`). The store owns that contract (#35).
 */
export function planReparent(args: {
  model: ResolvedModel | null;
  nodeId: NodeId;
  /** New parent. `null` = top level. */
  parentId: NodeId | null;
  /** Sibling insertion position (after removal). Omitted = append at end. */
  index?: number;
  /**
   * The **absolute** position (origin) to keep. Used only for a free parent or the top level. Callers
   * that only move to auto parents need not pass it.
   */
  anchor?: Vec2 | null;
  /** Absolute → relative to new parent. Pass the store's `toRelativePositionIn` as is. */
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
  /**
   * For bake (#81). **If both are given**, the outgoing and incoming parent chains are baked together to
   * stop sibling rearrangement. If omitted, it behaves as before without bake: that is for callers that
   * write no positions (order-only auto moves), and **callers that write positions must pass them** (the
   * contract at the top of `bake.ts`).
   */
  scene?: Scene | null;
  writable?: ReadonlySet<NodeId>;
}): ReparentPlan | ReparentRefusal {
  const { model, nodeId, parentId, index, anchor, toRelativeIn, scene, writable } = args;
  if (model === null) return refuse("missing", "No document yet");
  const node = model.nodes.get(nodeId);
  if (node === undefined) return refuse("missing", `No such node: "${nodeId}"`);
  if (parentId !== null && !model.nodes.has(parentId)) return refuse("missing", `No such parent: "${parentId}"`);
  if (parentId !== null && subtreeOf(model, nodeId).has(parentId)) {
    // Includes itself: `subtreeOf` puts the root in the set.
    return refuse("cycle", `A node cannot move into itself or its own descendant: "${nodeId}" → "${parentId}"`);
  }
  if (index !== undefined && (!Number.isInteger(index) || index < 0)) {
    return refuse("index", `The insert index must be an integer of 0 or more: ${index}`);
  }
  /**
   * **Rejects if this move creates an ancestor↔descendant edge** (E211 / R12: routing is undefined for
   * containment). `planEdgeCreation` already blocks the same rule **on the edge-creating side**
   * (`hierarchy` rejection; its file comment: *"letting it be created shows a red diagnostic the moment
   * it is made, so it is blocked at creation"*), but **the node-moving side** had nothing: the same
   * violation could be made from the other direction.
   *
   * Revealed by measurement (#54): moving `nginx` into `svcs` in the fixture turns the existing
   * `nginx -> svcs` edge into containment and gives E211. Previously `dispatch` did not revalidate the
   * document, so it **passed with 0 diagnostics** and that invalid document went all the way to save
   * (this commit removed that silence too).
   *
   * Why edges are not deleted automatically: silently removing a user's edge with one drag is worse than
   * rejecting. To delete it, the delete UI (#54) does that explicitly.
   */
  const moving = subtreeOf(model, nodeId);
  const newAncestors = new Set<NodeId>();
  for (let p = parentId; p !== null; p = model.nodes.get(p)?.parentId ?? null) newAncestors.add(p);
  const crossing = model.edges.find((e) => {
    const fromIn = moving.has(e.from);
    const toIn = moving.has(e.to);
    if (fromIn === toIn) return false; // If both ends move or neither does, the relation is unchanged
    const outside = fromIn ? e.to : e.from;
    // If the outside endpoint is a new ancestor (= in the ancestor chain of the destination), it becomes
    // containment. The reverse (outside endpoint is a descendant of the moving subtree) is in `moving`, so
    // `fromIn === toIn` above filters it out.
    return newAncestors.has(outside);
  });
  if (crossing !== undefined) {
    return refuse(
      "hierarchy",
      `Moving it would connect a container to its own descendant: "${crossing.from}" ↔ "${crossing.to}" [R12]. Delete that edge first`,
    );
  }
  // **An in-place move emits no op.** If it did, `node.move` in `core.patch` always returns an inverse
  // even for an in-place move, so the store pushes an undo entry and clears the redo stack: nothing
  // changed, yet history is polluted and dirty shows. The canvas reorder path had this check (#42), but
  // since the policy was inline the outline did not inherit it: moved up into the planner so both callers
  // have it.
  if (parentId === node.parentId) {
    const siblings = (parentId === null ? model.rootIds : (model.nodes.get(parentId)?.childIds ?? [])).filter(
      (c) => c !== nodeId,
    );
    const at = index ?? siblings.length;
    const cur = (parentId === null ? model.rootIds : (model.nodes.get(parentId)?.childIds ?? [])).indexOf(nodeId);
    // **In after-removal coordinates the original slot is still `cur`.** Reinserting at `cur` into the
    // list without itself lands after the `cur` earlier siblings = the original position, and
    // `cur ≤ siblings.length` always holds (it was in that list), so no clamp is needed. At first
    // `Math.min(cur, siblings.length)` was also used, but the mutant sweep exposed it as
    // **unreachable redundancy**.
    if (at === cur) return refuse("noop", "It is already there");
  }

  const move: Extract<DocPatchOp, { op: "node.move" }> = { op: "node.move", id: nodeId, parentId };
  if (index !== undefined) move.index = index;
  const ops: DocPatchOp[] = [move];

  if (isAutoParent(model, parentId)) {
    if (node.def.position !== undefined) ops.push({ op: "node.set", id: nodeId, field: "position", value: undefined });
  } else if (anchor != null) {
    ops.push({ op: "node.set", id: nodeId, field: "position", value: toRelativeIn(parentId, anchor) });
  } else if (parentId !== node.parentId && node.def.position !== undefined) {
    // **If the parent changes and there is no anchor, remove the position.** Left in place, a value
    // relative to the old parent is silently reread in the new parent's frame (R10 defines positions
    // relative to the parent content box): measured 916px jump with 0 diagnostics. The only reason for no
    // anchor is that the node has no scene rect (inside a document `collapsed` subtree), and then **there
    // is no screen position to keep**. Removing it lets the new parent or ELK decide, so no wrong value
    // remains: better not to pretend to know what is unknown.
    ops.push({ op: "node.set", id: nodeId, field: "position", value: undefined });
  }

  /**
   * **Bake both chains** (#81). The level of the old parent is rearranged because a child left, and the
   * level of the new parent because a new obstacle appears: both are moves the user did not ask for. The
   * two chains overlap from the common ancestor, so `planBake` dedupes.
   *
   * The **whole moving subtree** is excluded. The moving node itself gets its position written or removed
   * above, and its descendants follow the parent, so their current spot must not be baked (it would be
   * reread in the new parent's frame).
   */
  const bake =
    writable === undefined
      ? { ops: [], bakedCount: 0, skipped: [] }
      : planBake({
          model,
          scene: scene ?? null,
          writable,
          levels: [node.parentId, parentId],
          exclude: subtreeOf(model, nodeId),
          toRelativeIn,
        });
  return { ok: true, ops: [...bake.ops, ...ops], bake };
}
