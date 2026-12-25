/**
 * free ↔ row/column/grid 변환 플래너 — 03-ux §4.3 (백로그 #63).
 *
 * `alignment.ts`·`grouping.ts`·`deletion.ts` 와 같은 층·같은 반환 형태다. 좌표 변환은 그 선례대로
 * **주입받는다**(`toRelativeIn`·`contentOffsetOf`) — #35 계약의 소유자는 스토어다.
 *
 * ## 이 항목은 "새 기능" 이 아니라 **반쪽 구현을 고치는 일**이었다
 *
 * 백로그는 진입점을 *"툴바 드롭다운"* 하나로 적었지만, 인스펙터의 `레이아웃` mode 세그먼트가
 * **이미 mode 를 쓰고 있었다**(`NodeLayoutSection.pickMode`). 그런데 그것이 §4.3 의 규칙 넷 중
 * **셋을 빠뜨린 채** 문서를 고쳤다 — 실측으로 확인한 두 결함:
 *
 * | 방향 | 오늘(수정 전) 동작 | 실측 |
 * |---|---|---|
 * | free→row | `layout` 만 쓰고 자식 `position` 을 **안 지운다** | `app-server→row` 에서 `nginx` 의 죽은 좌표가 남아 **W303**(`nodes/2/children/0/children/0/position`) |
 * | row→free | `layout` 을 지우기만 한다 | `svcs→free` 에서 **`wiki`·`chat` 가 이동**((408,1198)→(48,1302), (588,1198)→(228,1302)) — §4.3 이 요구하는 *"현재 렌더된 좌표를 free 좌표로 동결"* 이 안 된다 |
 *
 * 그리고 §4.3 의 **순서·간격 규칙**(row = 현재 x 오름차순, gap = 현재 평균 간격)은 아예 없었다.
 * 그래서 이 파일이 정책을 소유하고 두 진입점(툴바·인스펙터)이 그것을 공유한다 — `planReparent` 가
 * 캔버스 드래그와 아웃라인 DnD 를 함께 먹이는 선례와 같다.
 *
 * ## §4.3 의 "gap = 현재 **평균** 간격" 을 글자대로 쓰면 자식이 겹친다
 *
 * 픽스처의 변환 대상 전부에서 주축 **평균** 간격이 음수다. 이유는 규칙의 전제다 — *"x 오름차순"* 은
 * **한 줄로 늘어선 배치**에서만 인접쌍이 실제 이웃이고, 2차원(ELK 격자) 배치에서는 서로 다른 행의
 * 노드가 인접쌍이 되어 간격이 `-폭` 이 된다(`cloud` 의 인접 간격은 `[-764, 20, 20]`).
 * 그리고 음수 gap 은 `validate` 가 **진단 0건으로 통과시킨다** — 조용히 겹치는 그림이 된다.
 *
 * 그래서 **양수만 모아 median** 을 쓴다(`medianGap`). 조사 실측: row 형태 그룹에서 median 80 은
 * 원본과의 오차합 480, 평균 46 은 548, 엔진 기본값 24 는 1088 — **median 이 기본값의 2.3배 정확**하다.
 * 양수 표본이 없으면 필드를 **생략**해 기본값 24 에 맡긴다(`options.ts`: `p?.gap ?? d.gap ?? 24`).
 * 그 덕에 이미 한 줄인 배치는 자기 간격을 그대로 물려받아 **역변환→재변환 왕복에서 간격이 보존된다**.
 *
 * ## cols 는 행 클러스터링을 쓰되 **1차원 배치에서는 √N**
 *
 * §4.3 은 *"현재 열 감지(±32px 클러스터링) 또는 √N 올림"* 으로 둘을 "또는" 으로만 적었다. 언제
 * 어느 쪽인지가 실제 설계다:
 *
 * | 배치 | 감지값 | 쓰는 값 | 왜 |
 * |---|---|---|---|
 * | 2차원(3+3+2) | 최대 행 폭 3 | **3**(cluster) | 원래 그림을 재현한다 |
 * | 2차원 부분 행(4+1) | 최대 행 폭 4 | **4**(cluster) | `ceil(5/2)=3` 은 재현하지 못한다 |
 * | 한 줄(N개) | cols = N | **√N**(sqrt) | cols=N 이면 row 와 똑같이 그려져 **격자가 무동작**이 된다 |
 * | 한 열(N개) | cols = 1 | **√N**(sqrt) | cols=1 도 같은 이유로 무동작이다 |
 *
 * 마지막 둘이 이 함수의 요점이다 — 이 리포는 "눌리는데 아무 일도 안 일어나는 버튼" 을 반복해서
 * 막아 왔다. `NodeLayoutSection` 의 `defaultCols`(√N)는 자식 좌표를 안 보는 자리라 그대로 둔다.
 *
 * ## 순서는 사전식이 아니라 **줄 클러스터 + 줄 안 정렬**이다
 *
 * `(y, x)` 사전식으로 구현하면 시각적으로 같은 행인데 y 가 몇 px 다른 두 노드의 x 순서가 뒤집힌다
 * (조사 실측: `db(y=118)` 이 `worker(y=132)` 앞에 오는데 `worker.x < db.x` 였다). 주축을 ±32px 로
 * 묶어 줄을 만들고 그 줄 안에서 부축으로 정렬한다 — grid 열 감지와 **같은 클러스터**를 쓴다.
 *
 * 그리고 순서는 좌표가 아니라 **`children` 배열**이 정한다(관리 배치는 배열 순서가 곧 화면 순서다).
 * 그래서 `node.move` 를 함께 내야 한다 — §4.3 의 규칙 문장에는 그 op 이 적혀 있지 않다(실측:
 * `node.set layout` 만 보내면 `cloud` 가 `rds` 를 두 번째가 아니라 세 번째에 놓았다).
 *
 * ## grid 는 `cols` 를 **반드시** 쓴다
 *
 * 엔진은 없어도 √N 으로 그리지만(`layout.ts:159`) **스키마가 required 다** — 실측: `{mode: grid}` 만
 * 쓰면 `E101 nodes/2/layout/cols` + `E104 nodes/2/layout` 로 다음 로드에서 scene 이 죽는다.
 *
 * ## bake 는 한다 — 다만 #58 과 이유가 다르다
 *
 * 정렬(#58)은 free 컨테이너에 **새 좌표를 써서** ELK 입력 그래프를 바꾸므로 bake 가 필수였다.
 * 변환은 대상 컨테이너 자신의 좌표를 건드리지 않아서 실측상 **위치 이탈이 0**이다
 * (`app-server→row`: 선택 밖 위치 Δ(0,0) · 유일한 변화는 `cloud` 의 **크기** 368×-104 = auto 크기의
 * 정상 전파이고 bake 를 넣어도 **똑같다**). 그래도 넣는 이유: 조상 크기 변화가 그 레벨 ELK 입력을
 * 바꿔 형제를 재배치하는 현상이 이 리포에 **실측으로 기록돼 있다**(`alignment.ts` 머리 표 —
 * 자식 높이 400→1200 에서 조부모 형제가 (0,104)→(360,0)). 픽스처가 그 조건을 통과시키지 않을 뿐이다.
 * bake 는 무손실·멱등이므로(같은 표) 보증을 사는 값이 싸다. `bakedCount` 를 배너가 알린다.
 */
import { plural } from "@archflow/core";
import type { DocPatchOp, LayoutDef, LayoutMode, NodeDef, NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { bakeRectOf, bakeTargets } from "./bake.js";
import { inDocOrder, planGroup, type GroupRefusal } from "./grouping.js";
import { mergeInto } from "./inspectorEdits.js";
import { isAutoParent } from "./reparent.js";
import { nodeIdsOf, type SelectionTarget } from "../selectionVisibility.js";

/** 변환 목표. `free` 는 역변환(§4.3 *"현재 렌더된 좌표를 free 좌표로 동결"*). */
export type LayoutTarget = LayoutMode;

export type LayoutModeRefusalReason =
  | "nomodel"
  | "notcontainer"
  | "few"
  | "nochildren"
  | "collapsed"
  | "hidden"
  | "same"
  | "group";

export interface LayoutModeRefusal {
  ok: false;
  reason: LayoutModeRefusalReason;
  /** 사용자에게 그대로 보여 줄 문장(툴팁·배너 공용). */
  message: string;
}

export interface LayoutModePlan {
  ok: true;
  /** **한 배열** — bake·그룹 생성·mode·좌표가 undo 1엔트리로 묶여야 한다(R35). */
  ops: DocPatchOp[];
  /** 변환된 컨테이너 id. 다중선택 경로면 **새로 만든** 그룹의 id 다. */
  containerId: NodeId;
  target: LayoutTarget;
  /** 이 변환이 컨테이너를 새로 만들었는가(다중선택 경로). UI 가 선택을 옮길지 판단한다. */
  created: boolean;
  /** 재배열되는 자식 수. */
  childCount: number;
  /** 죽은 좌표로 남을 뻔해 지운 자식 `position` 수(§4.3 *"일괄 삭제"*). */
  clearedPositions: number;
  /** 동결한 자식 좌표 수(역변환에서만 > 0). */
  frozenPositions: number;
  /** 정렬(#58)과 같은 이유로 굳혀진 조상 체인 좌표 수. */
  bakedCount: number;
  /** 실제로 쓴 `gap`. `null` = 측정값이 음수·0 이라 엔진 기본값(24)에 맡겼다. */
  gap: number | null;
  /** grid 에서 쓴 열 수와 그 근거. */
  cols: { value: number; from: "cluster" | "sqrt" } | null;
}

const refuse = (reason: LayoutModeRefusalReason, message: string): LayoutModeRefusal => ({ ok: false, reason, message });

const MODE_LABEL: Record<LayoutMode, string> = { free: "free", row: "row", column: "column", grid: "grid" };

const rectOf = (scene: Scene | null, id: NodeId): Rect | undefined =>
  scene?.nodes.find((n) => n.id === id && !n.hidden)?.rect;

/** 이 노드가 지금 화면에서 접혀 있는가 — 접히면 자식 rect 가 씬에 없어 순서·간격을 못 읽는다. */
const isCollapsed = (scene: Scene | null, id: NodeId): boolean =>
  scene?.nodes.find((n) => n.id === id)?.collapsed === true;

/** 문서에 적힌 실효 mode. `layout` 부재와 `mode: free` 는 엔진에서 **완전히 같다**(`layout.ts:269`). */
export const modeOf = (def: NodeDef | undefined): LayoutMode => def?.layout?.mode ?? "free";

/**
 * 변환할 수 있는가 — **툴바·인스펙터 버튼의 활성 판정이 그대로 이 함수다**.
 *
 * 두 경로를 한 함수가 판정한다(§4.3:570):
 * - 노드 **한 개**(컨테이너) 선택 → 그 컨테이너의 mode 만 전환
 * - **두 개 이상** 선택 → `planGroup` 으로 묶고 그 그룹에 mode 적용
 */
export function layoutModeScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  target: LayoutTarget;
}): { ok: true; kind: "convert"; containerId: NodeId } | { ok: true; kind: "group" } | LayoutModeRefusal {
  const { model, scene, targets, target } = args;
  if (model === null) return refuse("nomodel", "No document yet");

  const ids = nodeIdsOf(targets);
  if (ids.length === 0) return refuse("few", "Select one container, or two or more items");

  // ── 다중선택 → 묶어서 변환. 가드는 `groupScope` 가 전부 갖고 있다(#59 의 다섯 가드).
  if (ids.length > 1) {
    if (target === "free") {
      // 새로 만든 그룹은 이미 free 다 — 묶기를 원하면 `Mod+G` 가 그 일을 한다.
      return refuse("group", "To put several items in a free layout, use Group (Mod+G)");
    }
    return { ok: true, kind: "group" };
  }

  // ── 단일 선택 → 그 노드가 컨테이너여야 한다.
  const containerId = ids[0]!;
  const node = model.nodes.get(containerId);
  if (node === undefined) return refuse("nomodel", `No such node: ${containerId}`);
  if (!node.isContainer || node.childIds.length === 0) {
    // 리프에 `layout` 을 쓰면 W304(효과 없음)다 — 실측으로 뜬다(`validate.ts:217`).
    return refuse("nochildren", "Only a container with children can change its layout");
  }
  const current = modeOf(node.def);
  if (current === target) {
    // **팬텀 히스토리 금지.** 같은 값을 다시 고르면 op 이 나가지 않아야 한다 — 이 세션에
    // `fromSide: auto` 에서 정확히 그 결함이 있었다(dirty + undo 엔트리 1건 + redo 스택 소실).
    return refuse("same", `The layout is already ${MODE_LABEL[target]}`);
  }
  // 접힌 컨테이너는 자식 rect 가 씬에 없어(§5.2 프리셋 카드) 순서·간격·동결 좌표를 읽을 수 없다.
  // 정렬이 같은 이유로 거부한다(`alignment.ts` `USES_EXTENT`).
  if (isCollapsed(scene, containerId)) {
    return refuse("collapsed", "A collapsed container cannot change its layout; expand it and try again");
  }
  // 접힘과 **별개 사유**다: `H` 로 개별 숨긴 자식(§5.6)이나 뷰 투영에서 빠진 자식이 있으면 그
  // 좌표를 읽을 수 없다. 해결 방법이 달라서(펼치기 vs 숨김 해제) 사유를 나눈다 — 같은 reason 을
  // 쓰면 두 가드가 서로를 가려 mutant 스윕이 앞의 가드 제거를 검출하지 못한다(실측 m10).
  if (node.childIds.some((id) => rectOf(scene, id) === undefined)) {
    return refuse("hidden", "The layout cannot be changed because the children are not on screen; unhide them first");
  }
  return { ok: true, kind: "convert", containerId };
}

/** 시각적으로 "같은 줄" 로 볼 허용 오차. §4.3 이 grid 열 감지에 쓰라고 적은 값을 순서에도 쓴다. */
const CLUSTER_TOLERANCE = 32;

/**
 * 주축 값이 ±32px 안이면 한 묶음으로 — 정렬된 값 사슬을 끊어 묶는다.
 *
 * **연쇄 허용이 아니라 이웃 비교다**: `[0, 30, 60]` 은 0-30 도 30-60 도 32 이내라 한 묶음이 된다.
 * 그것이 의도다 — 사람 눈에도 이어진 한 줄로 보이고, 여기서 원하는 것은 "행 감지" 이지 클러스터
 * 지름 보장이 아니다.
 */
function clusterBy(ids: readonly NodeId[], value: (id: NodeId) => number): NodeId[][] {
  const sorted = [...ids].sort((a, b) => value(a) - value(b));
  const out: NodeId[][] = [];
  for (const id of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && Math.abs(value(id) - value(last[last.length - 1]!)) <= CLUSTER_TOLERANCE) last.push(id);
    else out.push([id]);
  }
  return out;
}

/**
 * §4.3 의 자식 **순서** — row 는 x, column·grid 는 y 를 주 기준으로 오름차순.
 *
 * **엄격한 사전식 정렬은 틀린다.** 규칙을 `(y, x)` 사전식으로 구현하면 시각적으로 같은 행인데 y 가
 * 몇 px 다른 두 노드의 x 순서가 뒤집힌다(조사 실측: `db(y=118)` 이 `worker(y=132)` 앞에 오는데
 * `worker.x < db.x` 였다 — 읽는 순서와 반대다). 그래서 **주축을 ±32px 로 묶어 줄을 만들고 그 줄
 * 안에서 부축으로 정렬**한다. 이것이 §4.3 의 *"y→x 순"* 이 뜻한 읽기 순서이고, grid 열 감지가
 * 쓰는 것과 **같은 클러스터**라 둘이 어긋나지 않는다.
 */
function orderChildren(ids: readonly NodeId[], rects: Map<NodeId, Rect>, target: LayoutTarget): NodeId[] {
  const main = (id: NodeId): number => (target === "row" ? rects.get(id)!.x : rects.get(id)!.y);
  const cross = (id: NodeId): number => (target === "row" ? rects.get(id)!.y : rects.get(id)!.x);
  return clusterBy(ids, main).flatMap((line) => [...line].sort((a, b) => cross(a) - cross(b)));
}

/**
 * 주축 인접 간격 — **양수만 모아 median**. `null` = 쓸 만한 표본이 없다(엔진 기본값 24 에 맡긴다).
 *
 * 평균이 아니라 median 인 이유는 실측이다. 2차원 배치에서는 인접쌍 일부가 서로 다른 줄에 걸쳐
 * `-폭` 이 되어 평균을 끌어내린다 — 조사 실측: row 형태 그룹에서 median 80 은 원본과의 오차합
 * 480, 평균 46 은 548, 엔진 기본값 24 는 1088 이었다(**median 이 기본값의 2.3배 정확**).
 * 음수를 그대로 쓰면 자식이 겹치는데 `validate` 는 진단 0건으로 통과시킨다 — 그래서 걸러 낸다.
 */
function medianGap(ordered: readonly NodeId[], rects: Map<NodeId, Rect>, horiz: boolean): number | null {
  const gaps: number[] = [];
  for (let i = 1; i < ordered.length; i++) {
    const prev = rects.get(ordered[i - 1]!)!;
    const cur = rects.get(ordered[i]!)!;
    const g = horiz ? cur.x - (prev.x + prev.w) : cur.y - (prev.y + prev.h);
    if (g > 0) gaps.push(g);
  }
  if (gaps.length === 0) return null;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  return Math.round(gaps.length % 2 === 1 ? gaps[mid]! : (gaps[mid - 1]! + gaps[mid]!) / 2);
}

/**
 * grid 의 열 수 — §4.3 *"현재 열 감지(±32px 클러스터링) 또는 √N 올림"*.
 *
 * **행을 세어 열을 되돌린다**: y 를 ±32px 로 묶어 행 수를 얻고 `cols = 가장 넓은 행의 원소 수`.
 * `ceil(N / rows)` 가 아니라 **최대 행 폭**인 이유는 마지막 행이 부분 행일 때 둘이 갈리기 때문이다
 * (8개가 3+3+2 면 최대 폭 3 이 옳고 `ceil(8/3)=3` 도 같지만, 5개가 4+1 이면 최대 폭 4 · `ceil(5/2)=3`
 * 으로 후자는 원래 그림을 재현하지 못한다).
 *
 * **1차원 배치는 감지 실패로 본다** — 한 줄(행 1개)이나 한 열(가장 넓은 행이 1개)이면 감지값이
 * 지금 그림을 그대로 재현해서 `격자` 를 골라도 **화면이 안 바뀐다**. 이 리포는 "눌리는데 아무 일도
 * 안 일어나는 버튼" 을 반복해서 막아 왔다(`alignScope` 의 managed 가드 · §8.1 리사이즈 핸들).
 * 사용자가 일부러 격자를 골랐으므로 그때는 √N 으로 실제 격자를 만든다.
 */
export function detectCols(ids: readonly NodeId[], rects: Map<NodeId, Rect>): { value: number; from: "cluster" | "sqrt" } {
  const sqrt = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, ids.length))));
  const rows = clusterBy(ids, (id) => rects.get(id)!.y);
  const widest = Math.max(...rows.map((r) => r.length));
  if (ids.length > 1 && (rows.length === 1 || widest === 1)) return { value: sqrt, from: "sqrt" };
  return { value: Math.max(1, widest), from: "cluster" };
}

/**
 * 변환 계획.
 *
 * `targets` 가 두 개 이상이면 **먼저 묶는다**(§4.3:570) — `planGroup` 의 op 열을 그대로 앞에 싣고
 * 그 뒤에 mode 를 붙인다.
 *
 * 그 경로에서는 `planGroup` 이 멤버마다 `position` 을 쓴다(자식 절대좌표 유지가 그룹의 불변식이다).
 * 관리 배치에서는 그것이 죽은 필드이므로 **같은 배치에서 곧바로 지운다** — 안 지우면 W303 이
 * 멤버 수만큼 뜬다(조사 실측: 8자식에 8건). `planGroup` 에 "좌표 쓰지 말라" 플래그를 넣지 않은 것은
 * 의도다 — 그쪽의 계약(*자식 절대좌표 유지*)을 흐리지 않으려는 것이고, op 두 배는 undo 1엔트리
 * 안에서 서로 상쇄되어 문서에 흔적을 남기지 않는다.
 */
export function planLayoutMode(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  target: LayoutTarget;
  /** 소스가 고칠 수 있는 노드 id(스토어 `writableNodes`) — bake 가 별칭 항목을 건드려 배치 전체가
   * 취소되는 것을 막는다(#57). `bakeTargets` 주석 참조. */
  writable: ReadonlySet<NodeId>;
  /** 새 그룹의 라벨(다중선택 경로에서 `planGroup` 에 넘긴다). */
  label?: string;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
  contentOffsetOf(def: Readonly<NodeDef>): Vec2;
}): LayoutModePlan | LayoutModeRefusal | GroupRefusal {
  const { model, scene, targets, target, label, toRelativeIn, contentOffsetOf, writable } = args;
  const scope = layoutModeScope({ model, scene, targets, target });
  if (!scope.ok) return scope;
  const m = model!;

  // ── 경로 2: 다중선택 → 묶고 그 그룹에 mode 를 준다.
  if (scope.kind === "group") {
    const group = planGroup({ model, scene, targets, writable, ...(label === undefined ? {} : { label }), toRelativeIn, contentOffsetOf });
    if (!group.ok) return group;
    const ids = nodeIdsOf(targets).filter((id) => rectOf(scene, id) !== undefined);
    const rects = new Map<NodeId, Rect>(ids.map((id) => [id, rectOf(scene, id)!]));
    const ordered = orderChildren(ids, rects, target);
    const shape = layoutFor(target, ordered, rects);
    return {
      ok: true,
      containerId: group.containerId,
      target,
      created: true,
      childCount: ordered.length,
      // `planGroup` 이 자식마다 `position` 을 쓴다 — 관리 배치에서는 죽은 필드이므로 되지운다.
      clearedPositions: ordered.length,
      frozenPositions: 0,
      bakedCount: group.bakedCount,
      gap: shape.gap,
      cols: shape.cols,
      ops: [
        ...group.ops,
        { op: "node.set", id: group.containerId, field: "layout", value: shape.layout },
        // **순서가 중요하다** — 좌표 삭제는 `layout` 을 쓴 **뒤**에 온다. 반대로 두면 중간 상태가
        // "free 컨테이너에 좌표 없는 자식" 이 되어 의미 없이 ELK 를 한 번 더 타는 문서가 된다.
        ...ordered.map((id): DocPatchOp => ({ op: "node.set", id, field: "position", value: undefined })),
        /**
         * **`planGroup` 의 순서를 §4.3 의 순서로 되돌린다.** 그쪽은 왕복 바이트를 지키려고
         * `inDocOrder` 로 넣는데(그 함수의 주석), 관리 배치에서는 배열 순서가 곧 화면 순서라
         * 그대로 두면 **좌우가 뒤집힌다** — 실브라우저 실측: `rds`(x=295) + `crm-server`(x=383) 을 행으로
         * 묶으니 문서 순서(crm-server, rds) 대로 놓여 `crm-server`(x=295) · `rds`(x=399) 가 됐다.
         * 유닛 테스트는 `created`·자식 수·W303 만 봐서 통과했다.
         */
        ...reorderOps(inDocOrder(m, ids), group.containerId, ordered),
      ],
    };
  }

  // ── 경로 1: 컨테이너 하나의 mode 전환.
  const containerId = scope.containerId;
  const node = m.nodes.get(containerId)!;
  const parentId = node.parentId;
  const rects = new Map<NodeId, Rect>(node.childIds.map((id) => [id, rectOf(scene, id)!]));

  /**
   * 정렬과 같은 이유로 조상 체인을 굳힌다(머리 주석 마지막 절).
   *
   * **대상 컨테이너 자신을 빼면 안 된다.** 처음에 `planAlign` 을 그대로 베껴 "선택분 제외" 로 짰다가
   * 그림이 부서졌다(실측: `svcs→free` 에서 `svcs` 가 240px 왼쪽으로 밀리고 `cloud`·`app-server` 가
   * 240px 좁아졌다). 이유가 정렬과 반대다 — 정렬은 선택분에 **곧바로 새 좌표를 쓰므로** 제외가 맞지만,
   * 변환은 대상의 좌표를 **건드리지 않는다**. 대상이 좌표 없는 ELK 배치분이면 형제를 굳히는 순간
   * 그 입력 그래프가 달라져 **대상 자신이 이동한다**. 그래서 대상도 함께 굳힌다.
   *
   * `bakeTargets` 는 `parentId` 에서 **위로만** 훑으므로(`levelsUpFrom`) 대상의 자식은 애초에
   * 반환하지 않는다 — 아래에서 지우거나 동결할 그 좌표와 충돌할 일이 없다.
   */
  const baked = bakeTargets(m, scene, parentId, writable);
  const bakeOps: DocPatchOp[] = baked.map((id) => {
    const r = bakeRectOf(scene, id)!;
    const level = m.nodes.get(id)?.parentId ?? null;
    return { op: "node.set", id, field: "position", value: toRelativeIn(level, { x: r.x, y: r.y }) };
  });

  // ── 역변환(→ free): 현재 렌더 좌표를 **동결**한다(§4.3:571).
  if (target === "free") {
    const containerRect = rectOf(scene, containerId);
    const offset = contentOffsetOf(node.def);
    const freeze: DocPatchOp[] = node.childIds.map((id) => {
      const r = rects.get(id)!;
      // 절대 → 이 컨테이너의 content-box 상대. `toRelativeIn` 은 **모델의** 부모를 쓰므로 여기서는
      // 같은 결과지만, `contentOffsetOf` 를 직접 쓰는 편이 의도가 분명하다(헤더 44 를 하드코딩하면
      // 실측 44px 어긋난다 — #35 가 고친 그 결함).
      const base = containerRect ?? { x: 0, y: 0 };
      return {
        op: "node.set",
        id,
        field: "position",
        value: { x: Math.round(r.x - (base.x + offset.x)), y: Math.round(r.y - (base.y + offset.y)) },
      };
    });
    return {
      ok: true,
      containerId,
      target,
      created: false,
      childCount: node.childIds.length,
      clearedPositions: 0,
      frozenPositions: freeze.length,
      bakedCount: bakeOps.length,
      gap: null,
      cols: null,
      /**
       * **`mode` 키만 뺀다 — `layout` 을 통째로 지우면 안 된다.**
       *
       * `NodeLayoutSection.pickMode` 는 통째로 지웠고(그 주석은 "gap·padding 이 의미 없이 남는다"
       * 고 적었다) 그것이 틀렸다. `padding` 은 mode 와 무관하게 content-box 에 실효하고 `gap` 은
       * free 에서도 ELK 간격으로 쓰인다. 조사 실측(`layout: {mode: row, gap: 20, padding: 40}`,
       * 자식 3개):
       *
       * | 방식 | 자식 이동 | undo 바이트 |
       * |---|---|---|
       * | `layout` 통째 삭제 | 각 **Δ(-24,-24)** + 컨테이너 Δwh(-48,-48) | 불일치(`layout` 이 `tags` 뒤로) · dirty 남음 |
       * | **`mode` 만 제거** | **없음** | **동일** · dirty 없음 |
       *
       * `mergeInto` 가 남은 키가 없으면 `undefined` 를 주므로 `layout: {mode: row}` 처럼 mode 뿐인
       * 경우에는 자연히 키 전체가 사라진다 — 두 경우를 한 줄이 다 덮는다.
       */
      ops: [
        ...bakeOps,
        { op: "node.set", id: containerId, field: "layout", value: mergeInto(node.def.layout, { mode: undefined }) },
        ...freeze,
      ],
    };
  }

  // ── 정변환(→ row/column/grid).
  const ordered = orderChildren(node.childIds, rects, target);
  const shape = layoutFor(target, ordered, rects, node.def.layout);
  // 죽은 좌표만 지운다 — 없는 필드에 삭제 op 을 내면 팬텀 히스토리다.
  const clear: DocPatchOp[] = ordered
    .filter((id) => m.nodes.get(id)?.def.position != null)
    .map((id) => ({ op: "node.set", id, field: "position", value: undefined }));

  return {
    ok: true,
    containerId,
    target,
    created: false,
    childCount: ordered.length,
    clearedPositions: clear.length,
    frozenPositions: 0,
    bakedCount: bakeOps.length,
    gap: shape.gap,
    cols: shape.cols,
    ops: [
      ...bakeOps,
      { op: "node.set", id: containerId, field: "layout", value: shape.layout },
      ...clear,
      // **자식 순서를 문서에 반영한다**(§4.3:571 *"현재 x 오름차순으로 children 순서 결정"*).
      // 관리 배치는 배열 순서가 곧 화면 순서이므로, 이 op 이 없으면 변환 결과가 사용자가 보던
      // 좌우/상하 순서와 무관해진다. 이미 그 순서면 op 을 내지 않는다(아래 `reorderOps`).
      ...reorderOps(m.nodes.get(containerId)?.childIds ?? [], containerId, ordered),
    ],
  };
}

/** 목표 mode 의 `layout` 값과 그 근거값(gap·cols). 기존 `layout` 의 다른 키는 보존한다. */
function layoutFor(
  target: LayoutTarget,
  ordered: readonly NodeId[],
  rects: Map<NodeId, Rect>,
  current?: LayoutDef,
): { layout: LayoutDef; gap: number | null; cols: { value: number; from: "cluster" | "sqrt" } | null } {
  const gap = medianGap(ordered, rects, target === "row");
  const cols = target === "grid" ? detectCols(ordered, rects) : null;
  const layout = mergeInto(current, {
    mode: target,
    // gap 은 **측정값이 쓸 만할 때만** 쓴다. 문서가 이미 gap 을 적어 뒀으면 그것을 존중한다(P6).
    ...(current?.gap === undefined && gap !== null ? { gap } : null),
    // row/column 에 cols 가 남으면 죽은 필드다 — `undefined` 가 `mergeInto` 에서 키 삭제다.
    cols: cols?.value,
  })!;
  return { layout, gap: current?.gap === undefined ? gap : null, cols };
}

/**
 * `current` 배열을 `ordered` 로 맞추는 `node.move` 열 — 이미 그 순서면 빈 배열.
 *
 * `node.move` 를 **문서 순서 역방향으로** 내지 않는다. 각 op 이 그 시점의 배열에 적용되므로,
 * 목표 위치를 앞에서부터 채우면 뒤쪽 원소가 밀려도 다음 op 이 그 시점 인덱스를 다시 쓴다.
 *
 * `current` 를 **인자로 받는다** — 그룹 경로에서는 컨테이너가 아직 문서에 없어서 모델에 물을 수
 * 없고, `planGroup` 이 넣을 순서(`inDocOrder`)를 미리 알고 있어야 한다.
 */
function reorderOps(current: readonly NodeId[], containerId: NodeId, ordered: readonly NodeId[]): DocPatchOp[] {
  if (current.length === ordered.length && current.every((id, i) => id === ordered[i])) return [];
  const ops: DocPatchOp[] = [];
  const working = [...current];
  ordered.forEach((id, want) => {
    const at = working.indexOf(id);
    if (at === want || at < 0) return;
    working.splice(at, 1);
    working.splice(want, 0, id);
    ops.push({ op: "node.move", id, parentId: containerId, index: want });
  });
  return ops;
}

/** 결과 한 문장 — 배너가 쓴다(`describeAlign`·`describeGroup` 과 같은 관례). */
export function describeLayoutMode(plan: LayoutModePlan): string {
  const head = plan.created
    ? `Grouped ${plural(plan.childCount, "item")} into a ${MODE_LABEL[plan.target]} layout`
    : `Changed the layout to ${MODE_LABEL[plan.target]} (${plural(plan.childCount, "child", "children")})`;
  const parts: string[] = [];
  if (plan.gap !== null) parts.push(`gap ${plan.gap}`);
  if (plan.cols !== null) parts.push(`${plural(plan.cols.value, "column")}`);
  if (plan.frozenPositions > 0) parts.push(`froze ${plural(plan.frozenPositions, "position")}`);
  if (plan.clearedPositions > 0) parts.push(`removed ${plural(plan.clearedPositions, "unused position")}`);
  if (plan.bakedCount > 0) parts.push(`${plural(plan.bakedCount, "position")} fixed in the document`);
  const tail = parts.length > 0 ? ` · ${parts.join(" · ")}` : "";
  return `${head}${tail} · Mod+Z to undo`;
}
