/**
 * **Position and size commits in a free scope**: drag (same parent) and resize. 03-ux §3.4, §4.4,
 * backlog #81.
 *
 * These two existed only inline in `Canvas` and **lacked bake**: so a 20px drag moved 11 siblings by
 * up to 902px (measured). The policy is moved up into a planner so that it follows the contract of
 * `bake.ts` ("writing `position` in a free scope comes with bake") just like the other five tools.
 *
 * **Auto parents are outside this file.** Dragging a child of row/column/grid changes order, not
 * position (§3.4), so the caller sends `node.move`, as with a Figma Auto Layout frame.
 */
import type { DocPatchOp, NodeId, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { planBake, type BakePlan } from "./bake.js";

export interface MovePlan {
  ok: true;
  /** **One array**: bake and the main edit are grouped into one undo entry (R35). */
  ops: DocPatchOp[];
  bake: BakePlan;
}

export interface MoveRefusal {
  ok: false;
  reason: "nomodel" | "nonode" | "noop";
  message: string;
}

/**
 * Commits the spot a node was dragged to (same parent, free scope).
 *
 * **Emits no op if nothing changed**: if the rounded position is the same, only the bake would remain,
 * which edits the document for a gesture in which the user did nothing (0px drag, click). It only
 * pollutes history and dirty.
 */
export function planFreeMove(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  writable: ReadonlySet<NodeId>;
  nodeId: NodeId;
  /** The drop spot (absolute, world). */
  absolute: Vec2;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): MovePlan | MoveRefusal {
  const { model, scene, writable, nodeId, absolute, toRelativeIn } = args;
  if (model === null) return { ok: false, reason: "nomodel", message: "No document yet" };
  const node = model.nodes.get(nodeId);
  if (node === undefined) return { ok: false, reason: "nonode", message: `No such node: "${nodeId}"` };

  const parentId = node.parentId;
  const next = toRelativeIn(parentId, absolute);
  const cur = node.def.position;
  if (cur != null && Math.round(cur.x) === next.x && Math.round(cur.y) === next.y) {
    return { ok: false, reason: "noop", message: "It is already there" };
  }

  const bake = planBake({
    model,
    scene,
    writable,
    levels: [parentId],
    // The dragged node gets its position written below: the same node must not get two ops.
    exclude: new Set([nodeId]),
    toRelativeIn,
  });
  return {
    ok: true,
    ops: [...bake.ops, { op: "node.set", id: nodeId, field: "position", value: next }],
    bake,
  };
}

/**
 * Commits a resize result (free scope).
 *
 * **The resized node itself is also a bake target**: this differs from dragging and is the easiest
 * place to get wrong in this design. In a resize the cursor is not the source of truth for the position
 * (the east/south handles write no `position` at all), so excluding itself would leave it the **only
 * node without a position** at that level, and ELK would place it again on its own (measured: a 192px
 * jump). So the exclusion rule is not "the dragged node" but **"the node whose `position` this commit
 * writes"**.
 *
 * The caller decides whether to write `position` as well (only when a top/left handle moved the
 * origin). Only then does it go into the exclusion set.
 */
export function planResizeCommit(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  writable: ReadonlySet<NodeId>;
  nodeId: NodeId;
  /** Size op (`null` if unchanged). The caller computes it (clamping to a minimum size is a UI concern). */
  sizeOp: DocPatchOp | null;
  /** The new absolute position if the origin moved, otherwise `null`. */
  origin: Vec2 | null;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): MovePlan | MoveRefusal {
  const { model, scene, writable, nodeId, sizeOp, origin, toRelativeIn } = args;
  if (model === null) return { ok: false, reason: "nomodel", message: "No document yet" };
  const node = model.nodes.get(nodeId);
  if (node === undefined) return { ok: false, reason: "nonode", message: `No such node: "${nodeId}"` };
  if (sizeOp === null && origin === null) return { ok: false, reason: "noop", message: "Nothing changed" };

  const parentId = node.parentId;
  const own: DocPatchOp[] = [];
  if (sizeOp !== null) own.push(sizeOp);
  if (origin !== null) {
    own.push({ op: "node.set", id: nodeId, field: "position", value: toRelativeIn(parentId, origin) });
  }
  const bake = planBake({
    model,
    scene,
    writable,
    levels: [parentId],
    // Exclude only when the origin is written: otherwise it must be baked too (see the comment above).
    exclude: origin !== null ? new Set([nodeId]) : new Set<NodeId>(),
    toRelativeIn,
  });
  return { ok: true, ops: [...bake.ops, ...own], bake };
}

/**
 * Prevents the rearrangement caused by node **creation**: bakes the **existing siblings**, not the new
 * node.
 *
 * Not limited by parent mode: adding a child to an auto container also spreads that container's auto
 * size upward and **rearranges free ancestor levels** (measured: adding one child to a column moved 8
 * nodes outside the container by +112px). `bakeScan` skips auto levels themselves, so no dead positions
 * (W303) appear.
 */
export function planCreationBake(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  writable: ReadonlySet<NodeId>;
  /** The parent the new node goes into. `null` = top level. */
  parentId: NodeId | null;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): BakePlan {
  const { model, scene, writable, parentId, toRelativeIn } = args;
  if (model === null) return { ops: [], bakedCount: 0, skipped: [] };
  return planBake({ model, scene, writable, levels: [parentId], exclude: new Set<NodeId>(), toRelativeIn });
}
