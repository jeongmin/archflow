/**
 * 장애물 회피 직교 라우팅 — 순수 기하(렌더러·모델 무지).
 *
 * ## 왜 여기 있나
 *
 * v1 라우팅(route.ts)은 출발·도착 사각형 **둘만** 알았다. `getSmoothStepPath` 는 두 점을 최소
 * 꺾임으로 이을 뿐 중간에 무엇이 있는지 모르므로, 노드가 많은 문서에서 선이 남의 박스를
 * 가로질렀다(실측: AWS 개발환경 문서에서 엣지 18개 중 9개가 관통, 합계 25건). ELK 위임은
 * 스파이크로 기각됐다 — `fixed` 는 라우팅을 계산하지 않고(sections 0 에러), INTERACTIVE 는
 * 좌표를 힌트로만 쓰고 재배치하며(R37 위반), INCLUDE_CHILDREN 은 스코프 실행과 비호환.
 *
 * ## 접근 — 부풀린 경계 좌표 그리드 + A*
 *
 * 장애물을 [[AVOID_MARGIN]] 만큼 부풀리고, 그 경계 x/y 좌표(+양 끝 진출점)로 성긴 격자를
 * 만들어 A* 로 찾는다. 비용 = 맨해튼 거리 + 꺾임당 [[BEND_PENALTY]] — 최단이 아니라
 * **가장 덜 꺾이는** 경로가 목표다(같은 길이면 직선이 미관·가독 둘 다 이긴다).
 *
 * 격자가 성긴 이유: 흥미로운 좌표는 장애물 경계뿐이다. 장애물 N 개면 좌표 후보가 축당
 * ≤ 2N+2 개라 상태 공간이 O(N²)·간선 O(N²) 수준 — 문서 규모(노드 수십)에서 1ms 급이다.
 */
import type { Rect, Vec2, Side } from "@archflow/core";

/** 장애물에서 선을 띄우는 여백. 부착점 진출량과 같은 값을 쓴다(경로가 박스에 붙지 않게). */
export const AVOID_MARGIN = 12;

/**
 * 꺾임 하나의 가산 비용(px 환산). 우회가 이 값 × 꺾임 수만큼 길어도 덜 꺾인 쪽을 고른다.
 * 너무 크면 장애물을 크게 도는 경로가 이기고, 너무 작으면 계단이 된다 — 노드 한 칸(≈160px)의
 * 반의반이면 "한 박스 폭 안에서는 꺾지 않는다" 정도의 취향이 된다.
 */
export const BEND_PENALTY = 40;

/** 직교 폴리라인의 비용 — 탐색과 같은 잣대(길이 + 꺾임당 [[BEND_PENALTY]]). */
export function pathCost(points: readonly Vec2[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.abs(points[i]!.x - points[i - 1]!.x) + Math.abs(points[i]!.y - points[i - 1]!.y);
  }
  return len + Math.max(0, points.length - 2) * BEND_PENALTY;
}

/** r 을 사방 m 만큼 부풀린 사각형. */
export function inflate(r: Rect, m: number): Rect {
  return { x: r.x - m, y: r.y - m, w: r.w + m * 2, h: r.h + m * 2 };
}

/** p 가 r 의 **열린 내부**에 있는가(경계 위는 밖으로 판정 — 스침 허용). */
function insideOpen(r: Rect, p: Vec2, eps = 1e-6): boolean {
  return p.x > r.x + eps && p.x < r.x + r.w - eps && p.y > r.y + eps && p.y < r.y + r.h - eps;
}

/**
 * 축 평행 세그먼트 a→b 가 r 의 열린 내부를 지나는가. 경계를 따라 스치는 것은 관통이 아니다 —
 * 부풀린 장애물의 경계가 곧 이동 통로라, 경계 스침을 막으면 통로가 사라진다.
 */
export function segmentHitsRect(a: Vec2, b: Vec2, r: Rect, eps = 1e-6): boolean {
  if (a.x === b.x) {
    if (a.x <= r.x + eps || a.x >= r.x + r.w - eps) return false;
    const lo = Math.min(a.y, b.y);
    const hi = Math.max(a.y, b.y);
    return lo < r.y + r.h - eps && hi > r.y + eps;
  }
  if (a.y === b.y) {
    if (a.y <= r.y + eps || a.y >= r.y + r.h - eps) return false;
    const lo = Math.min(a.x, b.x);
    const hi = Math.max(a.x, b.x);
    return lo < r.x + r.w - eps && hi > r.x + eps;
  }
  // 비직교 세그먼트(직선 모드 폴백 검사용) — 균등 샘플링 근사.
  for (let t = 1; t < 16; t++) {
    const p = { x: a.x + ((b.x - a.x) * t) / 16, y: a.y + ((b.y - a.y) * t) / 16 };
    if (insideOpen(r, p, eps)) return true;
  }
  return false;
}

/** 폴리라인이 장애물(원본 rect, 부풀리지 않음)을 하나도 관통하지 않는가. */
export function pathClear(points: readonly Vec2[], obstacles: readonly Rect[]): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    for (const r of obstacles) if (segmentHitsRect(a, b, r)) return false;
  }
  return true;
}

/** 변의 바깥 법선 방향 단위 벡터. */
const OUTWARD: Record<Side, Vec2> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/**
 * 경로가 양 끝 **자기 상자**를 깨끗이 떠나고 들어가는가. 탐색은 자기 상자를 모르므로 진출점에서 상자
 * 쪽으로 되돌아가는 이동을 공짜(같은 축이라 꺾임 0)로 고를 수 있고, 되돌아온 구간은 collinear 병합에
 * 지워져 테두리를 따라 흐르거나 상자를 뚫는 선만 남는다(실측: 업무 문서 두 개).
 *
 * 첫·마지막 구간은 변의 바깥 법선 방향이어야 하고, 나머지 구간은 자기 상자에 닿지 않아야 한다.
 */
export function leavesCleanly(
  points: readonly Vec2[],
  source: Rect,
  sourceSide: Side,
  target: Rect,
  targetSide: Side,
): boolean {
  const n = points.length;
  if (n < 2) return true;
  const outward = (from: Vec2, to: Vec2, side: Side): boolean => {
    const o = OUTWARD[side];
    return (to.x - from.x) * o.x + (to.y - from.y) * o.y > 0;
  };
  if (!outward(points[0]!, points[1]!, sourceSide)) return false;
  if (!outward(points[n - 1]!, points[n - 2]!, targetSide)) return false;
  // 1px 부풀려 테두리에 붙어 흐르는 구간도 닿은 것으로 본다.
  const s = inflate(source, 1);
  const t = inflate(target, 1);
  for (let i = 1; i < n; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (i > 1 && segmentHitsRect(a, b, s)) return false;
    if (i < n - 1 && segmentHitsRect(a, b, t)) return false;
  }
  return true;
}

interface AvoidInput {
  /** 출발 부착점(노드 테두리 위)과 그 변. */
  start: Vec2;
  startSide: Side;
  /** 도착 부착점과 그 변. */
  end: Vec2;
  endSide: Side;
  /** 피할 사각형(절대좌표, 부풀리기 전). 양 끝 상자를 넣을지는 호출자가 정한다([[leavesCleanly]]). */
  obstacles: readonly Rect[];
  /** [[pathCost]] 가 이 값 이상인 경로는 찾지 않는다(null). 더 싼 후보만 필요할 때 탐색을 일찍 끊는다. */
  costLimit?: number;
}

/** 변의 부착점에서 [[AVOID_MARGIN]] 나간 진출점. */
export function exitPoint(p: Vec2, side: Side): Vec2 {
  const o = OUTWARD[side];
  return { x: p.x + o.x * AVOID_MARGIN, y: p.y + o.y * AVOID_MARGIN };
}

/** 진출점이 어느 장애물 속인가 — 그 변으로 나가면 반드시 그 상자를 관통한다. */
export function exitBlocked(p: Vec2, side: Side, obstacles: readonly Rect[]): boolean {
  const e = exitPoint(p, side);
  return obstacles.some((r) => insideOpen(r, e));
}

/**
 * 장애물을 피하는 직교 폴리라인. 시작·끝 부착점을 포함해 반환하고, 찾지 못하면 null.
 *
 * 시작은 startSide 의 법선으로 [[AVOID_MARGIN]] 진출한 뒤 시작하고, 끝은 같은 진입점으로
 * 들어온다 — 첫·마지막 세그먼트가 항상 부착 변과 수직이라 화살표가 박스를 정면으로 만난다
 * (getSmoothStepPath 의 offset 진출과 같은 관례).
 */
export function orthogonalAvoidPath(input: AvoidInput): Vec2[] | null {
  const { start, startSide, end, endSide } = input;

  const sOut = OUTWARD[startSide];
  const eOut = OUTWARD[endSide];
  const sPrime = exitPoint(start, startSide);
  const ePrime = exitPoint(end, endSide);
  // 탐색 비용은 진출점 사이만 센다 — 양 끝 진출 구간을 뺀 한도와 비교한다.
  const limit = (input.costLimit ?? Infinity) - AVOID_MARGIN * 2;

  /**
   * 진출점을 삼키는 장애물은 **그 장애물만 부풀림을 반감**해 삼키지 않을 때까지 줄인다.
   * 다닥다닥 붙은 row(자식 간격 20 < 2×여백 24)에서 도착점 옆 형제가 이 경우다 — 처음엔
   * 그런 장애물을 통째로 뺐는데, 그러면 선이 그 형제를 정면으로 관통했다(실측: AWS 문서
   * 잔여 관통 6건 중 5건이 전부 이 패턴). 반감 루프는 최대 5회로 유한하고, 그래도 삼키면
   * 진출점이 원본 rect 안이라는 뜻이라(부착 자체가 병리) 그때만 뺀다.
   */
  const rects: Rect[] = [];
  for (const r of input.obstacles) {
    let m = AVOID_MARGIN;
    let g = inflate(r, m);
    while (m > 0.5 && (insideOpen(g, sPrime) || insideOpen(g, ePrime))) {
      m /= 2;
      g = inflate(r, m);
    }
    if (insideOpen(g, sPrime) || insideOpen(g, ePrime)) continue;
    rects.push(g);
  }

  // ── 좌표 후보: 장애물 경계 + 양 진출점 ──
  const xsSet = new Set<number>([sPrime.x, ePrime.x]);
  const ysSet = new Set<number>([sPrime.y, ePrime.y]);
  for (const r of rects) {
    xsSet.add(r.x);
    xsSet.add(r.x + r.w);
    ysSet.add(r.y);
    ysSet.add(r.y + r.h);
  }
  const xs = [...xsSet].sort((a, b) => a - b);
  const ys = [...ysSet].sort((a, b) => a - b);
  const xi = new Map(xs.map((v, i) => [v, i]));
  const yi = new Map(ys.map((v, i) => [v, i]));

  const W = xs.length;
  const H = ys.length;
  const idOf = (ix: number, iy: number): number => iy * W + ix;
  /**
   * 격자점이 장애물 내부인가 — **정확성에는 중복**이다(내부 점에 닿는 모든 세그먼트는 내부를
   * 지나므로 segClear 가 어차피 막는다 — mutant 스윕에서 이 검사를 꺼도 성질 테스트가 전부
   * 통과함을 확인했다). 유지하는 이유는 성능뿐이다: 내부 점을 상태 공간에서 미리 빼면 그 점의
   * 4방향 세그먼트 검사(각각 O(장애물 수))가 통째로 사라진다.
   */
  const blocked = (ix: number, iy: number): boolean => {
    const p = { x: xs[ix]!, y: ys[iy]! };
    for (const r of rects) if (insideOpen(r, p)) return true;
    return false;
  };
  const segClear = (ax: number, ay: number, bx: number, by: number): boolean => {
    const a = { x: xs[ax]!, y: ys[ay]! };
    const b = { x: xs[bx]!, y: ys[by]! };
    for (const r of rects) if (segmentHitsRect(a, b, r)) return false;
    return true;
  };

  const sIx = xi.get(sPrime.x)!;
  const sIy = yi.get(sPrime.y)!;
  const eIx = xi.get(ePrime.x)!;
  const eIy = yi.get(ePrime.y)!;
  // 진출점 자체는 위의 반감 루프가 모든 장애물 밖임을 보장한다 — 여기서 blocked 검사는
  // 도달 불가한 방어라 두지 않는다(관측 불가 코드).

  // ── A* — 상태 = (격자점, 마지막 이동 축). 꺾임 = 축 전환. ──
  // 시작 축 = 진출 법선의 축(첫 이동이 그 축을 벗어나면 꺾임 1). 도착은 진입 법선의 축으로
  // 끝나야 한다(ePrime→end 세그먼트가 그 축이므로, 다른 축으로 도착하면 거기서 한 번 더 꺾인다
  // — 그 꺾임도 비용에 넣어 공정하게 비교한다).
  const AXIS_X = 0;
  const AXIS_Y = 1;
  const sAxis = sOut.x !== 0 ? AXIS_X : AXIS_Y;
  const eAxis = eOut.x !== 0 ? AXIS_X : AXIS_Y;

  const stateId = (node: number, axis: number): number => node * 2 + axis;
  const g = new Map<number, number>();
  const cameFrom = new Map<number, number>();
  const h = (ix: number, iy: number): number => Math.abs(xs[ix]! - ePrime.x) + Math.abs(ys[iy]! - ePrime.y);

  // 이진 힙 없이 배열 우선순위 큐 — 상태 수가 O(N²)·간선 O(N²) 수준이라 충분하다.
  const open: { st: number; f: number }[] = [];
  const push = (st: number, f: number): void => {
    open.push({ st, f });
  };
  const popMin = (): number | null => {
    let best = -1;
    for (let i = 0; i < open.length; i++) {
      if (best === -1 || open[i]!.f < open[best]!.f) best = i;
    }
    if (best === -1) return null;
    const { st } = open[best]!;
    open[best] = open[open.length - 1]!;
    open.pop();
    return st;
  };

  const startState = stateId(idOf(sIx, sIy), sAxis);
  g.set(startState, 0);
  push(startState, h(sIx, sIy));

  const goalState = stateId(idOf(eIx, eIy), eAxis);
  const closed = new Set<number>();

  while (open.length > 0) {
    const cur = popMin();
    if (cur === null) break;
    if (closed.has(cur)) continue;
    closed.add(cur);
    if (cur === goalState) break;

    const node = Math.floor(cur / 2);
    const axis = cur % 2;
    const ix = node % W;
    const iy = Math.floor(node / W);
    const gCur = g.get(cur)!;

    // 4방향 인접 후보로 한 칸(다음 후보 좌표까지) 이동.
    const steps: [number, number, number][] = [
      [ix + 1, iy, AXIS_X],
      [ix - 1, iy, AXIS_X],
      [ix, iy + 1, AXIS_Y],
      [ix, iy - 1, AXIS_Y],
    ];
    for (const [nx, ny, moveAxis] of steps) {
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const dist = Math.abs(xs[nx]! - xs[ix]!) + Math.abs(ys[ny]! - ys[iy]!);
      const bend = moveAxis === axis ? 0 : BEND_PENALTY;
      const nState = stateId(idOf(nx, ny), moveAxis);
      const nG = gCur + dist + bend;
      if (nG + h(nx, ny) >= limit) continue;
      const prev = g.get(nState);
      if (prev !== undefined && prev <= nG) continue;
      // 장애물 검사(각각 O(장애물 수))는 값싼 비용 검사를 통과한 이동에만 한다.
      if (blocked(nx, ny) || !segClear(ix, iy, nx, ny)) continue;
      g.set(nState, nG);
      cameFrom.set(nState, cur);
      push(nState, nG + h(nx, ny));
    }
  }

  if (!g.has(goalState)) return null;

  // 경로 복원 → 절대좌표 → collinear 병합.
  const rev: Vec2[] = [];
  for (let st: number | undefined = goalState; st !== undefined; st = cameFrom.get(st)) {
    const node = Math.floor(st / 2);
    const ix = node % W;
    const iy = Math.floor(node / W);
    const p = { x: xs[ix]!, y: ys[iy]! };
    const last = rev[rev.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) rev.push(p);
  }
  rev.reverse();

  const full: Vec2[] = [start, ...rev, end];
  const out: Vec2[] = [];
  for (const p of full) {
    const a = out[out.length - 2];
    const b = out[out.length - 1];
    if (b && b.x === p.x && b.y === p.y) continue; // 중복점
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) {
      out[out.length - 1] = p; // collinear — 중간점 흡수
      continue;
    }
    out.push(p);
  }
  return out;
}
