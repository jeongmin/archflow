/**
 * **아웃라인 트리 모델** — 03-ux §1.3 탭B 의 순수 계산. 행 목록 · 드롭 해석 · 엣지 목록.
 *
 * 트리 DnD 는 캔버스 DnD 와 **기하를 공유하지 않는다**. `insertionIndex.ts` 의 export 는 전부
 * `Rect`/`point` 를 계약에 들고 있어(중점 비교·행 밴드 복원·삽입선 선분) 여기서 쓸 수 있는 것이 없다.
 * 대신 트리에는 그 문제가 아예 없다 — **행 순서가 곧 문서 순서**라 인덱스를 세면 끝이다. 공유하는
 * 것은 순수 모델 판정 둘(`subtreeOf` 사이클 차단 · `declaresChildren` 드롭 수용 여부)뿐이고,
 * 그 둘을 위해 `insertionIndex.ts` 의 private 함수를 export 로 풀었다.
 *
 * **트리 접기는 트리만의 것이다**(§5.2: *"아웃라인 트리의 접기와는 독립"*). 캔버스 collapse
 * (`sessionCollapsed`)와 섞으면 트리를 접었을 뿐인데 다이어그램이 접힌다. 그래서 확장 상태는
 * 이 모듈의 입력(`expanded`)이고 스토어에 들어가지 않는다.
 */
import type { NodeId, ResolvedEdge, ResolvedModel, Scene } from "@archflow/core";
import { declaresChildren, subtreeOf } from "./insertionIndex.js";

/** 화면에 그려질 행 하나. `depth` 는 들여쓰기용, 나머지는 행 UI 가 그대로 쓴다. */
export interface OutlineRow {
  id: NodeId;
  depth: number;
  label: string;
  /** 문서가 컨테이너로 **선언**했는가 — 접기 삼각형과 drop-into 수용 여부를 함께 정한다. */
  container: boolean;
  childCount: number;
  /** 트리에서 펼쳐져 있는가. `container === false` 면 의미 없다. */
  expanded: boolean;
  /** 해석된 아이콘 키(`SceneNode.icon`). 없으면 `undefined`. */
  icon?: string;
  /**
   * 씬에서 안 보이는가 — 수동 숨김·뷰 hide·접힌 조상, **그리고 씬에 아예 없는 경우**. 행을 흐리게
   * 그린다(§5.6).
   *
   * 마지막 경우를 놓쳤었다: 문서 `collapsed: true` 컨테이너의 자손은 layout 이 rect 을 만들지 않아
   * `compileNodes` 가 `SceneNode` 자체를 생략한다. `sn?.hidden ?? false` 로 물으면 "보임" 이라고
   * 답해서, **캔버스에 없는 노드가 있는 노드와 똑같이** 그려졌다. 씬에 없다 = 그려지지 않는다.
   */
  hidden: boolean;
  /** 사용자가 **직접** 숨긴 것인가 — 눈 아이콘의 on/off 는 이것이지 `hidden` 이 아니다. */
  manuallyHidden: boolean;
}

/**
 * 문서 계층을 화면 순서(DFS 부모 선행)로 평탄화한다. 접힌 노드의 자손은 빠진다.
 *
 * `model.nodes` 의 삽입 순서가 이미 문서 DFS 지만 그것을 쓰지 않고 `rootIds` → `childIds` 를 직접
 * 내려간다 — 접힌 서브트리를 **건너뛰어야** 하고, 그 판단은 부모에서만 할 수 있다.
 */
export function outlineRows(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  /** 트리에서 펼쳐진 노드들. 컨테이너가 여기 없으면 자손을 그리지 않는다. */
  expanded: ReadonlySet<NodeId>;
  /** 수동 숨김 집합(`viewState.hidden`). */
  manualHidden?: ReadonlySet<NodeId>;
}): OutlineRow[] {
  const { model, scene, expanded, manualHidden } = args;
  if (model === null) return [];
  // 씬은 배열이라 id 조회가 선형이다 — 행마다 `.find()` 하면 행수×노드수가 된다.
  const sceneById = new Map(scene?.nodes.map((n) => [n.id, n]) ?? []);
  const out: OutlineRow[] = [];

  const walk = (ids: readonly NodeId[], depth: number): void => {
    for (const id of ids) {
      const rn = model.nodes.get(id);
      if (rn === undefined) continue;
      const container = declaresChildren(model, id);
      const isExpanded = expanded.has(id);
      const sn = sceneById.get(id);
      const row: OutlineRow = {
        id,
        depth,
        label: rn.def.label ?? id,
        container,
        childCount: rn.childIds.length,
        expanded: isExpanded,
        // 씬에 없으면(rect 미생성 = 문서 접힘 서브트리) **없는 것**이다 — 기본값을 "보임" 으로 두면 안 된다.
        hidden: sn === undefined || sn.hidden,
        manuallyHidden: manualHidden?.has(id) === true,
      };
      // 아이콘은 씬이 해석한 것을 쓴다 — 결정 규칙(node.icon → variant → autoById)이 core 에 있고
      // 여기서 다시 계산하면 두 벌이 된다.
      if (sn?.icon !== undefined && sn.icon !== "") row.icon = sn.icon;
      out.push(row);
      if (container && isExpanded) walk(rn.childIds, depth + 1);
    }
  };
  walk(model.rootIds, 0);
  return out;
}

/** 행 위 어디에 놓였는가 — 상단/하단 띠는 형제로 끼우고 가운데는 그 안으로 넣는다. */
export type DropZone = "before" | "into" | "after";

/**
 * 행 높이 대비 포인터 위치(0~1) → 구간.
 *
 * - 컨테이너가 아니면 "안" 이 없으므로 가운데도 위/아래 절반으로 접힌다.
 * - **펼쳐진 컨테이너의 아래 띠는 `into` 로 흡수한다**(`suppressAfter`). 그 틈은 화면에서 *첫 자식
 *   앞*으로 읽히는데 `after` 로 커밋하면 *컨테이너 다음 형제*가 되어 예고와 결과가 갈린다. 같은
 *   결과가 필요하면 다음 형제의 `before` 를 쓰면 되므로 능력은 잃지 않는다.
 */
export function zoneAt(ratio: number, opts: { canAcceptInto: boolean; suppressAfter: boolean }): DropZone {
  if (!opts.canAcceptInto) return ratio < 0.5 ? "before" : "after";
  if (ratio < 0.25) return "before";
  if (ratio > 0.75) return opts.suppressAfter ? "into" : "after";
  return "into";
}

export interface DropTarget {
  parentId: NodeId | null;
  /** 제거 후 기준 삽입 위치 — `planReparent` 에 그대로 실을 수 있다. */
  index: number;
}

/**
 * 행 + 구간 → 실제 부모와 삽입 위치.
 *
 * **인덱스는 끌고 있는 노드를 형제에서 빼고 센다** — `node.move` 의 index 가 제거 후 리스트 기준이라
 * 그래야 같은 부모 안에서 아래로 옮길 때 한 칸 앞에 꽂히지 않는다(`insertionAt` 의 `exclude` 와 같은
 * 이유이고, 거기서 배운 것이다).
 *
 * `null` = 놓을 수 없다(사이클, 또는 대상 행이 모델에 없다).
 *
 * > 펼쳐진 컨테이너의 `after` 는 호출자가 만들지 말 것 — 그 틈은 **첫 자식 앞**으로 읽히는데 커밋은
 * > "컨테이너 다음 형제" 라서 예고와 결과가 갈린다. `zoneAt` 위에서 UI 가 그 구간을 `into` 로 흡수한다
 * > (`suppressAfter`). 같은 결과가 필요하면 다음 형제의 `before` 를 쓰면 된다 — 능력 손실이 없다.
 */
export function resolveDrop(args: {
  model: ResolvedModel | null;
  /** 끌고 있는 노드. */
  dragId: NodeId;
  /** 놓이는 대상 행의 노드. `null` = 트리 아래 빈 영역(최상위 끝). */
  rowId: NodeId | null;
  zone: DropZone;
}): DropTarget | null {
  const { model, dragId, rowId, zone } = args;
  if (model === null) return null;
  const forbidden = subtreeOf(model, dragId);

  // 트리 아래 빈 영역 = 최상위 끝. 최상위는 자기 서브트리일 수 없으므로 사이클 검사가 없다.
  if (rowId === null) {
    return { parentId: null, index: model.rootIds.filter((c) => c !== dragId).length };
  }
  const row = model.nodes.get(rowId);
  if (row === undefined) return null;

  if (zone === "into") {
    // 자기 자신·자손 안으로는 못 들어간다. `subtreeOf` 가 뿌리를 포함하므로 한 번에 걸린다.
    if (forbidden.has(rowId)) return null;
    const siblings = row.childIds.filter((c) => c !== dragId);
    return { parentId: rowId, index: siblings.length };
  }

  // before/after — 대상 행의 **형제**가 된다. 대상이 자기 자손이어도 부모가 자손 밖이면 합법이지만,
  // 부모가 자기 서브트리 안이면 사이클이다.
  const parentId = row.parentId;
  if (parentId !== null && forbidden.has(parentId)) return null;
  const siblings = (parentId === null ? model.rootIds : (model.nodes.get(parentId)?.childIds ?? [])).filter(
    (c) => c !== dragId,
  );
  const at = siblings.indexOf(rowId);
  // 대상이 곧 끌고 있는 노드다(자기 행의 위/아래 띠) — 아무것도 바뀌지 않는 제스처다. 끝에 붙이는
  // 것으로 해석하면 **의도하지 않은 순서 변경**이 되므로 놓을 수 없다고 답한다.
  if (at < 0) return null;
  return { parentId, index: zone === "before" ? at : at + 1 };
}

/** 엣지 목록 행 — §1.3 "평면 리스트: `from → to · kind`". */
export interface EdgeRow {
  /** 문서 엣지의 id(파생 포함). React key 와 선택 요청에 쓴다. */
  id: string;
  from: NodeId;
  to: NodeId;
  kind: string;
  label?: string;
  color: string;
  /**
   * 이 엣지가 씬에 **자기 자신으로** 살아 있는가. 거짓이면 병합·승격·숨김으로 대표가 다르거나
   * 아예 없다 — 행을 흐리게 그리고 선택은 `visibleTarget` 이 좁힌 대리자로 보낸다.
   */
  visible: boolean;
}

/**
 * 문서의 **모든** 엣지를 행으로. `model.edges` 를 쓴다 — 씬으로 만들면 병합(같은 from/to/kind 는
 * 하나로 합쳐진다)·접힘 승격·뷰 hide 로 **문서에 있는 엣지가 목록에서 사라진다**.
 *
 * 대신 선택은 씬 id 공간으로 좁혀야 한다(`visibleTarget`) — 좁히지 않으면 상태바만 "선 1개 선택" 이고
 * 인스펙터는 백지, 캔버스에 선택 링도 없는 유령 선택이 된다. 그래서 `visible` 을 함께 준다.
 */
export function edgeRows(model: ResolvedModel | null, scene: Scene | null): EdgeRow[] {
  if (model === null) return [];
  const live = new Set(scene?.edges.filter((e) => !e.hidden).map((e) => e.id) ?? []);
  return model.edges.map((e: ResolvedEdge) => {
    const row: EdgeRow = {
      id: e.id,
      from: e.from,
      to: e.to,
      kind: e.kind,
      color: e.style.color,
      visible: live.has(e.id),
    };
    if (e.label !== undefined) row.label = e.label;
    return row;
  });
}

/**
 * 선택된 노드가 보이도록 조상을 전부 펼친 집합. 캔버스에서 선택이 들어왔을 때 그 행이 아예 없으면
 * 하이라이트할 대상도, 스크롤할 대상도 없다.
 */
export function withAncestorsExpanded(
  model: ResolvedModel | null,
  expanded: ReadonlySet<NodeId>,
  nodeId: NodeId,
): ReadonlySet<NodeId> {
  if (model === null) return expanded;
  const missing: NodeId[] = [];
  for (let p = model.nodes.get(nodeId)?.parentId ?? null; p !== null; p = model.nodes.get(p)?.parentId ?? null) {
    if (!expanded.has(p)) missing.push(p);
  }
  if (missing.length === 0) return expanded; // 참조를 유지한다 — 불필요한 리렌더를 만들지 않는다
  const next = new Set(expanded);
  for (const id of missing) next.add(id);
  return next;
}

/** 컨테이너를 전부 펼친 초기 상태 — 트리는 탐색 수단이라 접힌 채 시작하면 쓸모가 없다. */
export function allContainers(model: ResolvedModel | null): ReadonlySet<NodeId> {
  const out = new Set<NodeId>();
  if (model === null) return out;
  for (const rn of model.nodes.values()) {
    if (declaresChildren(model, rn.id)) out.add(rn.id);
  }
  return out;
}
