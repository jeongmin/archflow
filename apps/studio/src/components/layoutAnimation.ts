/**
 * 배치 변환 애니메이션 — 03-ux §4.3:644 *"변환 직후 1.2초간 자식들이 새 위치로 애니메이션(200ms
 * ease) — 무엇이 일어났는지 보여줌"* (백로그 #73).
 *
 * ## CSS transition 이 아니라 WAAPI 인 이유 (실측)
 *
 * RF 노드는 인라인 `transform: translate(x,y)` 로 자리를 잡으니 `transition: transform 200ms` 한 줄로
 * 끝날 것 같다. 실제로 걸어 보니 **한 변환에서 자리가 바뀐 14개 중 4개만 애니메이션됐다**
 * (`platform`, `cloud` free→row: `llm-path`·`apigw`·`lambda`·`bedrock` 만 `getAnimations()` 에
 * 잡히고 나머지 10개는 순간이동). 같은 엘리먼트에 스크립트로 직접 transform 을 쓰면 18개 전부 걸리므로
 * 엘리먼트가 아니라 **React 커밋 도중 스타일이 플러시되는 순서**의 문제다 — 이 리포는 scene 이 바뀔
 * 때마다 `updateNodeInternals` 로 `getBoundingClientRect` 를 돌리는 effect 를 이미 갖고 있다
 * (`Canvas.tsx`, 헤드리스 탭에서 엣지가 마운트되지 않는 문제 때문). transition 은 "직전 스타일 대
 * 직후 스타일" 비교에 의존하므로 그 순서에 휘둘린다.
 *
 * WAAPI 는 키프레임을 **우리가 명시**하니 그 비교에 의존하지 않는다. 부수 효과가 둘 더 있다:
 * - 노드에 상시 transition 이 없으므로 **드래그가 커서를 못 따라가는 문제가 구조적으로 없다**
 *   (transition 을 켜 두면 200ms 뒤처져 끌린다). 창을 여닫는 상태 기계도 필요 없다.
 * - 시작·끝 좌표를 DOM 이 아니라 `scene.rect` 에서 뜨므로 **정책이 순수 함수**가 된다(이 파일).
 *
 * ## 좌표를 데이터에서 뜨는 것이 타이밍 방어이기도 하다
 *
 * `snapshot.rf` 가 바뀌어도 RF 는 그것을 자기 내부 스토어로 **한 번 더** 흘려서 노드 DOM 을 갱신한다.
 * 그래서 우리 `useLayoutEffect` 가 도는 시점에 DOM 이 아직 옛 transform 일 수 있다. 델타(`translate`
 * 합성)로 짰다면 그때 방향이 뒤집힌다 — 절대 좌표 키프레임은 DOM 의 현재 값과 무관하게 항상 맞다.
 *
 * ## 하지 않는 것
 *
 * - **카메라를 움직이지 않는다.** 실측: 변환 결과가 1624 flow px 인데 뷰포트는 1177 이라 **44%가 화면을
 *   넘는다**. `canvasApi.focusRect` 는 줌을 유지하고 팬만 하므로(§1.3 과녁의 규정) 팬해도 안 들어온다.
 *   §4.3 은 카메라를 요구하지 않고, 스펙이 fit 을 명시한 곳은 §5.3 포커스 진입(300ms)뿐이다.
 * - **"1.2초간" 을 창으로 만들지 않는다.** 변환 1회당 `recompute` 가 `notify()` 를 한 번만 하므로
 *   뒤따라 정착하는 스냅샷이 없다 — 창을 열어 둘 대상이 존재하지 않는다. 200ms 이동 한 번이 전부다.
 * - **undo 는 애니메이션하지 않는다.** §4.3 은 *"변환 직후"* 다. 무장은 변환 진입점에서만 한다.
 */
import type { EdgeId, NodeId, Scene } from "@archflow/core";

/** §4.3 이 규정한 값. */
export const MOVE_MS = 200;
export const MOVE_EASING = "ease";

/** 눈에 보이지 않는 이동은 연출할 것이 없다. */
const EPS = 0.5;

export interface Placement {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface NodeMove {
  id: NodeId;
  from: Placement;
  to: Placement;
  /** 자리가 바뀌었다 — `transform` 키프레임이 필요하다. */
  moved: boolean;
  /** 크기가 바뀌었다 — `width`/`height` 키프레임이 필요하다(컨테이너 박스). */
  resized: boolean;
}

export interface AnimationPlan {
  moves: NodeMove[];
  /**
   * 이동한 엔드포인트를 가진 엣지 — 페이드 대상.
   *
   * 엣지 경로는 우리 라우터가 **미리 계산한 SVG path** 라 프레임마다 다시 뽑을 수 없다. 그대로 두면
   * 노드가 나는 200ms 동안 선은 이미 도착지를 잇고 있어 빈 공간을 가리킨다(실측 14개 전부). 그래서
   * 그 선들만 투명에서 밝아지게 한다 — 양 끝이 안 움직인 엣지는 어긋나지 않으니 건드리지 않는다.
   */
  fadeEdgeIds: EdgeId[];
}

/** 지금 화면에 있는 자리 — 변환 **직전에** 떠 둔다. 숨은 노드는 렌더되지 않으므로 뺀다. */
export function capturePlacements(scene: Scene | null): Map<NodeId, Placement> {
  const out = new Map<NodeId, Placement>();
  if (scene === null) return out;
  for (const n of scene.nodes) {
    if (n.hidden) continue;
    out.set(n.id, { x: n.rect.x, y: n.rect.y, w: n.rect.w, h: n.rect.h });
  }
  return out;
}

const differs = (a: number, b: number): boolean => Math.abs(a - b) >= EPS;

/**
 * 무엇이 어디서 어디로 움직였는가 — DOM 을 읽지 않는다.
 *
 * `before` 에 없는 노드(변환이 만든 컨테이너, 숨김에서 나온 노드)는 **날아올 자리가 없으므로** 뺀다.
 * 등장 연출은 다른 항목이다(§7.2 변경 플래시).
 */
export function planLayoutAnimation(args: {
  before: ReadonlyMap<NodeId, Placement>;
  after: Scene | null;
  /** `prefers-reduced-motion: reduce` — 켜져 있으면 아무것도 연출하지 않는다. */
  reducedMotion?: boolean;
}): AnimationPlan {
  const { before, after, reducedMotion = false } = args;
  const empty: AnimationPlan = { moves: [], fadeEdgeIds: [] };
  if (after === null || reducedMotion) return empty;

  const moves: NodeMove[] = [];
  for (const n of after.nodes) {
    if (n.hidden) continue;
    const from = before.get(n.id);
    if (from === undefined) continue;
    const to = { x: n.rect.x, y: n.rect.y, w: n.rect.w, h: n.rect.h };
    const moved = differs(from.x, to.x) || differs(from.y, to.y);
    const resized = differs(from.w, to.w) || differs(from.h, to.h);
    if (!moved && !resized) continue;
    moves.push({ id: n.id, from, to, moved, resized });
  }
  // `moves` 가 비면 아래 엣지 스캔이 저절로 빈 목록을 준다 — 조기 반환은 규칙이 아니라 중복이다.
  const movedIds = new Set(moves.filter((m) => m.moved).map((m) => m.id));
  const fadeEdgeIds = after.edges
    .filter((e) => !e.hidden && (movedIds.has(e.from) || movedIds.has(e.to)))
    .map((e) => e.id);
  return { moves, fadeEdgeIds };
}

/**
 * 무장 슬롯 — 변환 진입점(App)과 적용부(Canvas)를 잇는다.
 *
 * 모듈 스코프인 이유는 `escape.ts` 의 오버레이 스택과 같다: 소유자가 하나뿐이고 렌더와 무관한 값을
 * state 로 올리면 리렌더만 늘어난다. **한 칸**이다 — 변환이 연달아 오면 나중 것이 이긴다(앞의 것은
 * 이미 자기 스냅샷에서 소비됐거나, 소비 전이면 그 결과가 무의미하다).
 *
 * > 불변식: **스냅샷을 반드시 낳는 편집 바로 앞에서만** 무장한다. 스냅샷이 오지 않으면 무장이 남아
 * > 있다가 **다음 무관한 스냅샷**을 낡은 자리에서 출발시킨다. `dispatch` 는 항상 `recompute` →
 * > `notify` 로 끝나고 `planLayoutMode` 는 `ok` 면 최소 `layout.mode` op 하나를 담으므로 지금은
 * > 성립한다(`same` 은 거부로 걸러진다).
 */
let armed: ReadonlyMap<NodeId, Placement> | null = null;

export function armLayoutAnimation(placements: ReadonlyMap<NodeId, Placement>): void {
  armed = placements;
}

/** 소비는 한 번뿐이다 — 다음 스냅샷이 또 연출하면 안 된다. */
export function takeArmedPlacements(): ReadonlyMap<NodeId, Placement> | null {
  const p = armed;
  armed = null;
  return p;
}
