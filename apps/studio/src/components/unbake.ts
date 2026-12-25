/**
 * **자동배치로 되돌리기** — 굳은 좌표를 지워 ELK 에게 자리를 다시 맡긴다. 백로그 #81-D.
 *
 * bake(#58 · #81)가 좌표를 쓰는 제스처마다 문서에 `position` 을 심으므로, **지우는 길이 없으면
 * 편도 티켓**이다. undo 지평을 넘기면 캔버스 사용자에게 남는 복귀 경로가 소스 패널 수동 편집뿐이다.
 *
 * 규칙은 `size` 의 `자동/지정` 토글과 **같다** — "자동" 은 필드를 **지우는 것**이지 어떤 값을 쓰는
 * 것이 아니다(§10.1 P5: 기본값은 파일에 쓰지 않는다). 그래서 되돌린 문서는 처음부터 좌표가 없던
 * 문서와 **바이트가 같아진다**(실측: 원본 소스로 정확히 복귀).
 *
 * §4.5 의 전역 자동배치는 이것과 반대다 — 그쪽은 좌표를 **쓴다**(적용이지 복귀가 아니다).
 */
import { plural } from "@archflow/core";
import type { DocPatchOp, NodeId, ResolvedModel } from "@archflow/core";

export interface UnbakePlan {
  ok: true;
  /** **한 배열** — undo 1회에 함께 돌아온다(R35). */
  ops: DocPatchOp[];
  /** 좌표를 지운 노드 수. */
  count: number;
}

export interface UnbakeRefusal {
  ok: false;
  reason: "nomodel" | "nonode" | "none";
  message: string;
}

/**
 * `scope: "self"` — 이 노드만. `scope: "children"` — 직계 자식 전부(컨테이너 액션).
 *
 * 자식 범위는 **한 레벨만** 내려간다. 자손까지 훑으면 사용자가 다른 컨테이너 안에서 손으로 맞춘
 * 배치까지 날아가는데, 그 컨테이너를 선택해서 다시 누르면 될 일이다 — 되돌리기 어려운 쪽을
 * 기본으로 두지 않는다.
 */
export function planUnbake(args: {
  model: ResolvedModel | null;
  nodeId: NodeId;
  scope: "self" | "children";
}): UnbakePlan | UnbakeRefusal {
  const { model, nodeId, scope } = args;
  if (model === null) return { ok: false, reason: "nomodel", message: "No document yet" };
  const node = model.nodes.get(nodeId);
  if (node === undefined) return { ok: false, reason: "nonode", message: `No such node: "${nodeId}"` };

  const ids = scope === "self" ? [nodeId] : node.childIds;
  const ops: DocPatchOp[] = [];
  for (const id of ids) {
    if (model.nodes.get(id)?.def.position == null) continue;
    ops.push({ op: "node.set", id, field: "position", value: undefined });
  }
  if (ops.length === 0) {
    return {
      ok: false,
      reason: "none",
      message: scope === "self" ? "Already on auto layout" : "No child has a fixed position",
    };
  }
  return { ok: true, ops, count: ops.length };
}

export function describeUnbake(plan: UnbakePlan): string {
  return `Cleared ${plural(plan.count, "position")}; auto layout places them again · Mod+Z to undo`;
}
