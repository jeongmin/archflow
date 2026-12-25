/**
 * 스마트 가이드 — 03-ux §4.1 *"드래그 중 형제 요소와 좌/중/우·상/중/하 정렬선(빨간 1px) +
 * 등간격 감지(간격 값 라벨 표시, threshold 6px)"*.
 *
 * ## 가이드는 **스냅한다**
 *
 * 스펙 문장은 "정렬선" 과 "감지" 만 적었지만, 선만 그리고 좌표를 안 붙이면 사용자는 여전히 손으로
 * 픽셀을 맞춰야 한다 — 그러면 이 기능이 해결하려던 문제가 그대로 남는다. draw.io·Figma 둘 다
 * 스냅하고, 사용자가 이 리포에 요청한 것도 *"그 애들하고 유사하게"* 였다. 그래서 이 함수는 **선과
 * 스냅된 좌표를 함께** 돌려준다.
 *
 * ## 좌표는 전부 절대(flow) 공간이다
 *
 * RF 어댑터가 `절대좌표, parentId 미사용` 이라(`toReactFlow` 머리 주석) 드래그 중 `node.position`
 * 과 `scene.nodes[].rect` 가 같은 공간이다. 부모 상대 변환은 커밋 경로(`planFreeMove`)가 한다 —
 * 이 파일은 그 변환을 몰라도 된다.
 *
 * ## threshold 는 **화면** 픽셀이다
 *
 * 호출자가 `6 / zoom` 을 넘긴다. flow 단위로 고정하면 줌 37%(픽스처 기본 fit)에서 6 flow px =
 * 화면 2.2px 가 되어 사람 손으로 못 맞춘다 — 스펙의 "6px" 을 화면 기준으로 읽는 근거다.
 *
 * ## 순수 함수인 이유
 *
 * 이 리포에는 DOM 테스트 환경이 없다(vitest `environment: "node"`). 드래그 핸들러 안에 계산을 두면
 * 아무도 그 규칙을 지켜 주지 못한다 — `escapeStep`·`planAlign`·`planBake` 와 같은 결이다.
 */
import type { NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";

/** §4.1 기본 threshold(화면 px). 호출자가 줌으로 나눠 flow 단위로 바꿔 넘긴다. */
export const GUIDE_THRESHOLD = 6;

/** 정렬선 종류 — 주축 기준 시작(좌/상) · 중앙 · 끝(우/하). */
export type GuideKind = "start" | "center" | "end";

export interface Guide {
  /** `"x"` = 세로선(x 가 상수), `"y"` = 가로선(y 가 상수). */
  axis: "x" | "y";
  /** 선의 좌표(주축). */
  at: number;
  /** 선을 그릴 구간 — 맞물린 사각형들을 다 덮는다(교차축). */
  from: number;
  to: number;
  kind: GuideKind;
}

export interface Spacing {
  /** 간격이 놓인 축. `"x"` = 가로 간격. */
  axis: "x" | "y";
  /** 라벨에 적을 값(정수). */
  gap: number;
  /** 간격 구간의 시작·끝(주축). */
  from: number;
  to: number;
  /** 라벨을 놓을 교차축 좌표. */
  at: number;
}

export interface GuidePlan {
  /** 스냅된 좌상단. 걸린 것이 없으면 입력 그대로. */
  at: Vec2;
  guides: readonly Guide[];
  spacings: readonly Spacing[];
  /** 축마다 형제에게 붙은 값(안 붙었으면 `null`). 다음 프레임의 `held` 로 넘긴다. */
  held?: { x: number | null; y: number | null };
  /** 리사이즈 중 같은 폭·높이 표시(`planResizeGuides`). 드래그에서는 비어 있다. */
  sizes?: readonly SizeMatch[];
}

const EMPTY: GuidePlan = { at: { x: 0, y: 0 }, guides: [], spacings: [] };

/**
 * 붙은 자리를 놓아주기까지 더 벗어나야 하는 거리 — threshold 의 절반(화면 3px).
 *
 * 붙는 거리와 떨어지는 거리가 같으면 그 경계에서 손이 1px 떨릴 때마다 노드가 붙은 자리와 커서 자리를
 * 오간다(실측 시뮬레이션: ±1px 떨림으로 300px 끄는 동안 49~65회 되튐). 사람 손은 늘 떨린다.
 */
const RELEASE_RATIO = 0.5;

/**
 * 이번 프레임에 붙을 값 — 새 후보와 지난 프레임에 붙어 있던 값 중에서 고른다. 없으면 `null`.
 * 다른 후보로 갈아타는 것도 그만큼 더 가까울 때만이다(후보 둘의 중간에서 똑같이 떨린다).
 */
function holdSnap(raw: number, candidate: number | null, held: number | null | undefined, threshold: number): number | null {
  if (held === null || held === undefined) return candidate;
  const slack = threshold * RELEASE_RATIO;
  const heldDist = Math.abs(held - raw);
  if (heldDist > threshold + slack) return candidate;
  return candidate !== null && Math.abs(candidate - raw) + slack < heldDist ? candidate : held;
}

/** 사각형의 세 후보선(주축). 순서가 우선순위다 — 같은 거리면 앞이 이긴다. */
function linesOf(r: Rect, axis: "x" | "y"): readonly { kind: GuideKind; at: number }[] {
  const [lo, size] = axis === "x" ? [r.x, r.w] : [r.y, r.h];
  return [
    { kind: "start", at: lo },
    { kind: "center", at: lo + size / 2 },
    { kind: "end", at: lo + size },
  ];
}

/** 교차축에서 두 사각형이 겹치는가 — 같은 행/열로 볼지 판정한다. */
function overlapsCross(a: Rect, b: Rect, axis: "x" | "y"): boolean {
  const [aLo, aHi, bLo, bHi] =
    axis === "x" ? [a.y, a.y + a.h, b.y, b.y + b.h] : [a.x, a.x + a.w, b.x, b.x + b.w];
  return aLo < bHi && bLo < aHi;
}

/**
 * 한 축의 최적 스냅 — 움직이는 사각형의 세 선 × 형제들의 세 선 중 가장 가까운 것.
 *
 * 같은 거리면 `linesOf` 순서(start → center → end)가 이긴다. 흔들림을 막는 결정론이 필요하다 —
 * 사용자가 손을 떨면 스냅 대상이 프레임마다 바뀌면 안 된다.
 */
function bestSnap(
  moving: Rect,
  siblings: readonly Rect[],
  axis: "x" | "y",
  threshold: number,
): { delta: number; kind: GuideKind } | null {
  let best: { delta: number; kind: GuideKind; dist: number } | null = null;
  for (const mine of linesOf(moving, axis)) {
    for (const sib of siblings) {
      for (const theirs of linesOf(sib, axis)) {
        const delta = theirs.at - mine.at;
        const dist = Math.abs(delta);
        if (dist > threshold) continue;
        if (best === null || dist < best.dist) best = { delta, kind: mine.kind, dist };
      }
    }
  }
  return best === null ? null : { delta: best.delta, kind: best.kind };
}

/**
 * 스냅한 **뒤에** 정확히 맞물린 선을 모은다 — 그려야 하는 것은 "스냅 결과" 지 "후보" 가 아니다.
 *
 * 형제 여럿이 같은 선을 공유하면 선 하나로 합치고 구간을 그 전부로 넓힌다(움직이는 것까지 포함).
 * 실측 근거는 없지만 이유는 분명하다: 세 개가 왼쪽 정렬됐을 때 선 세 개가 겹쳐 그려지면 두께만
 * 진해지고 정보는 안 늘어난다.
 */
function guidesAt(moved: Rect, siblings: readonly Rect[], axis: "x" | "y", eps: number): Guide[] {
  const out = new Map<string, Guide>();
  for (const mine of linesOf(moved, axis)) {
    for (const sib of siblings) {
      for (const theirs of linesOf(sib, axis)) {
        if (Math.abs(theirs.at - mine.at) > eps) continue;
        const key = `${mine.kind}@${Math.round(theirs.at)}`;
        // 구간은 교차축이다 — 세로선(axis "x")이면 y 범위를 덮는다.
        const [mLo, mHi] = axis === "x" ? [moved.y, moved.y + moved.h] : [moved.x, moved.x + moved.w];
        const [sLo, sHi] = axis === "x" ? [sib.y, sib.y + sib.h] : [sib.x, sib.x + sib.w];
        const cur = out.get(key);
        out.set(key, {
          axis,
          at: theirs.at,
          kind: mine.kind,
          from: Math.min(cur?.from ?? Infinity, mLo, sLo),
          to: Math.max(cur?.to ?? -Infinity, mHi, sHi),
        });
      }
    }
  }
  return [...out.values()];
}

/**
 * 등간격 — 움직이는 사각형이 **양옆에 이웃을 둘 때** 두 간격을 같게 만든다.
 *
 * §4.1 의 "등간격 감지" 중 이 경우만 구현했다. 다른 곳에 있는 간격을 흉내 내는(Figma 의 넓은 정의)
 * 갈래는 넣지 않았다 — 이웃 사이에 끼워 넣는 것이 사람이 실제로 하는 동작이고, 넓은 갈래는 후보가
 * 폭발해 어느 간격을 골랐는지 화면만 보고는 알 수 없다.
 *
 * 교차축이 겹치는 형제만 본다(같은 행/열). 안 겹치는 것과의 "간격" 은 사람이 간격으로 안 읽는다.
 *
 * **가드를 두 개 지웠다**(mutant 스윕이 둘 다 살려 보내서 따져 봤다). 이 함수는 `bestSnap` 이
 * 그 축에서 `null` 을 준 뒤에만 불린다 = threshold 안에 선 짝이 **하나도** 없다는 뜻이다. 그런데
 * `gapBefore = lo(moved) - hi(before)` 가 threshold 이하면 내 start 와 그 end 가 threshold 안이라
 * `bestSnap` 이 이미 잡았을 것이다. 따라서 여기 도달하면 **두 간격 모두 threshold 초과**이고:
 * - `gap <= 0` 은 불가능하다(간격이 threshold 보다 크다)
 * - `band.length < 2` 는 뒤의 `before === undefined || after === undefined` 에 포섭된다
 */
function equalSpacing(
  moved: Rect,
  siblings: readonly Rect[],
  axis: "x" | "y",
  threshold: number,
): { delta: number; spacings: Spacing[] } | null {
  const band = siblings.filter((s) => overlapsCross(moved, s, axis));
  const lo = (r: Rect): number => (axis === "x" ? r.x : r.y);
  const hi = (r: Rect): number => (axis === "x" ? r.x + r.w : r.y + r.h);
  // 움직이는 것의 바로 왼쪽(위) · 바로 오른쪽(아래) 이웃.
  const before = band.filter((s) => hi(s) <= lo(moved)).sort((a, b) => hi(b) - hi(a))[0];
  const after = band.filter((s) => lo(s) >= hi(moved)).sort((a, b) => lo(a) - lo(b))[0];
  if (before === undefined || after === undefined) return null;
  const gapBefore = lo(moved) - hi(before);
  const gapAfter = lo(after) - hi(moved);
  // 두 간격을 같게 하려면 (gapAfter - gapBefore) / 2 만큼 움직인다.
  const delta = (gapAfter - gapBefore) / 2;
  if (Math.abs(delta) > threshold) return null;
  const gap = Math.round((gapBefore + gapAfter) / 2);
  // 라벨은 두 간격 구간의 교차축 중앙에 둔다.
  const at = axis === "x" ? moved.y + moved.h / 2 : moved.x + moved.w / 2;
  return {
    delta,
    spacings: [
      { axis, gap, from: hi(before), to: hi(before) + gap, at },
      { axis, gap, from: hi(moved) + delta, to: hi(moved) + delta + gap, at },
    ],
  };
}

/** 그리드 스냅(§4.1)의 격자. 간격은 [[settings]] 가 정한다. */
export interface DragGrid {
  step: number;
  /** 격자 원점(절대). 좌표를 적을 부모의 content-box 다 — 파일에 적히는 값이 간격의 배수가 된다. */
  origin: Vec2;
  /** 끌기 시작한 자리. 같은 부모 안에서 옮길 때만 준다(`snapToGrid`). */
  start?: Vec2;
}

/**
 * 한 축을 격자에 붙인다.
 *
 * **반 칸도 안 움직인 축은 출발점에 둔다.** 자동배치 노드는 격자 밖에 있는 것이 보통이라, 가로로만
 * 끌어도 세로가 격자로 튀면 줄 맞춰 둔 것이 어긋난다. 손떨림으로 1px 움직인 것도 이동이 아니다.
 */
export function snapToGrid(v: number, step: number, origin = 0, start?: number): number {
  if (start !== undefined && Math.abs(v - start) < step / 2) return start;
  return Math.round((v - origin) / step) * step + origin;
}

/**
 * 드래그 한 프레임의 가이드 + 스냅.
 *
 * `disabled` 면 **아무 계산도 안 한다**(`Mod` 홀드 = 거들지 마라 — R25 재배정, 집행부는
 * [[Canvas]] `noAssistFrom`). 빈 계획을 돌려주므로 호출자는 좌표를 그대로 쓴다.
 *
 * 정렬 스냅이 걸리면 등간격은 그 축에서 **양보한다** — 둘이 다른 델타를 요구할 때 합치면 어느 쪽도
 * 안 맞는 자리에 놓인다. 정렬선이 눈에 더 잘 보이므로 그쪽을 우선한다.
 *
 * **격자는 축마다 맨 마지막이다.** 형제와 맞추려는 의도가 격자보다 구체적이고, 형제가 격자 밖에 있으면
 * 둘을 함께 만족할 수 없다.
 *
 * **격자는 놓을 때만 준다**(호출자가 프레임에는 `grid` 를 넘기지 않는다). 끄는 동안에도 붙이면 노드가
 * 커서를 따라오지 않고 칸마다 튀어 화면이 떨려 보인다(사용자 지적). 놓는 순간 최대 반 칸 움직인다.
 */
export function planSmartGuides(args: {
  moving: Rect;
  siblings: readonly Rect[];
  /** flow 단위. 호출자가 화면 px ÷ zoom 으로 만든다. */
  threshold?: number;
  disabled?: boolean;
  grid?: DragGrid;
  /** 지난 프레임의 `GuidePlan.held`. */
  held?: { x: number | null; y: number | null } | null;
}): GuidePlan {
  const { moving, siblings, threshold = GUIDE_THRESHOLD, disabled = false, grid } = args;
  if (disabled || (siblings.length === 0 && grid === undefined)) return { ...EMPTY, at: { x: moving.x, y: moving.y } };
  const at = { x: moving.x, y: moving.y };
  const guides: Guide[] = [];
  const spacings: Spacing[] = [];
  const held: { x: number | null; y: number | null } = { x: null, y: null };
  for (const axis of ["x", "y"] as const) {
    // 정렬이 먼저다 — 걸리면 이 축의 등간격은 보지 않는다.
    const delta = (bestSnap(moving, siblings, axis, threshold) ?? equalSpacing(moving, siblings, axis, threshold))?.delta;
    held[axis] = holdSnap(moving[axis], delta === undefined ? null : moving[axis] + delta, args.held?.[axis], threshold);
    if (held[axis] !== null) at[axis] = held[axis];
    else if (grid !== undefined) at[axis] = snapToGrid(at[axis], grid.step, grid.origin[axis], grid.start?.[axis]);
  }
  // 정수로 접는다 — 커밋 경로가 소수 좌표를 금지한다(§10.2 "숫자는 정수 반올림").
  at.x = Math.round(at.x);
  at.y = Math.round(at.y);
  const moved: Rect = { x: at.x, y: at.y, w: moving.w, h: moving.h };
  // 반올림 뒤에 다시 모은다 — 0.5 가 접히며 선이 어긋나면 그린 선과 실제 자리가 다르다.
  // eps 1 은 그 반올림 오차만 허용하는 폭이다(threshold 와 다른 값이어야 한다).
  for (const axis of ["x", "y"] as const) {
    const lines = guidesAt(moved, siblings, axis, 1);
    guides.push(...lines);
    // 등간격 라벨도 **놓인 자리**에서 다시 잰다 — 붙어 있는 동안에는 이번 프레임의 후보가 없을 수 있다.
    if (held[axis] !== null && lines.length === 0) spacings.push(...(equalSpacing(moved, siblings, axis, 1)?.spacings ?? []));
  }
  return { at, guides, spacings, held };
}


/**
 * 가이드 상대가 될 형제들 — **같은 부모의, 보이는, 자기 자신·자손이 아닌** 노드.
 *
 * `hidden` 을 뺀다: 안 보이는 것에 붙는 빨간 선은 사용자에게 마법으로 보인다(#81 의 `bakeRectOf` 는
 * 반대로 hidden 을 **포함**해야 했는데, 그쪽은 좌표를 굳히는 일이고 이쪽은 눈에 보이는 안내라서다).
 *
 * 자손을 빼는 이유: 컨테이너를 끌면 자식이 함께 움직이므로 상대 거리가 안 변한다 — 항상 걸려 있는
 * 선은 정보가 아니다.
 */
export function guideSiblings(
  model: ResolvedModel | null,
  scene: Scene | null,
  nodeId: NodeId,
  exclude: ReadonlySet<NodeId>,
): Rect[] {
  const parentId = model?.nodes.get(nodeId)?.parentId ?? null;
  if (scene === null) return [];
  const out: Rect[] = [];
  for (const n of scene.nodes) {
    if (n.id === nodeId || exclude.has(n.id) || n.hidden) continue;
    if ((model?.nodes.get(n.id)?.parentId ?? null) !== parentId) continue;
    out.push(n.rect);
  }
  return out;
}

// ── 리사이즈: 같은 폭·높이 맞추기 (§3.2) ───────────────────────────

/**
 * 크기 일치 표시 — 리사이즈하는 노드와 **같은 폭(또는 높이)이 된 형제들**.
 *
 * 정렬선과 달리 선 하나로 표현할 수 없다: 같은 폭은 서로 떨어진 사각형들의 성질이라, 각 사각형에
 * 치수선을 따로 그려야 "이것들이 같다" 가 읽힌다. 그래서 사각형 목록을 들고 다닌다.
 */
export interface SizeMatch {
  /** `"w"` = 폭이 같다(치수선은 위쪽 가로), `"h"` = 높이가 같다(치수선은 왼쪽 세로). */
  dim: "w" | "h";
  /** 맞춘 값(정수). 라벨에 그대로 적는다. */
  value: number;
  /** 치수선을 그릴 사각형들 — 첫 번째가 리사이즈 중인 노드(스냅된 rect)다. */
  rects: readonly Rect[];
}

export interface ResizeGuidePlan {
  /** 스냅된 rect. 걸린 것이 없으면 입력 그대로(정수로 접지 않는다 — 커밋이 반올림한다). */
  rect: Rect;
  sizes: readonly SizeMatch[];
  /** 형제의 크기에 붙은 값(안 붙었으면 `null`). 다음 프레임의 `held` 로 넘긴다. */
  held?: { w: number | null; h: number | null };
}

/**
 * 리사이즈 한 프레임의 같은 폭·높이 스냅 — 03-ux §3.2 *"리사이즈 중 동일 W/H 매칭 가이드"*.
 *
 * ## 크기가 **바뀐 축만** 본다
 *
 * 아래 핸들만 끄는데 폭이 우연히 형제와 4px 차이라고 폭까지 붙으면, 사용자가 건드리지 않은 변이
 * 움직인다. 그래서 `start` 와 비교해 그 축의 크기가 달라졌을 때만 후보를 찾는다.
 *
 * ## 움직이는 변을 지킨다
 *
 * 왼쪽 핸들을 끄는 중이면 오른쪽 변이 고정이다(RF `NodeResizer` 가 그렇게 준다). 폭을 맞출 때
 * 오른쪽 변을 밀면 고정된 변이 움직여 보인다 — 그래서 `start` 의 오른쪽 변과 지금 오른쪽 변이 같으면
 * 왼쪽 변(x)을 옮긴다. 판정을 원점 비교(`x !== start.x`)로 하지 않는 이유는, 왼쪽 핸들을 출발점
 * 근처로 되돌린 프레임에서 원점이 같아져 엉뚱한 변을 밀기 때문이다.
 *
 * ## 최소 크기 아래로는 붙지 않는다
 *
 * 커밋은 `clampSize` 로 최소 크기를 강제한다. 그보다 작은 형제 폭에 붙으면 화면은 붙었다고 하는데
 * 파일엔 다른 값이 적힌다 — 그런 후보는 처음부터 뺀다.
 *
 * 같은 거리의 후보가 둘이면 **작은 값**이 이긴다(결정론 — `bestSnap` 과 같은 이유).
 *
 * ## 붙을 형제가 없으면 격자다 (§4.1)
 *
 * 변의 자리가 아니라 **크기**를 간격의 배수로 맞춘다. auto 부모 안에서는 좌표가 무시되어 변을 맞출
 * 격자가 없는데 크기는 그대로 존중된다. 좌표가 격자 위에 있으면 두 방식의 결과가 같다.
 */
export function planResizeGuides(args: {
  rect: Rect;
  /** 리사이즈 시작 시점의 rect. 어느 축·어느 변이 움직이는지 판정한다. */
  start: Rect;
  siblings: readonly Rect[];
  /** flow 단위. 호출자가 화면 px ÷ zoom 으로 만든다. */
  threshold?: number;
  disabled?: boolean;
  /** 커밋 경로의 최소 크기(`minSizeOf`). 이보다 작은 값에는 붙지 않는다. */
  min?: { w: number; h: number };
  /** 격자 간격(§4.1). 없으면 격자에 붙이지 않는다 — 드래그와 같이 놓을 때만 준다. */
  step?: number;
  /** 지난 프레임의 `ResizeGuidePlan.held`. */
  held?: { w: number | null; h: number | null } | null;
}): ResizeGuidePlan {
  const { start, siblings, threshold = GUIDE_THRESHOLD, disabled = false, min = { w: 0, h: 0 }, step } = args;
  const rect = { ...args.rect };
  if (disabled || (siblings.length === 0 && step === undefined)) return { rect, sizes: [] };
  const sizes: SizeMatch[] = [];
  const held: { w: number | null; h: number | null } = { w: null, h: null };
  for (const dim of ["w", "h"] as const) {
    const size = rect[dim];
    if (Math.abs(size - start[dim]) < 0.5) continue; // 이 축은 안 건드렸다
    let best: number | null = null;
    for (const sib of siblings) {
      const v = sib[dim];
      if (v < min[dim]) continue;
      const dist = Math.abs(v - size);
      if (dist > threshold) continue;
      const bestDist = best === null ? Infinity : Math.abs(best - size);
      if (dist < bestDist || (dist === bestDist && v < best!)) best = v;
    }
    best = held[dim] = holdSnap(size, best, args.held?.[dim], threshold);
    const matched = best !== null;
    // 최소 크기는 커밋이 강제하는 값이다 — 격자로 내려가다 그 아래로 가면 화면과 파일이 갈린다.
    if (best === null && step !== undefined) best = Math.max(min[dim], snapToGrid(size, step, 0, start[dim]));
    if (best === null) continue;
    // 고정된 변이 어느 쪽인지 — 끝 변(우/하)이 출발점 그대로면 시작 변(좌/상)이 움직이는 중이다.
    const pos = dim === "w" ? "x" : "y";
    const endFixed = Math.abs(rect[pos] + size - (start[pos] + start[dim])) < 0.5;
    if (endFixed) rect[pos] = rect[pos] + size - best;
    rect[dim] = best;
    if (!matched) continue; // 격자에는 보여 줄 상대가 없다
    const value = best;
    sizes.push({ dim, value, rects: [rect, ...siblings.filter((s) => Math.abs(s[dim] - value) < 0.5)] });
  }
  // `rects[0]` 은 같은 객체를 가리킨다 — 두 축 모두 붙으면 둘 다 최종 rect 를 본다.
  return { rect, sizes, held };
}
