/**
 * Waypoint commit policy: 03-ux §8.3, 01-schema §4.1 (coordinate system), W308 (backlog #65).
 *
 * ## Why the commit pins positions as well
 *
 * `waypoints` are **absolute positions** (§4.1). So if the layout decides where an endpoint goes
 * (auto layout), the waypoints drift on every re-layout, and the spec settled that case as
 * *"W308 warning + ignore waypoints"* (§450).
 *
 * Turning that rule on as is **effectively killed shipped waypoint editing** (measured: 1 of 14 edges
 * in platform valid, 0 of 8 in minimal). The spec assumes *"a diagram whose manual positions are
 * already settled"*, but the documents in this repo default to auto layout, so the assumption does
 * not hold, and a feature R23 had pulled into v1 became nearly unusable.
 *
 * So **the UI creates the precondition**: at the moment a waypoint is made, the endpoint is pinned
 * where it is. The waypoints are then valid and W308 does not appear. Alignment in #58 does the same
 * thing for the same reason (alignment writes positions, so it bakes the related nodes first), and
 * its `bakeTargets` is reused as is.
 *
 * ## The bake scope is more than one endpoint
 *
 * A free container hands ELK **only the children without positions** and seeds the positioned
 * siblings as obstacles. So pinning one sibling re-places all the others. The measured table at the
 * top of `alignment.ts` records that scope (the parent level alone is not enough; **all unpositioned
 * siblings at every ancestor level** are needed). `bakeTargets` already implements that rule.
 *
 * ## Some places cannot be pinned
 *
 * If an endpoint is inside a `row`/`column`/`grid` parent, `position` is ignored entirely (W303).
 * Pinning then cannot make the waypoints valid, so the commit is **refused**: committing silently
 * would leave only dead positions in the document with the screen unchanged (a variant of the button
 * that does nothing).
 */
import type { DocPatchOp, NodeId, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { isLayoutPlaced, plural } from "@archflow/core";
import { bakeTargets } from "./bake.js";
import { isAutoParent } from "./reparent.js";

export interface WaypointPlan {
  ok: true;
  /** **One array**: the bake and the waypoints must be bundled into a single undo entry (R35). */
  ops: DocPatchOp[];
  /** Number of nodes whose position this commit newly pinned. 0 means all were already pinned. */
  bakedCount: number;
}
export interface WaypointRefusal {
  ok: false;
  reason: "nomodel" | "noedge" | "managed";
  message: string;
}

const parentModeOf = (model: ResolvedModel, id: NodeId): string | undefined => {
  const n = model.nodes.get(id);
  if (n === undefined || n.parentId === null) return undefined;
  return model.nodes.get(n.parentId)?.def.layout?.mode;
};

/** Does the layout decide where this node goes? **Same predicate** as `validate` (W308) and `compileEdges`. */
export function endpointIsLoose(model: ResolvedModel, id: NodeId): boolean {
  const n = model.nodes.get(id);
  if (n === undefined) return false;
  return isLayoutPlaced(n.def.position != null, parentModeOf(model, id));
}

/**
 * Waypoint commit plan: pins the endpoints (and the free siblings at their ancestor levels) where
 * they are, if needed.
 *
 * With `waypoints === undefined` (remove all) there is no reason to pin: planting positions while
 * deleting would give "delete" the side effect of baking other nodes' positions.
 */
export function planWaypointCommit(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  edgeId: string;
  /** Node ids the source can edit (store `writableNodes`): prevents bake from touching alias items and
   * cancelling the whole batch (#57). See the comment on `bakeTargets`. */
  writable: ReadonlySet<NodeId>;
  waypoints: readonly Vec2[] | undefined;
  /** Absolute (world) → relative to the parent content box. The store owns it (#35, injected like `planAlign`). */
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): WaypointPlan | WaypointRefusal {
  const { model, scene, edgeId, waypoints, toRelativeIn, writable } = args;
  if (model === null) return { ok: false, reason: "nomodel", message: "No document yet" };
  const edge = model.edges.find((e) => e.id === edgeId);
  if (edge === undefined) return { ok: false, reason: "noedge", message: `No such edge: ${edgeId}` };

  const set: DocPatchOp = {
    op: "edge.set",
    id: edgeId,
    field: "waypoints",
    value: waypoints !== undefined && waypoints.length > 0 ? [...waypoints] : undefined,
  };
  // Removal does not pin: deleting must not bake other nodes' positions.
  if (waypoints === undefined || waypoints.length === 0) return { ok: true, ops: [set], bakedCount: 0 };

  const loose = [edge.from, edge.to].filter((id) => endpointIsLoose(model, id));
  if (loose.length === 0) return { ok: true, ops: [set], bakedCount: 0 };

  // Positions are ignored inside an auto parent, so pinning cannot make them valid (W303).
  const managed = loose.filter((id) => isAutoParent(model, model.nodes.get(id)?.parentId ?? null));
  if (managed.length > 0) {
    const mode = model.nodes.get(model.nodes.get(managed[0]!)!.parentId!)?.def.layout?.mode ?? "auto";
    return {
      ok: false,
      reason: "managed",
      message: `The endpoint (${managed.join(", ")}) is inside a ${mode} layout and its position cannot be fixed, so waypoints are ignored; change that container to free`,
    };
  }

  // All unpositioned siblings from each endpoint's parent level up to the root (the measured scope of
  // #58), deduplicated. Hidden siblings are baked too, for the same reason as `bakeRectOf`
  // (otherwise they get re-placed off screen).
  const rectOf = (id: NodeId): Vec2 | undefined => {
    const r = scene?.nodes.find((n) => n.id === id)?.rect;
    return r === undefined ? undefined : { x: r.x, y: r.y };
  };
  const seen = new Set<NodeId>();
  const bakeOps: DocPatchOp[] = [];
  for (const endpoint of loose) {
    const parentId = model.nodes.get(endpoint)?.parentId ?? null;
    for (const id of bakeTargets(model, scene, parentId, writable)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const at = rectOf(id);
      if (at === undefined) continue;
      const level = model.nodes.get(id)?.parentId ?? null;
      bakeOps.push({ op: "node.set", id, field: "position", value: toRelativeIn(level, at) });
    }
  }

  return { ok: true, ops: [...bakeOps, set], bakedCount: bakeOps.length };
}

/** One-sentence result: reported only when positions were baked (the part the user did not ask for). */
export function describeWaypointCommit(plan: WaypointPlan): string | null {
  if (plan.bakedCount === 0) return null;
  return `Fixed ${plural(plan.bakedCount, "position")} in the document to apply the waypoint · Mod+Z to undo`;
}
