/**
 * Keeps a widened box at its width when the editor pins it.
 *
 * Auto layout widens a leaf whose label does not fit the variant width, but only while the node has no
 * `position` (core `resolve.ts`). So writing just the position narrowed the box back to 160 and squeezed
 * its label, in every gesture that pins nodes: dragging, aligning, grouping, switching a container to
 * free layout, and the siblings pinned along with them.
 *
 * It is done here, on the op list `dispatch` receives, and not in each planner: more than ten planners
 * write positions, and a list of sites goes stale with the next gesture (the lesson of `bake.ts`).
 */
import { normalizeSize } from "@archflow/core";
import type { DocPatchOp, NodeId, ResolvedModel, ResolvedNode, Size } from "@archflow/core";

/** The size to write when this node gets a position. `undefined`: the width does not depend on it. */
export function sizeToPin(node: ResolvedNode | undefined): Size | undefined {
  if (node?.autoSize === undefined) return undefined;
  if (node.def.position != null || normalizeSize(node.def.size) !== undefined) return undefined;
  return { ...node.autoSize };
}

/** Is the written size exactly what auto layout would give? Then dropping it changes nothing on screen. */
export function isPinnedAutoSize(node: ResolvedNode | undefined): boolean {
  const size = normalizeSize(node?.def.size);
  const auto = node?.autoSize;
  return size !== undefined && auto !== undefined && size.w === auto.w && size.h === auto.h;
}

/**
 * Adds the matching `size` op for each position op: written when a widened leaf gets its first position,
 * removed when the position is cleared, so `Back to auto layout` leaves no trace in the document.
 * A size set in the same op list wins.
 */
export function withPinnedSizes(model: ResolvedModel | null, ops: DocPatchOp[]): DocPatchOp[] {
  if (model === null) return ops;
  const pins = new Map<NodeId, boolean>();
  const sized = new Set<NodeId>();
  for (const op of ops) {
    if (op.op !== "node.set") continue;
    if (op.field === "position") pins.set(op.id, op.value != null);
    if (op.field === "size") sized.add(op.id);
  }
  const extra: DocPatchOp[] = [];
  for (const [id, pinned] of pins) {
    if (sized.has(id)) continue;
    const node = model.nodes.get(id);
    if (pinned) {
      const size = sizeToPin(node);
      if (size !== undefined) extra.push({ op: "node.set", id, field: "size", value: size });
    } else if (node?.def.position != null && isPinnedAutoSize(node)) {
      extra.push({ op: "node.set", id, field: "size", value: undefined });
    }
  }
  return extra.length === 0 ? ops : [...ops, ...extra];
}
