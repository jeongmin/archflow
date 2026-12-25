/**
 * 순수 정규화 헬퍼 — 단축표기 전개. DOM/React 무의존. WP0 단위테스트 대상.
 */
import type { Dash, Padding, Vec2, EdgeId, NodeId } from "./types.js";
import { ID_RE } from "./constants.js";

export function isValidId(id: string): boolean {
  return ID_RE.test(id);
}

/** [R26] 엣지 id 파생: `${from}->${to}~${n}` */
/**
 * 부모의 레이아웃이 자식 `position` 을 **무시하는가**(= 자동 배치인가).
 *
 * W303("row 레이아웃 자식의 position 은 무시됩니다")이 가리키는 그 판정이고, 같은 술어를 네 곳이
 * 필요로 했다: 진단(validate), 리사이즈 커밋(studio Canvas), 인스펙터 배치 표시, 팔레트 생성.
 * 네 곳이 **두 가지 표기**로 갈려 있었다 — 열거(`=== "row" || "column" || "grid"`)와 여집합
 * (`!== "free"`). 문서 포맷 계약이라 여기 둔다.
 *
 * 여집합이 맞는 표기다: 엔진이 `mode === "free" ? placeFree : placeManual` 로 갈라서
 * (`packages/layout` ) **"free 가 아니면 자동 배치"** 가 실제 규칙이다. 열거 쪽은 오타 mode
 * (`"rows"`)를 "자동 아님" 으로 봐서, 엔진은 좌표를 무시하는데 진단은 침묵했다.
 *
 * `mode` 를 `string` 으로 받는 이유: `validate` 는 **검증 전** 원시 값을 들고 이 판정을 한다.
 */
export function ignoresChildPosition(mode: string | undefined): boolean {
  return mode !== undefined && mode !== "free";
}

/**
 * 이 노드의 자리를 **레이아웃이 정하나**(자동) 아니면 문서가 정하나(고정)? (백로그 #65 · W308)
 *
 * 자동인 경우 둘:
 * 1. 부모가 auto 배치다(`row`/`column`/`grid`) — 자식 `position` 은 아예 무시된다(W303).
 * 2. `position` 이 없다 — free 부모라도 ELK 가 놓는다(`placeFree`).
 *
 * **왜 이 술어가 core 에 있어야 하나**: 같은 판정을 두 층이 쓴다. `validate` 는 W308 경고를 내고
 * `scene` 은 그 엣지의 waypoints 를 **실제로 무시한다**(01-schema §450 의 `"waypoints 무시됨"`).
 * 두 벌이면 경고와 동작이 갈리고, 그때 경고 문구가 거짓이 된다 — 그것이 이 항목을 시작한 상태였다
 * (스펙은 둘을 짝으로 정의했는데 구현은 둘 다 없었고, ADR 0002 는 무시가 **되고 있다**고 적어 뒀다).
 *
 * `mode` 를 `string` 으로 받는 이유는 `ignoresChildPosition` 과 같다 — `validate` 는 검증 전 원시
 * 값으로 이 판정을 한다.
 */
export function isLayoutPlaced(hasOwnPosition: boolean, parentLayoutMode: string | undefined): boolean {
  return ignoresChildPosition(parentLayoutMode) || !hasOwnPosition;
}

export function deriveEdgeId(from: NodeId, to: NodeId, n: number): EdgeId {
  return `${from}->${to}~${n}`;
}

/** named → SVG dasharray. solid→"", dashed→"6 5", dotted→"2 4". 그 외 원문 유지 */
export function normalizeDash(dash: Dash | undefined): string {
  switch (dash) {
    case undefined:
    case "solid":
      return "";
    case "dashed":
      return "6 5";
    case "dotted":
      return "2 4";
    default:
      return dash;
  }
}

/** TagsVal(string|string[]|undefined) → string[] */
export function normalizeTags(v: string | string[] | undefined): string[] {
  if (v == null) return [];
  return Array.isArray(v) ? v.slice() : [v];
}

/** Padding(number|{t,r,b,l}|부분) → 4방향 확정 */
/**
 * 문서 표기 padding → 내부 `{t,r,b,l}`.
 *
 * 문서 키는 `top/right/bottom/left`(01-schema §2 + 스키마 `$defs.padding`), 내부 계산은 `{t,r,b,l}`
 * (02-boxmodel content-box). **부분 지정된 방향은 `fallback` 으로 채운다** — 스펙이 "부분 지정 가능"
 * 이라 명시한다. `fallback` 자체가 객체일 수 있어(문서 `defaults.layout.padding`) 재귀로 접는다.
 */
export function normalizePadding(
  p: Padding | undefined,
  fallback: Padding = 16,
): { t: number; r: number; b: number; l: number } {
  const fb =
    typeof fallback === "number"
      ? { t: fallback, r: fallback, b: fallback, l: fallback }
      : normalizePadding(fallback, 16);
  if (p == null) return fb;
  if (typeof p === "number") return { t: p, r: p, b: p, l: p };
  return { t: p.top ?? fb.t, r: p.right ?? fb.r, b: p.bottom ?? fb.b, l: p.left ?? fb.l };
}

/** Vec2 튜플/객체 → 객체 */
export function normalizeVec2(v: Vec2 | [number, number] | undefined): Vec2 | undefined {
  if (v == null) return undefined;
  return Array.isArray(v) ? { x: v[0], y: v[1] } : v;
}

/** Size "auto"|{w,h}|[w,h] → {w,h}|undefined(=auto) */
export function normalizeSize(
  v: "auto" | { w: number; h: number } | [number, number] | undefined,
): { w: number; h: number } | undefined {
  if (v == null || v === "auto") return undefined;
  return Array.isArray(v) ? { w: v[0], h: v[1] } : v;
}

/** Levenshtein 거리 (did-you-mean 용) */
export function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  let cur = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n]!;
}

/** 후보 중 거리 ≤ maxDist 인 것을 가까운 순으로 (E102/E201 제안) */
export function suggest(target: string, candidates: string[], maxDist = 2): string[] {
  return candidates
    .map((c) => ({ c, d: levenshtein(target, c) }))
    .filter((x) => x.d <= maxDist)
    .sort((a, b) => a.d - b.d)
    .map((x) => x.c);
}
