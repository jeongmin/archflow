/**
 * 노드 id 바꾸기 — 03-ux §1.5 인스펙터 미구현 항목(`id 수정`).
 *
 * **op 은 처음부터 있었다.** `core` 의 `node.rename` 과 io 의 참조 재작성(엣지 문자열·`from`/`to` ·
 * 뷰의 `collapse`/`expand`/`match.nodes`)이 갖춰져 있는데 **누르는 자리만 없었다** — 인스펙터의
 * `id: nginx` 는 정적 텍스트였다.
 *
 * ## 왜 플래너를 따로 두는가
 *
 * `core` 는 충돌을 **던져서** 막는다(`PatchError: id 충돌`). 던지면 스토어가 op 전체를 취소하고
 * 사용자는 붉은 배너 하나를 본다 — 무엇을 고쳐야 하는지는 안 알려 준다. 이 리포의 관례대로
 * (`planDeletion`·`planReparent`·`planGroup`) **누르기 전에** 판정하고 사유를 문장으로 준다.
 *
 * 검사는 셋이고 순서가 곧 사용자에게 유용한 순서다:
 * 1. 안 바뀜 → 조용히 no-op(입력칸에서 blur 만 해도 커밋이 오므로 흔하다)
 * 2. R3 위반 → 패턴을 그대로 보여 준다. 이것을 통과 못 하면 저장해도 **E105** 가 뜬다
 * 3. 충돌 → 그 id 를 이미 누가 쓰는지 알려 준다
 */
import { ID_RE, type DocPatchOp, type NodeId, type ResolvedModel } from "@archflow/core";

export interface RenamePlan {
  ok: true;
  /** 안 바뀐 경우 빈 배열 — 호출자가 dispatch 해도 히스토리가 안 생긴다. */
  ops: DocPatchOp[];
  from: NodeId;
  to: NodeId;
}

export interface RenameRefusal {
  ok: false;
  reason: "pattern" | "collision" | "missing";
  /** 사용자에게 그대로 보여 줄 문장. */
  message: string;
}

export function planRename(args: {
  model: ResolvedModel | null;
  id: NodeId;
  newId: string;
}): RenamePlan | RenameRefusal {
  const { model, id } = args;
  // 앞뒤 공백은 사용자가 의도한 값이 아니다 — 붙여넣기에서 흔하고, R3 를 확실히 어긴다.
  const to = args.newId.trim();
  if (model === null) return { ok: false, reason: "missing", message: "There is no document" };
  if (!model.nodes.has(id)) {
    return { ok: false, reason: "missing", message: `No such node: ${id}` };
  }
  if (to === id) return { ok: true, ops: [], from: id, to };
  if (!ID_RE.test(to)) {
    return {
      ok: false,
      reason: "pattern",
      message: `An id must be lowercase kebab-case: ^[a-z][a-z0-9_-]{0,63}$ (got ${to === "" ? "an empty value" : to})`,
    };
  }
  if (model.nodes.has(to)) {
    return { ok: false, reason: "collision", message: `This id already exists: ${to}` };
  }
  return { ok: true, ops: [{ op: "node.rename", id, newId: to }], from: id, to };
}

/**
 * 성공 문구 — 배너가 쓴다.
 *
 * **참조가 함께 고쳐진다는 사실을 말한다.** 그것이 이 편집에서 사용자가 가장 알고 싶은 것이다:
 * 엣지 문자열 안의 이름과 뷰의 노드 목록이 손대지 않아도 따라간다(io `renameNode`).
 */
export function describeRename(plan: RenamePlan): string {
  if (plan.ops.length === 0) return "The id is unchanged";
  return `Renamed the id ${plan.from} → ${plan.to} and updated references in edges and views (Mod+Z to undo)`;
}
