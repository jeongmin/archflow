/**
 * reparentOp — 드롭 시점 reparent 를 단일 DocPatchOp(node.move) 로 인코딩(R35).
 * 순수 함수. index 미지정 시 필드 자체를 생략한다(핸들러/inverse 계산의 "생략=끝에 추가" 관례 보존).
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
