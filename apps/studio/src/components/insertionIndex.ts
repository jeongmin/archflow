/**
 * **드롭 기하** — "이 드롭이 어디에 떨어지나" 의 전부. 02-boxmodel §39 · §132, 03-ux §1.3.
 *
 * 셋을 함께 소유한다: 드롭 대상 컨테이너(`containerAt`) · 삽입 인덱스(`autoInsertionIndex`) ·
 * 삽입선 기하(`dropPreviewAt` 의 `line`). 처음엔 `containerAt` 만 팔레트 모듈에 있었는데,
 * 소비자가 **언제나 셋을 함께** 필요로 한다는 것이 #37 에서 드러났다(렌더는 하이라이트 대상과
 * 선 위치를 같이 알아야 한다). 나눠 두면 소비자가 두 파일을 import 하는 반쪽 분리가 된다.
 *
 * §39 는 `auto 컨테이너로 드롭 = 위치가 아닌 삽입 인덱스로 해석` 이라고 못박고, 그 상세를
 * §6 에 위임한다. §6 은 `순서 = children[] 배열 인덱스 그 자체` 이고 판정은
 * `주축 방향 형제 중점 비교`(§132), 커밋은 `children.splice` **1 커맨드** 라고 정한다.
 *
 * 팔레트 정책(`nodeCreation.ts`)과 분리된 이유 — 미구현 소비자 넷(캔버스 드래그 reparent §36-40 ·
 * 아웃라인 행 DnD 재부모화 03-ux §1.3 탭B · 복제 `Mod+D` · 그룹으로 묶기 `Mod+G`)이 팔레트와
 * 아무 상관이 없다. 팔레트 모듈 안에 두면 그 넷이 팔레트 카탈로그를 import 그래프에 끌고 온다.
 *
 * **정의가 아니라 관측으로 계산한다.** layout 의 배치 상수(gap·padding·header)를 다시 계산하지
 * 않고 이미 배치된 형제 rect 의 중점만 본다. 그래서 `contentOffset` 미러(백로그 #35)에 의존하지
 * 않고, layout 이 배치를 바꿔도 원리적으로 따라간다(수치 골든만 갱신 대상).
 */
import type { NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { ignoresChildPosition } from "@archflow/core";

/** 비교 가능한 형제 하나 — `index` 는 부모 `childIds` 안의 문서상 위치다. */
interface Slot {
  index: number;
  rect: Rect;
}

/**
 * 비교가 일어나는 한 줄 — 주축과 그 축에서 겨룰 슬롯들.
 *
 * row/column 은 형제 전체가 한 줄이고, grid 는 **드롭 지점이 속한 행**만 한 줄이다. 인덱스 판정과
 * 삽입선 기하가 **같은 줄**을 봐야 둘이 어긋나지 않으므로, 줄을 한 번 고르고 둘 다 그것으로 계산한다.
 */
interface Lane {
  axis: "x" | "y";
  slots: readonly Slot[];
}

/**
 * 삽입선 — **선분**이다(두께 없음). 두께·색은 렌더 관심사라 여기서 정하지 않는다(#37).
 *
 * `axis: "x"` 는 주축이 x 라는 뜻이므로 화면에는 **세로 바**로 그려진다(`pos` 에 세워 `from`~`to`
 * 만큼 내려긋는다). `axis: "y"` 는 그 반대다. 좌표는 전부 flow 절대다.
 */
export interface InsertionLine {
  axis: "x" | "y";
  /** 주축 위치 — 이 선을 여기에 세운다. */
  pos: number;
  /** 교차축 범위 = 그 줄에 있는 형제들의 bbox. `align` 이 교차축을 옮겨도 선이 형제를 따라간다. */
  from: number;
  to: number;
}

/**
 * 점이 사각형 **밖**인가. 경계선은 안쪽으로 센다(`<`/`>` 이므로 변에 정확히 걸린 점은 안쪽).
 *
 * 두 곳이 같은 비교를 쓴다: `containerAt` 의 후보 필터(flow 좌표)와 Canvas 의 **dragleave 가드**
 * (화면 좌표). 후자가 필요한 이유는 `dragleave` 가 자식 요소로 들어갈 때도 발화해서, 그것을
 * 그대로 믿으면 노드 카드 위를 지날 때마다 미리보기가 깜박이기 때문이다. 좌표계는 다르지만
 * 계산은 같으므로 한 곳에 둔다.
 */
export function isOutside(rect: Rect, point: Vec2): boolean {
  return point.x < rect.x || point.x > rect.x + rect.w || point.y < rect.y || point.y > rect.y + rect.h;
}

/**
 * 드롭 지점을 담는 **가장 안쪽 컨테이너**. 없으면 `null`(최상위에 만든다).
 *
 * 겹치는 후보 중 면적이 가장 작은 것을 고른다 — 중첩 컨테이너는 자손이 항상 더 작으므로
 * 그게 "가장 안쪽" 이다.
 *
 * **`scene.isContainer` 로 판정하면 안 된다.** `resolve` 는 `children.length > 0` 일 때만 그 플래그를
 * 세우므로(실측), 팔레트로 **방금 만든 빈 컨테이너는 리프로 보인다** → 자기가 만든 컨테이너에
 * 아무것도 넣을 수 없다. 렌더가 빈 컨테이너를 카드로 그리는 것은 옳지만(자식이 없으면 감쌀 것도
 * 없다), **드롭 대상 판정은 "컨테이너를 선언했는가"** 여야 한다. 그래서 문서의 `children` 키 유무를
 * 본다 — 첫 자식이 들어가는 순간 진짜 컨테이너가 된다.
 *
 * **접힌 컨테이너는 대상에서 뺀다.** 자식이 화면에 없으므로 그 안에 만들면 방금 만든 노드가
 * 보이지 않는다 — 아무 피드백 없이 사라지는 것보다, 보이는 조상(또는 최상위)에 만드는 편이
 * 예측 가능하다. 숨은 노드(뷰 투영)도 같은 이유로 제외한다.
 */
export function containerAt(
  scene: Scene | null,
  model: ResolvedModel | null,
  point: Vec2 | null,
  /**
   * 이 노드와 **그 자손 전부**를 후보에서 뺀다 — 02-boxmodel §1 의 *"후보 탐색에서 자기 자신의
   * 서브트리는 제외(사이클 원천 차단)"*. 캔버스 reparent 가 자기 자손 안으로 드롭하는 것을 막는
   * 유일한 장치다. 팔레트 생성(새 노드)은 자손이 없으므로 넘기지 않는다.
   */
  excludeSubtree?: NodeId,
): NodeId | null {
  if (scene === null || point === null) return null;
  // NaN 방어 — 아래 경계 비교는 NaN 에서 **전부 false** 라 `continue` 하지 않고 모든 컨테이너를
  // 후보로 통과시켜 가장 작은 것을 고른다(= 아무 근거 없는 부모). 삽입 인덱스가 그 부모 위에
  // 얹히므로 여기서 끊는다.
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const excluded = excludeSubtree === undefined ? null : subtreeOf(model, excludeSubtree);
  let best: NodeId | null = null;
  let bestArea = Infinity;
  for (const n of scene.nodes) {
    if (n.collapsed || n.hidden) continue;
    if (excluded?.has(n.id) === true) continue;
    if (!declaresChildren(model, n.id)) continue;
    if (isOutside(n.rect, point)) continue;
    const area = n.rect.w * n.rect.h;
    if (area < bestArea) {
      best = n.id;
      bestArea = area;
    }
  }
  return best;
}

/**
 * 그 노드 + 자손 전부. `model.nodes` 가 부모 선행(topological) 순서라[I10] 한 번의 순회로 완성된다 —
 * `previewNodeDrag` 이 자손을 함께 옮길 때 쓰는 것과 같은 성질이다.
 *
 * **export 한 이유**: 사이클 차단이 이 함수인데, 기하를 안 쓰는 소비자(아웃라인 행 DnD)가 파일 밖에
 * 있다. 이 파일의 다른 export 는 전부 `Rect`/`point` 를 계약에 들고 있어 트리에서 쓸 수 없다 —
 * 재사용 가치가 있는 순수 로직이 private 로 갇혀 있던 것을 푼다.
 */
export function subtreeOf(model: ResolvedModel | null, root: NodeId): ReadonlySet<NodeId> {
  const out = new Set<NodeId>([root]);
  if (model === null) return out;
  for (const rn of model.nodes.values()) {
    if (rn.parentId !== null && out.has(rn.parentId)) out.add(rn.id);
  }
  return out;
}

/**
 * 문서가 이 노드를 컨테이너로 **선언**했는가(자식이 0개여도 참).
 *
 * 드롭을 받을 수 있는가의 유일한 판정이다 — `scene.isContainer` 는 자식이 있을 때만 서므로 그것으로
 * 판정하면 방금 만든 빈 컨테이너에 아무것도 넣을 수 없다(위 `containerAt` 주석). 아웃라인 행도 같은
 * 판정을 써야 캔버스와 결과가 갈리지 않아 export 한다.
 */
export function declaresChildren(model: ResolvedModel | null, id: NodeId): boolean {
  return Array.isArray(model?.nodes.get(id)?.def.children);
}

/**
 * 드롭 미리보기 한 번에 필요한 전부 — 렌더 층의 **단일 진입점**(#37).
 *
 * `parentId` 는 인셋 하이라이트 대상(03-ux §1.3 "드롭 대상 컨테이너는 파란 인셋 하이라이트"),
 * `index`/`line` 은 auto 부모일 때의 삽입 위치 예고(02-boxmodel §132)다.
 *
 * - `index === null` = 좌표 드롭(최상위·free 부모) → 선을 그리지 않는다. 하이라이트만.
 * - `line === null` = 그릴 선이 없다 — 빈 auto 컨테이너(겨룰 형제가 없어 "사이" 가 존재하지 않는다)
 *   거나 형제 기하를 모르는 경우. 그때도 `index` 는 유효하므로 하이라이트가 피드백을 맡는다.
 */
export interface DropPreview {
  parentId: NodeId | null;
  index: number | null;
  line: InsertionLine | null;
}

/**
 * 부모가 **이미 정해진** 상태에서의 삽입 인덱스 + 선(#42 순서 변경 모드).
 *
 * `dropPreviewAt` 과 달리 `containerAt` 을 부르지 않는다 — 같은 부모 안에서 자식을 재정렬할 때
 * 부모는 드래그 중인 노드의 현재 부모로 고정이고, 그래서 **자기 서브트리로 드롭해 사이클을 만들
 * 위험 자체가 없다**(02-boxmodel §36 의 그 문제는 부모가 바뀌는 reparent 에서만 생긴다).
 *
 * `exclude` 에 드래그 중인 노드를 넘긴다. 반환 `index` 는 그대로 `node.move` 에 실을 수 있다.
 */
export function insertionAt(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  parentId: NodeId | null;
  point: Vec2 | null;
  exclude?: NodeId;
}): { index: number; line: InsertionLine | null } | null {
  const r = resolveLane(args);
  if (r === null) return null;
  return { index: r.index, line: r.lane === null ? null : lineOf(r.lane, r.index) };
}

/** §3.4 의 탈출 문턱 — 중심이 현재 부모 경계에서 이만큼 벗어나야 "빠져나갔다" 로 본다. */
export const ESCAPE_MARGIN = 24;

/**
 * 드롭 대상 컨테이너 — 02-boxmodel §1 의 규칙 전부(#47).
 *
 * - **자기 서브트리 제외**로 사이클을 원천 차단한다(§1 "드롭 판정").
 * - **부모 고정(`lockParent`)이면 reparent 를 억제**한다(§1) — 현재 부모를 그대로 돌려준다.
 *   키는 `Mod` 홀드다(R25 재배정) — 판정은 [[Canvas]] `noAssistFrom` 한 곳에만 있다.
 * - **탈출 문턱**(§3.4): 조상(또는 최상위)으로 나가는 경우에만 중심이 현재 부모 경계에서
 *   `ESCAPE_MARGIN` 이상 벗어나야 인정한다. 살짝 넘친 것으로 부모가 바뀌면 예측 불가능하다.
 *   **옆 컨테이너로 들어가는 이동에는 문턱을 걸지 않는다** — 경계가 붙어 있을 수 있고, 그때
 *   문턱을 걸면 인접 컨테이너 사이 이동이 불가능해진다.
 *
 * 기준점은 호출자가 준 `center` 다 — §1 이 커서가 아니라 **노드 중심**을 규정한다("박스가 어디
 * 들어갈지가 시각적으로 자명하다").
 */
export function dropTargetAt(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  /** 끌고 있는 노드. */
  nodeId: NodeId;
  /** 그 노드의 중심(flow 절대). */
  center: Vec2;
  /**
   * **부모를 고정한다** — 커서가 어디 있든 지금 부모에 머문다(§1 "부모 고정").
   *
   * 이름이 `altKey` 였다가 바뀌었다(R25 재배정): 키는 `Mod` 로 옮겼는데 정책 이름이 옛 키를
   * 가리키고 있으면 다음에 또 옮길 때 여기까지 따라 고쳐야 한다. **정책은 키를 몰라야 한다.**
   */
  lockParent?: boolean;
}): NodeId | null {
  const { model, scene, nodeId, center, lockParent } = args;
  const cur = model?.nodes.get(nodeId)?.parentId ?? null;
  if (lockParent === true) return cur;
  const hit = containerAt(scene, model, center, nodeId);
  if (hit === cur || cur === null) return hit;
  if (!isAncestorOrRoot(model, cur, hit)) return hit; // 옆 컨테이너로의 이동 — 문턱 없음
  const r = scene?.nodes.find((n) => n.id === cur)?.rect;
  if (r === undefined) return hit;
  const out = Math.max(r.x - center.x, center.x - (r.x + r.w), r.y - center.y, center.y - (r.y + r.h));
  return out >= ESCAPE_MARGIN ? hit : cur;
}

/** `to` 가 `from` 의 조상이거나 최상위(`null`)인가 — 탈출인지 옆으로의 이동인지 가른다. */
function isAncestorOrRoot(model: ResolvedModel | null, from: NodeId, to: NodeId | null): boolean {
  if (to === null) return true;
  for (let p = model?.nodes.get(from)?.parentId ?? null; p !== null; p = model?.nodes.get(p)?.parentId ?? null) {
    if (p === to) return true;
  }
  return false;
}

export function dropPreviewAt(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  point: Vec2 | null;
}): DropPreview {
  const { model, scene, point } = args;
  const parentId = containerAt(scene, model, point);
  const r = resolveLane({ model, scene, parentId, point });
  if (r === null) return { parentId, index: null, line: null };
  if (r.lane === null) return { parentId, index: r.index, line: null };
  return { parentId, index: r.index, line: lineOf(r.lane, r.index) };
}

/**
 * 드롭 지점이 가리키는 부모 `children` 삽입 인덱스.
 *
 * - `null` = **인덱스로 해석하지 않는다** → 호출자는 좌표 경로(§1)를 쓴다.
 *   최상위(`parentId === null`) · `layout.mode` 가 `free`/미지정 · 부모를 모델에서 못 찾음.
 * - `number` = 항상 **정수**이고 `0 … childIds.length` 범위. 좌표 산술이 아니라 형제를
 *   **세어서** 만들기 때문에 음수·소수·NaN 이 구조적으로 나올 수 없다.
 *
 * 그 정의역이 계약인 이유: `node.add` 의 `index` 는 `0 … len` 과 `len` 초과에서만 core(메모리)와
 * io(소스 텍스트)가 일치한다. **음수는 갈린다** — 실측으로 core 는 `splice(-1)` 의미로 뒤에서
 * 한 칸 앞에 넣고 io 는 끝에 붙여, 진단 0건으로 doc↔source 가 어긋난 채 저장된다(백로그 #11).
 *
 * `point` 와 `SceneNode.rect` 는 둘 다 flow(월드) 절대좌표라 변환이 없다.
 *
 * > 미래 소비자 주의 — `node.move` 의 `index` 는 **제거 후** 리스트 기준이다
 * > (`packages/core/src/patch.ts` 가 remove → insert 로 처리한다). 같은 부모 안에서 자식을
 * > 뒤로 옮길 때 이 함수의 반환값을 그대로 실으면 한 칸 앞에 꽂힌다. 드래그 중인 노드를
 * > 형제에서 빼고 세거나 반환값을 보정해야 한다. #34(신규 생성)에는 그 문제가 없어서
 * > 파라미터를 두지 않았다 — 호출자가 생길 때 함께 설계할 것.
 */
export function autoInsertionIndex(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  /** 드롭 대상 컨테이너 — `containerAt` 의 결과. */
  parentId: NodeId | null;
  /** 드롭 지점(flow 절대좌표). 클릭 생성에서 뷰포트 중심을 못 구했으면 `null`. */
  point: Vec2 | null;
}): number | null {
  return resolveLane(args)?.index ?? null;
}

/**
 * 인덱스와 **그 인덱스를 만든 줄**을 함께 돌려주는 공용 계산(#34 + #37).
 *
 * 둘을 한 번에 내는 이유: 삽입선은 인덱스 판정이 쓴 것과 **같은 줄**을 봐야 한다. 슬롯 계산과 줄
 * 선택을 두 곳에 두면 같은 계산이 두 벌이 되고 한쪽이 틀릴 수 있다 — 백로그 #35 가 정확히 그
 * 실패였다(`contentOffset` 이 두 곳에 있고 한쪽이 padding 기본값을 하드코딩했다).
 *
 * `null` = 인덱스 해석이 아니다(좌표 드롭). `lane === null` = 인덱스는 유효하지만 겨룰 형제가
 * 없다(빈 컨테이너·기하 불명) → 그릴 선이 없다.
 */
function resolveLane(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  parentId: NodeId | null;
  point: Vec2 | null;
  exclude?: NodeId;
}): { index: number; lane: Lane | null } | null {
  const { model, scene, parentId, point, exclude } = args;
  if (parentId === null || model === null) return null;
  const parent = model.nodes.get(parentId);
  if (parent === undefined) return null;
  // 여기서만 `ignoresChildPosition` 을 쓴다 — 좌표/인덱스 배타 판정(§6 해결책 4)이 플래너·
  // validate(W303)와 **같은 술어**여야 한다. 축 선택은 아래에서 mode 를 명시 분기한다.
  if (!ignoresChildPosition(parent.def.layout?.mode)) return null;

  // 문서 순서의 SSOT 는 `childIds` 다. `scene.nodes.filter(parentId)` 로 열거하면 rect 이 없는
  // 자식이 조용히 빠져 **문서 인덱스가 밀린다**.
  // `exclude` 를 형제 목록에서 **빼고** 센다. 그러면 결과가 곧 `node.move` 의 index 좌표계
  // (= 제거 후 리스트, 실측 확인)와 일치해 off-by-one 보정이 필요 없다 — 보정식을 호출자에
  // 맡기면 "같은 부모 안에서 뒤로 옮길 때만 한 칸 앞에 꽂히는" 조용한 버그가 된다.
  const siblings = exclude === undefined ? parent.childIds : parent.childIds.filter((c) => c !== exclude);
  const n = siblings.length;
  if (n === 0) return { index: 0, lane: null }; // 빈 auto 컨테이너 — 첫 자식, 그릴 "사이" 가 없다
  if (point === null || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return { index: n, lane: null };
  if (scene === null) return { index: n, lane: null };

  const rectOf = new Map<NodeId, Rect>(scene.nodes.map((s) => [s.id, s.rect]));
  const slots: Slot[] = [];
  siblings.forEach((id, index) => {
    const rect = rectOf.get(id);
    // hidden 형제는 **뺀 것이 아니라 넣는다**. layout 은 ViewState 를 모르므로 뷰로 숨은 형제도
    // 슬롯을 온전히 점유하고 문서 인덱스를 소비한다 — 가시 자식만 세면 인덱스가 밀린다.
    // rect 이 아예 없는 형제(문서 `collapsed` 서브트리 안)만 건너뛰고, 남은 형제의 `index` 는
    // 원래 문서 위치를 유지한다 — 부분 데이터로도 단조성이 깨지지 않는다.
    if (rect !== undefined && isFiniteRect(rect)) slots.push({ index, rect });
  });
  if (slots.length === 0) return { index: n, lane: null }; // 비교할 기하가 없다 → 끝에(현행 동작)

  // 분기 구조는 `placeManual` 을 **미러**한다 — 그쪽도 row/column 을 먼저 걸러내고 나머지
  // 전부를 `else`(grid)로 배치한다. 스키마가 mode 를 4값으로 강제하니 오늘은 도달 불가한
  // 차이지만, 여기서 append 같은 다른 폴백을 쓰면 "엔진은 격자로 놓는데 인덱스는 끝을 가리키는"
  // 조용한 어긋남이 된다. **mode 를 늘리면 layout 의 else 와 이 분기를 함께 고칠 것.**
  const mode = parent.def.layout?.mode;
  const lane: Lane =
    mode === "row"
      ? { axis: "x", slots }
      : mode === "column"
        ? { axis: "y", slots }
        : { axis: "x", slots: gridRowAt(slots, point.y) };
  return { index: firstAfter(lane.slots, lane.axis === "x" ? point.x : point.y, lane.axis), lane };
}

/**
 * 인덱스 → 삽입선 선분(#37). 인덱스 판정과 **같은 줄**을 받으므로 둘이 어긋날 수 없다.
 *
 * 주축 위치: 맨 앞이면 첫 형제의 앞 변, 맨 뒤면 마지막 형제의 뒤 변, 사이면 **그 두 형제 사이
 * 간격의 중앙**이다(gap 이 0이면 두 변이 붙어 그 지점 자체가 된다).
 *
 * 교차축 범위는 **그 줄에 있는 형제들의 bbox** 다 — 부모 content-box 가 아니다. `align` 이
 * center/end/stretch 로 교차축을 옮기면 선이 형제를 따라가야 하고, grid 에서는 그 **행**만
 * 덮어야 다른 행에 꽂히는 것처럼 보이지 않는다.
 */
function lineOf(lane: Lane, index: number): InsertionLine {
  const { axis, slots } = lane;
  const lead = (r: Rect): number => (axis === "x" ? r.x : r.y);
  const trail = (r: Rect): number => (axis === "x" ? r.x + r.w : r.y + r.h);
  const crossLead = (r: Rect): number => (axis === "x" ? r.y : r.x);
  const crossTrail = (r: Rect): number => (axis === "x" ? r.y + r.h : r.x + r.w);

  const first = slots[0]!;
  const last = slots[slots.length - 1]!;
  let pos: number;
  if (index <= first.index) pos = lead(first.rect);
  else if (index > last.index) pos = trail(last.rect);
  else {
    // `index` 는 **문서** 인덱스라 슬롯 인덱스와 1:1이 아니다(rect 없는 형제를 건너뛰었다).
    // 그래서 값으로 짝을 찾는다 — `a.index < index <= b.index` 인 인접 쌍.
    let a = first;
    let b = last;
    for (let i = 0; i < slots.length - 1; i++) {
      if (slots[i]!.index < index && index <= slots[i + 1]!.index) {
        a = slots[i]!;
        b = slots[i + 1]!;
        break;
      }
    }
    pos = (trail(a.rect) + lead(b.rect)) / 2;
  }

  let from = Infinity;
  let to = -Infinity;
  for (const s of slots) {
    from = Math.min(from, crossLead(s.rect));
    to = Math.max(to, crossTrail(s.rect));
  }
  return { axis, pos, from, to };
}

/**
 * 주축 중점 비교(§132) — 중점이 드롭점보다 **뒤인 첫 형제**의 문서 인덱스.
 *
 * 단순 스캔으로 충분한 근거: `placeManual` 이 주축 위치를 `pos = 0` 에서 `pos += mainSize + gap`
 * 으로만 누적하므로 자식 크기가 달라도 **중점 수열이 문서 순서에 대해 단조 증가**한다.
 * 그래서 역방향(위치 → 인덱스)이 카운트로 정확히 성립하고, `gap` 값을 몰라도 된다(gap 0 에서도
 * 각 rect 의 중점이라는 경계가 존재한다).
 *
 * 경계 규칙: 드롭점이 중점과 **정확히 같으면 그 형제 뒤**로 간다(`<` 가 거짓).
 * 교차축은 보지 않는다 — `align: center/end/stretch` 가 교차축 중심을 옮기고, 헤더 밴드·패딩
 * 영역에 떨어진 드롭도 주축만으로 해석되어야 한다.
 */
function firstAfter(slots: readonly Slot[], p: number, axis: "x" | "y"): number {
  for (const s of slots) {
    const mid = axis === "x" ? s.rect.x + s.rect.w / 2 : s.rect.y + s.rect.h / 2;
    if (p < mid) return s.index;
  }
  return slots[slots.length - 1]!.index + 1;
}

/**
 * grid 는 행우선(row-major)이므로 **행을 먼저 고르고 그 행 안에서 x 중점 비교**한다.
 *
 * 같은 행의 자식은 절대 y 가 **완전히 같다** — `placeManual` 이 행마다 `rowY` 하나를 계산해
 * 그 행의 모든 셀에 그대로 주고(셀 상단 정렬), grid 는 `align` 을 아예 읽지 않는다.
 * 그래서 `rect.y` 동일성으로 행을 복원할 수 있고 `cols` 를 다시 계산할 필요가 없다
 * (`cols` 는 미지정 시 `ceil(sqrt(자식수))` 라서 삽입 전후로 값이 달라진다 — 관측이 더 안전하다).
 * 문서 순서가 행우선이므로 한 행은 `slots` 안에서 **연속 구간**이다.
 *
 * 행 선택은 주축 중점 규칙을 행에 그대로 적용한다 — 행 밴드 안이면 그 행이고, **행 사이 간격은
 * 중점으로 가른다**(`sep = (윗행 밑변 + 아랫행 윗변) / 2`). 밴드 밑변은 그 행에서 가장 키 큰
 * 셀 기준이다(셀은 상단 정렬이라 짧은 셀의 rect 밑변은 밴드보다 위다). 첫 행보다 위는 첫 행,
 * 마지막 행보다 아래는 마지막 행으로 떨어진다.
 */
function gridRowAt(slots: readonly Slot[], y: number): readonly Slot[] {
  const rows: Slot[][] = [];
  for (const s of slots) {
    const last = rows[rows.length - 1];
    if (last !== undefined && last[0]!.rect.y === s.rect.y) last.push(s);
    else rows.push([s]);
  }
  for (let i = 0; i < rows.length - 1; i++) {
    const bottom = Math.max(...rows[i]!.map((s) => s.rect.y + s.rect.h));
    const sep = (bottom + rows[i + 1]![0]!.rect.y) / 2;
    if (y < sep) return rows[i]!;
  }
  return rows[rows.length - 1]!;
}

const isFiniteRect = (r: Rect): boolean =>
  Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h);
