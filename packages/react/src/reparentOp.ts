/**
 * reparentOp: encodes a reparent at drop time as a single DocPatchOp (node.move) (R35).
 * A pure function. Without index the field is omitted entirely (keeps the "omitted = append at the
 * end" convention of the handlers and the inverse computation).
 */
import type { DocPatchOp, NodeId } from "@archflow/core";

export function reparentOp(nodeId: NodeId, newParentId: NodeId | null, index?: number): DocPatchOp {
  const op: Extract<DocPatchOp, { op: "node.move" }> = {
    op: "node.move",
    id: nodeId,
    parentId: newParentId,
  };
  if (index !== undefined) op.index = index;
  return op;
}
