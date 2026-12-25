/**
 * **재부모화 정책** — "부모를 바꾸면 어떤 op 열이 나가는가" 의 전부. 02-boxmodel §1 · §40, 03-ux §3.4.
 *
 * 이 정책은 `Canvas.handleNodeDragStop` **안에 인라인으로만** 있었다. 소비자가 하나였을 때는 그것이
 * 문제가 아니었지만, 아웃라인 행 DnD(03-ux §1.3 탭B)가 **좌표 없이** 같은 결정을 내려야 하는 두 번째
 * 소비자로 등장하면서 정책이 두 벌이 될 자리가 됐다. `planNodeCreation` 과 같은 이유로 순수 플래너로
 * 뺀다 — UI 층에 조립을 남기면 테스트가 정책을 통과하지 않고 op 를 손으로 만들어 **반대 동작을
 * 고정**하는 일이 실제로 있었다(#34 정리 리뷰).
 *
 * 두 소비자의 유일한 차이는 **보존할 좌표를 어디서 얻는가**다. 캔버스는 마우스가 놓인 자리
 * (`node.position`)를, 아웃라인은 그 노드가 **지금 있는 자리**(`scene` rect 의 원점)를 준다. 그래서
 * `anchor` 를 파라미터로 받는다 — 둘 다 "이 절대 좌표를 새 부모 기준으로 다시 쓴다" 라는 같은 계약이다.
 *
 * 거부를 던지지 않고 값으로 돌려준다(`planEdgeCreation` 과 같은 모양). 사이클은 특히 중요하다 —
 * `applyOps` 에는 자손 검사가 없어서 사이클 op 가 `PatchError`("부모 노드 없음") → **E999 진단**으로
 * 나온다. 캔버스는 기하 경로(`containerAt` 의 `excludeSubtree`)가 애초에 그런 드롭을 만들지 않지만,
 * 인덱스만 들고 오는 호출자에게는 여기가 유일한 방어선이다.
 */
import { ignoresChildPosition, type DocPatchOp, type NodeId, type ResolvedModel, type Scene, type Vec2 } from "@archflow/core";
import { planBake, type BakePlan } from "./bake.js";
import { subtreeOf } from "./insertionIndex.js";

export type ReparentRefusalReason = "missing" | "cycle" | "index" | "noop" | "hierarchy";

export interface ReparentPlan {
  ok: true;
  /** **한 배열**로 내보내야 한다 — 스토어가 배열을 undo 1건으로 처리한다(§40 "1개 원자 커맨드"). */
  ops: DocPatchOp[];
  /** bake 결과(#81) — 배너가 읽는다. `scene`·`writable` 을 안 주면 전부 0/빈 배열이다. */
  bake: BakePlan;
}

export interface ReparentRefusal {
  ok: false;
  reason: ReparentRefusalReason;
  message: string;
}

const refuse = (reason: ReparentRefusalReason, message: string): ReparentRefusal => ({ ok: false, reason, message });

/** 부모가 자식 좌표를 무시하는가. 최상위(`null`)는 ELK 가 좌표를 존중하므로 **auto 가 아니다**. */
export function isAutoParent(model: ResolvedModel | null, parentId: NodeId | null): parentId is NodeId {
  return parentId !== null && ignoresChildPosition(model?.nodes.get(parentId)?.def.layout?.mode);
}

/**
 * 노드를 새 부모(또는 최상위)로 옮기는 op 열.
 *
 * - `index` 는 **제거 후** 리스트 기준이다(`core.patch` 가 remove → insert 로 처리). 호출자가 이미 그
 *   좌표계로 준 값이어야 한다 — `insertionAt` 은 `exclude` 로, 아웃라인은 형제 목록에서 자기를 빼고
 *   세어서 맞춘다. 여기서는 **정의역만 검사**한다: 음수·소수에서 core(메모리)와 io(소스)가 갈려
 *   진단 0건으로 doc↔source 가 어긋난다(백로그 #11).
 * - auto 부모로 가면 `position` 을 **지운다**. 남기면 무시될 죽은 필드다(W303) — 그리고 `dispatch` 는
 *   validate 를 다시 돌리지 않으므로 다음 로드까지 경고도 안 뜬다.
 * - free 부모·최상위로 가면 `anchor` 를 새 부모 기준 상대 좌표로 바꿔 넣는다(§40 의
 *   `newRel = childAbs − newParentAbs − contentOffset(newParent)`). 그 계약은 스토어가 소유한다(#35).
 */
export function planReparent(args: {
  model: ResolvedModel | null;
  nodeId: NodeId;
  /** 새 부모. `null` = 최상위. */
  parentId: NodeId | null;
  /** 형제 삽입 위치(제거 후 기준). 생략 = 끝에 추가. */
  index?: number;
  /**
   * 보존할 **절대** 좌표(원점). free 부모·최상위로 갈 때만 쓰인다. auto 부모로만 가는 호출자는
   * 넘기지 않아도 된다.
   */
  anchor?: Vec2 | null;
  /** 절대 → 새 부모 상대 변환. 스토어의 `toRelativePositionIn` 을 그대로 넘긴다. */
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
  /**
   * bake 용(#81). **둘 다 주면** 나간 부모 사슬과 들어간 부모 사슬을 함께 굳혀 형제 재배치를 막는다.
   * 생략하면 bake 없이 예전처럼 동작한다 — 좌표를 안 쓰는 호출자(순서만 바꾸는 auto 이동)를 위한 것이고,
   * **좌표를 쓰는 호출자는 반드시 넘겨야 한다**(`bake.ts` 머리의 계약).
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
    // 자기 자신 포함 — `subtreeOf` 가 뿌리를 집합에 넣는다.
    return refuse("cycle", `A node cannot move into itself or its own descendant: "${nodeId}" → "${parentId}"`);
  }
  if (index !== undefined && (!Number.isInteger(index) || index < 0)) {
    return refuse("index", `The insert index must be an integer of 0 or more: ${index}`);
  }
  /**
   * **이 이동이 조상↔자손 엣지를 만들면 거부한다**(E211 / R12 — 포함 관계에서 라우팅이 정의되지
   * 않는다). `planEdgeCreation` 이 **엣지를 만드는 쪽**에서 같은 규칙을 이미 막고 있는데
   * (`hierarchy` 거부, 그 파일 주석: *"만들게 두면 만드는 순간 빨간 진단이 뜨므로 생성 시점에
   * 막는다"*) **노드를 옮기는 쪽**에는 없었다 — 같은 위반을 반대 방향에서 만들 수 있었다.
   *
   * 실측으로 드러났다(#54): 픽스처에서 `nginx` 를 `svcs` 로 옮기면 기존 `nginx -> svcs` 엣지가
   * 포함 관계가 되어 E211 이 난다. 예전에는 `dispatch` 가 문서를 재검증하지 않아 **진단 0건으로
   * 통과했고** 그 무효 문서가 저장까지 갔다(그 침묵을 이 커밋이 함께 없앴다).
   *
   * 엣지를 자동으로 지우지 않는 이유: 드래그 한 번에 사용자의 엣지를 조용히 없애는 것이 거부보다
   * 나쁘다. 지우고 싶으면 삭제 UI(#54)가 그 일을 명시적으로 한다.
   */
  const moving = subtreeOf(model, nodeId);
  const newAncestors = new Set<NodeId>();
  for (let p = parentId; p !== null; p = model.nodes.get(p)?.parentId ?? null) newAncestors.add(p);
  const crossing = model.edges.find((e) => {
    const fromIn = moving.has(e.from);
    const toIn = moving.has(e.to);
    if (fromIn === toIn) return false; // 둘 다 이동 대상이거나 둘 다 아니면 관계가 바뀌지 않는다
    const outside = fromIn ? e.to : e.from;
    // 밖의 끝점이 새 조상이면(= 옮겨 간 곳의 조상 사슬) 포함 관계가 된다. 반대 방향(밖의 끝점이
    // 이동 서브트리의 자손)은 `moving` 에 들어 있으므로 위 `fromIn === toIn` 에서 걸러진다.
    return newAncestors.has(outside);
  });
  if (crossing !== undefined) {
    return refuse(
      "hierarchy",
      `Moving it would connect a container to its own descendant: "${crossing.from}" ↔ "${crossing.to}" [R12]. Delete that edge first`,
    );
  }
  // **제자리는 op 를 내지 않는다.** 내보내면 `core.patch` 의 `node.move` 가 제자리 이동에도 항상
  // inverse 를 돌려주므로 스토어가 undo 엔트리를 쌓고 redo 스택을 비운다 — 아무것도 안 바뀌었는데
  // 히스토리가 더러워지고 dirty 가 뜬다. 캔버스 순서 변경 경로에는 이 검사가 있었는데(#42) 정책이
  // 인라인이라 아웃라인이 물려받지 못했다 — 플래너로 올려 두 호출자가 함께 갖는다.
  if (parentId === node.parentId) {
    const siblings = (parentId === null ? model.rootIds : (model.nodes.get(parentId)?.childIds ?? [])).filter(
      (c) => c !== nodeId,
    );
    const at = index ?? siblings.length;
    const cur = (parentId === null ? model.rootIds : (model.nodes.get(parentId)?.childIds ?? [])).indexOf(nodeId);
    // **제거 후 좌표계에서도 원래 자리는 `cur` 그대로다.** 자기를 뺀 리스트에 `cur` 로 다시 넣으면
    // 앞 형제 `cur` 개 뒤 = 원래 위치이고, `cur ≤ siblings.length` 가 항상 성립하므로(자기가 그
    // 리스트에 있었다) 클램프가 필요 없다. 처음엔 `Math.min(cur, siblings.length)` 를 함께 봤는데
    // mutant 스윕이 그것을 **도달 불가한 중복**으로 드러냈다.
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
    // **부모가 바뀌는데 앵커가 없으면 좌표를 지운다.** 남기면 이전 부모 기준 값이 새 부모 프레임에서
    // 조용히 재해석된다(R10 은 좌표를 부모 content-box 상대로 정의한다) — 실측으로 916px 점프했고
    // 진단은 0건이었다. 앵커가 없는 이유는 그 노드에 scene rect 이 없기 때문뿐이고(문서 `collapsed`
    // 서브트리 안), 그러면 **보존할 화면 위치 자체가 없다**. 지우면 새 부모·ELK 가 정하므로 틀린 값이
    // 남지 않는다 — 모르는 것을 아는 척하지 않는 쪽이 맞다.
    ops.push({ op: "node.set", id: nodeId, field: "position", value: undefined });
  }

  /**
   * **양쪽 사슬을 굳힌다**(#81). 나간 부모 레벨은 자식이 빠져 재배치되고, 들어간 부모 레벨은 새
   * 장애물이 생겨 재배치된다 — 둘 다 사용자가 시키지 않은 이동이다. 두 사슬은 공통 조상부터
   * 겹치므로 `planBake` 가 dedupe 한다.
   *
   * 제외는 **이동 서브트리 전부**다. 옮기는 노드 자신은 위에서 좌표를 쓰거나 지우고, 그 자손은
   * 부모를 따라가므로 지금 자리를 굳히면 안 된다(굳히면 새 부모 프레임에서 재해석된다).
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
