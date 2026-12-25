/**
 * 노드 라벨 인라인 편집 정책 — 03-ux §3.1 더블클릭(리프) · §9.1 `Enter`/`F2` · §4.2 `Mod+G` 직후
 * (백로그 #66).
 *
 * ## 진입점이 넷이고 규칙이 서로 다르다
 *
 * | 진입 | 대상 | 근거 |
 * |---|---|---|
 * | 더블클릭 | **리프만** | §3.1:469 — 컨테이너 더블클릭은 컨텍스트 진입(R24)이 가져갔다 |
 * | `Enter` | **리프만** | §3.3 이 선택된 **컨테이너**의 `Enter` 를 컨텍스트 진입에 배정했다 |
 * | `F2` | **노드 전부** | §9.1 이 조건 없이 배정했다 — 컨테이너 라벨을 고칠 유일한 키다 |
 * | `Mod+G` 직후 | 새 컨테이너 | §4.2:587 *"라벨 인라인 편집 즉시 진입"* |
 *
 * 그래서 "편집할 수 있나" 는 **진입 경로에 따라 다르다**. 한 술어로 뭉개면 더블클릭이 컨테이너를
 * 편집하게 되어 R24 를 덮어쓴다.
 *
 * ## 값 규칙은 인스펙터와 **같은 것**을 쓴다
 *
 * `label` 은 생략 시 `id` 를 표시한다(01-schema §85). 그래서 빈 문자열은 "빈 라벨" 이 아니라
 * **필드 삭제**이고, 그것이 이미 `blankAsAbsent` 로 있다. 커밋도 `planCommit` 을 통과시켜 값이
 * 같으면 op 을 내지 않는다 — 두 벌이면 인라인으로 고친 것과 인스펙터로 고친 것이 다른 문서를 만든다.
 */
import type { DocPatchOp, NodeId, ResolvedModel, Scene } from "@archflow/core";
import { blankAsAbsent, planCommit } from "./inspectorEdits.js";

/** 편집을 시작한 경로 — 대상 자격이 경로마다 다르다(위 표). */
export type LabelEditEntry = "dblclick" | "enter" | "f2" | "group";

export type LabelEditRefusal = {
  ok: false;
  reason: "nomodel" | "notfound" | "hidden" | "container";
  message: string;
};
export type LabelEditOk = {
  ok: true;
  nodeId: NodeId;
  /** 편집 시작 시 입력칸에 넣을 값 — 라벨이 없으면 **빈 문자열**(placeholder 가 id 를 보여 준다). */
  initial: string;
};

/**
 * 이 노드를 이 경로로 인라인 편집할 수 있나.
 *
 * `hidden` 을 거부하는 이유: 접힌 조상 안이나 뷰에서 숨은 노드는 화면에 rect 가 없어 편집칸을 놓을
 * 자리가 없다. `pruneSelection` 이 "선택은 화면에 있다" 를 지키는 것과 같은 규칙이다.
 */
export function labelEditScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  nodeId: NodeId;
  entry: LabelEditEntry;
}): LabelEditOk | LabelEditRefusal {
  const { model, scene, nodeId, entry } = args;
  if (model === null) return { ok: false, reason: "nomodel", message: "No document yet" };
  const node = model.nodes.get(nodeId);
  if (node === undefined) return { ok: false, reason: "notfound", message: `No such node: ${nodeId}` };

  const sceneNode = scene?.nodes.find((n) => n.id === nodeId && !n.hidden);
  if (sceneNode === undefined) {
    return { ok: false, reason: "hidden", message: "A node that is not on screen cannot be edited" };
  }

  // 더블클릭·Enter 는 컨테이너를 건드리지 않는다 — 그 제스처는 컨텍스트 진입 소유다(R24 · §3.3).
  if (node.isContainer && (entry === "dblclick" || entry === "enter")) {
    return {
      ok: false,
      reason: "container",
      message: "Press F2 to edit a container label; double-click and Enter go inside it",
    };
  }

  return { ok: true, nodeId, initial: node.def.label ?? "" };
}

/**
 * 커밋 — 값이 그대로면 **빈 배열**(undo 엔트리를 만들지 않는다).
 *
 * 빈 문자열은 필드 삭제다(`blankAsAbsent`). 그래서 `nginx` 의 라벨을 지우면 문서에서 `label` 키가
 * 사라지고 화면에는 id 가 그대로 남는다 — 사용자에게는 "원래대로" 로 보이고, 그것이 스키마 기본값의
 * 의미다(01-schema §85 *"생략 시 id 그대로"*).
 */
export function planLabelCommit(args: {
  model: ResolvedModel | null;
  nodeId: NodeId;
  next: string;
}): DocPatchOp[] {
  const { model, nodeId, next } = args;
  const current = model?.nodes.get(nodeId)?.def.label;
  const plan = planCommit(blankAsAbsent, current, next.trim());
  if (plan === null) return [];
  return [{ op: "node.set", id: nodeId, field: "label", value: plan.value }];
}

/** 배너 문구 — 삭제와 변경을 구분해 말한다. */
export function describeLabelCommit(nodeId: NodeId, next: string): string {
  return next.trim() === ""
    ? `Cleared the label of "${nodeId}"; the id is shown instead · Mod+Z to undo`
    : `Changed the label to "${next.trim()}" · Mod+Z to undo`;
}
