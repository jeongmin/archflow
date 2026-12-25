/**
 * 복제 — 03-ux §9.1 `Mod+D` · R25 `Alt+드래그`.
 *
 * ## 원본 `def` 를 복사한다 — 해석된 모델이 아니다
 *
 * `ResolvedNode.def` 는 **파일에 적힌 그대로**다(실측: `nginx` 의 def 에는 `variant` 가 없고
 * `magazine` 에는 `label` 이 없다 — 둘 다 상속으로 채워지는 값이다). 해석된 쪽을 쓰면 기본값과
 * `extends` 결과가 전부 파일에 박혀 P5(기본값을 쓰지 않는다)를 어긴다. `def.children` 도 원본
 * 서브트리라 **깊은 복사 한 번으로 자손까지** 온다.
 *
 * ## 엣지는 복제하지 않는다
 *
 * 사본의 엣지를 어디로 이을지가 모호하다 — 원본의 상대로? 사본끼리? draw.io·Figma 도 노드 하나
 * 복제로 연결선을 만들지 않는다. 선택에 엣지가 섞여 있으면 **조용히 건너뛴다**(거부가 아니다 —
 * 노드도 함께 골랐을 때 아무 일도 안 하면 그게 더 놀랍다).
 *
 * ## 자손이 함께 선택되면 조상만 복제한다
 *
 * 서브트리가 통째로 복사되므로, 자손을 또 복제하면 같은 것이 두 번 생긴다. `planDeletion` 이
 * 같은 이유로 같은 정리를 한다.
 */
import { plural } from "@archflow/core";
import type { DocPatchOp, NodeDef, NodeId, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { uniqueNodeId } from "./nodeCreation.js";
import type { SelectionTarget } from "../selectionVisibility.js";

/**
 * 사본을 원본에서 얼마나 비껴 놓을지(flow px).
 *
 * 정확히 겹치면 사본이 생겼는지 화면으로 알 수 없다. 8의 배수인 이유는 §4.1 그리드 스냅이 8px 라
 * 사본도 격자 위에 남기 위해서다(그 스냅이 구현되면 어긋나지 않는다).
 */
export const DUPLICATE_OFFSET = 16;

export interface DuplicatePlan {
  ops: readonly DocPatchOp[];
  /** 새로 만들어진 최상위 사본들 — 호출자가 선택을 여기로 옮긴다. */
  ids: readonly NodeId[];
  /** 건너뛴 엣지 수 — 알림 문구에 쓴다. */
  skippedEdges: number;
  /**
   * 사본이 들어간 레벨 — bake·겹침 예보의 단위다(형제끼리만 잰다).
   *
   * **호출자가 사본 id 로 이것을 구할 수 없다** — 그 노드는 아직 문서에 없어서 `model.nodes.get`
   * 이 `undefined` 를 준다. 처음 배선이 정확히 그 함정에 빠져 레벨이 늘 루트(`null`)가 됐다.
   * 여럿이면 첫 사본 기준이다.
   */
  level: NodeId | null;
}

/** 선택 중 **다른 선택 항목의 자손인** 노드를 걷어낸다. */
function topmost(model: ResolvedModel, ids: readonly NodeId[]): NodeId[] {
  const set = new Set(ids);
  return ids.filter((id) => {
    for (let p = model.nodes.get(id)?.parentId ?? null; p !== null; p = model.nodes.get(p)?.parentId ?? null) {
      if (set.has(p)) return false;
    }
    return true;
  });
}

/**
 * `def` 를 깊은 복사하면서 **모든 id 를 새로 딴다**. `taken` 은 누적된다.
 *
 * > mutant 스윕에서 `taken.add(id)` 가 살아남았다. 따져 보니 **현재 호출 패턴에서는** 관측되지
 * > 않는다: `taken` 이 문서 전체 id 로 씨딩되고 복제 대상은 반드시 그 안에 있으므로 결과가 항상
 * > 접미사 형태(`a-2`)가 되고, 서로 다른 base 의 접미사는 겹치지 않는다.
 * >
 * > 그래도 **지우지 않았다.** 이 함수가 옳은 이유가 국소 논리가 아니라 *호출자가 넓게 씨딩한다* 는
 * > 전제에 걸려 있다 — 나중에 "형제 id 만" 으로 좁히면 즉시 깨진다(실측: `{a}` 로 씨딩하고 `a` 와
 * > `a-2` 를 함께 복제하면 둘 다 `a-2` 가 되어 E202). 누적은 이 누적자의 존재 이유 자체다.
 * > (앞서 지운 죽은 가드들은 국소 논리만으로 도달 불가였다 — 범주가 다르다.)
 */
function cloneDef(def: Readonly<NodeDef>, taken: Set<NodeId>): NodeDef {
  const id = uniqueNodeId(def.id, taken);
  taken.add(id);
  const out: NodeDef = { ...structuredClone(def), id };
  const kids = def.children;
  if (kids !== undefined) out.children = kids.map((k) => cloneDef(k, taken));
  return out;
}

export function planDuplicate(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  /** 사본을 놓을 절대 좌표. `Alt+드래그` 가 드롭 지점을 준다. 생략하면 원본 + 오프셋. */
  at?: Vec2 | null;
  /** 사본이 들어갈 부모. 생략하면 원본과 같은 부모. */
  parentId?: NodeId | null;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): DuplicatePlan {
  const { model, scene, targets, at = null, toRelativeIn } = args;
  const empty: DuplicatePlan = { ops: [], ids: [], skippedEdges: 0, level: null };
  if (model === null) return empty;
  const skippedEdges = targets.filter((t) => t.kind === "edge").length;
  const picked = topmost(
    model,
    targets.filter((t) => t.kind === "node").map((t) => t.id),
  ).filter((id) => model.nodes.has(id));
  if (picked.length === 0) return { ...empty, skippedEdges };

  const taken = new Set<NodeId>(model.nodes.keys());
  const ops: DocPatchOp[] = [];
  const ids: NodeId[] = [];
  let level: NodeId | null = null;
  let levelSet = false;
  for (const id of picked) {
    const src = model.nodes.get(id)!;
    const parentId = args.parentId !== undefined ? args.parentId : src.parentId;
    if (!levelSet) {
      level = parentId;
      levelSet = true;
    }
    const node = cloneDef(src.def, taken);
    /**
     * **auto 부모에는 좌표를 쓰지 않는다**(#42 · W303). 자리를 정하는 것은 `index` 이고, 사본은
     * 원본 **바로 뒤**가 자연스럽다 — 붙여 만든 것이 목록 끝으로 튀면 어디 갔는지 찾아야 한다.
     */
    const auto = parentId === null ? false : isAutoLayout(model, parentId);
    if (auto) {
      /**
       * **물려온 `position` 을 지운다.** 복제는 `def` 를 그대로 복사하므로 원본이 free 부모에서
       * 좌표를 갖고 있었으면 그것이 사본에 따라온다 — auto 부모에서는 무시되는 죽은 필드(W303)다.
       * 이 갈래가 좌표를 *더하지* 않는 것만으로는 부족하다는 것을 테스트가 잡았다(`user` 를
       * `svcs` 로 복제하면 `position: [40, 470]` 이 남았다).
       *
       * `size` 는 지우지 않는다 — row/column 은 자식 크기를 존중한다. W303 은 좌표만 가리킨다.
       */
      delete node.position;
      // 부모가 바뀌면(드래그 복제) 원본의 형제 순서가 의미 없으므로 끝에 붙인다.
      const same = parentId === src.parentId;
      const idx = same ? src.orderIndex + 1 : undefined;
      ops.push(idx === undefined ? { op: "node.add", parentId, node } : { op: "node.add", parentId, node, index: idx });
    } else {
      const base = at ?? offsetOf(scene, id);
      const position = base === null ? undefined : toRelativeIn(parentId, base);
      ops.push({ op: "node.add", parentId, node: position === undefined ? node : { ...node, position } });
    }
    ids.push(node.id);
  }
  return { ops, ids, skippedEdges, level };
}

/** 원본 rect + 오프셋(절대). 씬에 없으면 `null` — 좌표 없이 만들고 ELK 에 맡긴다. */
function offsetOf(scene: Scene | null, id: NodeId): Vec2 | null {
  const r = scene?.nodes.find((n) => n.id === id)?.rect;
  return r === undefined ? null : { x: r.x + DUPLICATE_OFFSET, y: r.y + DUPLICATE_OFFSET };
}

function isAutoLayout(model: ResolvedModel, parentId: NodeId): boolean {
  const mode = model.nodes.get(parentId)?.def.layout?.mode;
  return mode === "row" || mode === "column" || mode === "grid";
}

/** 사후 배너 문구. 아무 일도 없었으면 `null`. */
export function describeDuplicate(plan: DuplicatePlan): string | null {
  if (plan.ids.length === 0) {
    return plan.skippedEdges > 0 ? "Edges cannot be duplicated; select a node" : null;
  }
  const head = plan.ids.length === 1 ? `Duplicated: ${plan.ids[0]}` : `Duplicated ${plural(plan.ids.length, "node")}`;
  return plan.skippedEdges > 0 ? `${head} (skipped ${plural(plan.skippedEdges, "edge")})` : head;
}
