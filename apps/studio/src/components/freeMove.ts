/**
 * **free 스코프의 위치·크기 커밋** — 드래그(부모 유지)와 리사이즈. 03-ux §3.4 · §4.4, 백로그 #81.
 *
 * 이 둘은 `Canvas` 안에 인라인으로만 있었고 **bake 가 빠져 있었다** — 그래서 20px 드래그가 형제
 * 11개를 최대 902px 옮겼다(실측). 정책을 플래너로 올려 `bake.ts` 의 계약("free 스코프에 `position`
 * 을 쓰면 bake 를 동반한다")을 다른 다섯 도구와 똑같이 따르게 한다.
 *
 * **auto 부모는 이 파일의 소관이 아니다.** row/column/grid 자식의 드래그는 좌표가 아니라 순서를
 * 바꾸므로(§3.4) 호출부가 `node.move` 로 보낸다 — 피그마 Auto Layout 프레임과 같다.
 */
import type { DocPatchOp, NodeId, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { planBake, type BakePlan } from "./bake.js";

export interface MovePlan {
  ok: true;
  /** **한 배열** — bake 와 본 편집이 undo 1엔트리로 묶인다(R35). */
  ops: DocPatchOp[];
  bake: BakePlan;
}

export interface MoveRefusal {
  ok: false;
  reason: "nomodel" | "nonode" | "noop";
  message: string;
}

/**
 * 드래그로 옮긴 자리를 커밋한다(부모 유지 · free 스코프).
 *
 * **무변경이면 op 를 내지 않는다** — 반올림 후 좌표가 같으면 bake 만 남는데, 그건 사용자가 아무것도
 * 안 한 제스처(0px 드래그·클릭)에 문서를 고치는 셈이다. 히스토리와 dirty 만 더러워진다.
 */
export function planFreeMove(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  writable: ReadonlySet<NodeId>;
  nodeId: NodeId;
  /** 놓은 자리(절대·월드). */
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
    // 끌던 노드는 아래에서 좌표를 쓴다 — 같은 노드에 op 두 개가 가면 안 된다.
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
 * 리사이즈 결과를 커밋한다(free 스코프).
 *
 * **끌던 노드 자신도 bake 대상이다** — 드래그와 다른 점이고, 이 설계에서 가장 틀리기 쉬운 곳이다.
 * 리사이즈는 커서가 좌표의 정본이 아니라서(동/남 핸들은 `position` 을 아예 안 쓴다) 자신을 제외하면
 * 그 레벨의 **유일한 좌표 없는 노드**로 남아 ELK 가 혼자 다시 놓는다 — 실측 192px 점프. 그래서
 * 제외 규칙은 "끌던 노드" 가 아니라 **"이 커밋이 `position` 을 쓰는 노드"** 다.
 *
 * `position` 을 함께 쓸지는 호출부가 정한다(상/좌 핸들에서 원점이 움직였을 때만). 그 경우에만
 * 제외 집합에 들어간다.
 */
export function planResizeCommit(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  writable: ReadonlySet<NodeId>;
  nodeId: NodeId;
  /** 크기 op(무변경이면 `null`) — 계산은 호출부가 한다(최소 크기 클램프가 UI 소관이다). */
  sizeOp: DocPatchOp | null;
  /** 원점이 움직였으면 새 절대 좌표, 아니면 `null`. */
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
    // 원점을 쓸 때만 제외한다 — 안 쓰면 자신도 굳혀야 한다(위 주석).
    exclude: origin !== null ? new Set([nodeId]) : new Set<NodeId>(),
    toRelativeIn,
  });
  return { ok: true, ops: [...bake.ops, ...own], bake };
}

/**
 * 노드 **생성**이 일으키는 재배치를 막는다 — 새 노드가 아니라 **기존 형제들**을 굳힌다.
 *
 * 부모 mode 로 한정하지 않는다: auto 컨테이너에 자식을 넣어도 그 컨테이너의 auto 크기가 위로 번져
 * **free 조상 레벨이 재배치된다**(실측: column 에 자식 하나 추가 → 컨테이너 밖 8개가 +112px).
 * `bakeScan` 이 auto 레벨 자체는 건너뛰므로 죽은 좌표(W303)는 생기지 않는다.
 */
export function planCreationBake(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  writable: ReadonlySet<NodeId>;
  /** 새 노드가 들어갈 부모. `null` = 최상위. */
  parentId: NodeId | null;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): BakePlan {
  const { model, scene, writable, parentId, toRelativeIn } = args;
  if (model === null) return { ops: [], bakedCount: 0, skipped: [] };
  return planBake({ model, scene, writable, levels: [parentId], exclude: new Set<NodeId>(), toRelativeIn });
}
