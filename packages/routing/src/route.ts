/**
 * 엣지 라우팅 — RouteFn 계약 구현 (packages/core/src/route-contract.ts).
 *
 * 핵심 원칙(export §1.2 / R29): 렌더러는 계산하지 않는다. svgPath 는 전적으로
 * `@xyflow/system` 의 `getSmoothStepPath`/`getBezierPath`/`getStraightPath` 가 생성해
 * React Flow 어댑터와 **문자 그대로 동일한** path d 를 보장한다(export D2).
 *
 * 부착 결정:
 *  - sideHint = "auto"  → 두 사각형 중심선-테두리 교점에 부착(floating), 변은 교점에서 판정.
 *  - sideHint = 지정 변  → 해당 변 중앙에 고정 부착.
 */
import { getSmoothStepPath, getBezierPath, getStraightPath, Position } from "@xyflow/system";
import type { RouteFn, RouteInput, RouteOutput, Side, Vec2, Rect, SideHint } from "@archflow/core";
import { borderIntersection, sideOfPoint, sideMidpoint } from "./geometry.js";
import { AVOID_MARGIN, exitBlocked, leavesCleanly, orthogonalAvoidPath, pathClear, pathCost } from "./avoid.js";

/** RF 와 동일한 모서리 라운딩. 프로토타입 FloatingEdge 와 일치(borderRadius: 14). */
export const BORDER_RADIUS = 14;

/** core Side → @xyflow Position. 두 열거의 문자값은 동일하나 타입 안전을 위해 명시 매핑. */
export const SIDE_TO_POSITION: Record<Side, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
};

interface Attachment {
  sourcePoint: Vec2;
  targetPoint: Vec2;
  sourceSide: Side;
  targetSide: Side;
}

/** 한쪽 엔드포인트의 부착점·부착변을 결정. auto 는 상대 사각형 중심을 향한 교점. */
function attachEndpoint(self: Rect, other: Rect, hint: SideHint): { point: Vec2; side: Side } {
  if (hint === "auto") {
    const point = borderIntersection(self, other);
    return { point, side: sideOfPoint(self, point) };
  }
  return { point: sideMidpoint(self, hint), side: hint };
}

/** 양 끝 부착 결정. auto 부착은 항상 상대 사각형의 **중심**을 기준으로 계산(RF 레시피와 동일). */
export function resolveAttachment(input: RouteInput): Attachment {
  const s = attachEndpoint(input.source, input.target, input.sourceSideHint);
  const t = attachEndpoint(input.target, input.source, input.targetSideHint);
  return {
    sourcePoint: s.point,
    targetPoint: t.point,
    sourceSide: s.side,
    targetSide: t.side,
  };
}

/**
 * getSmoothStepPath 가 만든 라운딩 path 에서 직교 폴리라인 꺾은점을 복원한다.
 * path 구성: `M<시작>` + (꺾임마다 `L<접근>Q<모서리> <이탈>`) + `L<끝>`.
 * 실제 모서리는 각 Q 의 제어점이며, 접근/이탈점은 라운딩 보조점이라 생략한다.
 * → [시작, 모서리1, …, 끝] 형태의 깨끗한 직교 꺾은선을 반환.
 */
export function polylineFromStepPath(path: string): Vec2[] {
  const cmds = path.match(/[MLQ][^MLQ]*/g);
  if (!cmds || cmds.length === 0) return [];

  const points: Vec2[] = [];
  const push = (p: Vec2): void => {
    const last = points[points.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) points.push(p);
  };

  const lastIndex = cmds.length - 1;
  for (let i = 0; i < cmds.length; i++) {
    const cmd = cmds[i];
    if (cmd === undefined) continue;
    const type = cmd[0];
    const nums = cmd.slice(1).match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    if (type === "M") {
      const [x, y] = nums;
      if (x !== undefined && y !== undefined) push({ x, y });
    } else if (type === "Q") {
      // Q cx cy ex ey — 제어점 (cx,cy) 가 직교 모서리
      const [cx, cy] = nums;
      if (cx !== undefined && cy !== undefined) push({ x: cx, y: cy });
    } else if (type === "L" && i === lastIndex) {
      // 마지막 L 만 종점. 중간 L 은 라운딩 접근점이라 생략.
      const [x, y] = nums;
      if (x !== undefined && y !== undefined) push({ x, y });
    }
  }
  return points;
}

const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
const DEFAULT_OFFSET = 20;

/**
 * 직교(orthogonal) 라우팅 — floating 부착 + getSmoothStepPath.
 * 폴리시(가까운 노드 지그재그 방지):
 *  1) 마주보는 변 + 수직축 정렬 → 곧은 직선(스무스스텝의 tight-gap 오버슈트 회피).
 *  2) 그 외 마주보는 전진 케이스 → offset 을 간격의 절반으로 clamp 해 역주행 방지.
 *  3) 나머지 → 기본 offset(RF getSmoothStepPath 와 동일 출력, R29).
 */
export const routeOrthogonal: RouteFn = (input: RouteInput): RouteOutput => {
  const { sourcePoint, targetPoint, sourceSide, targetSide } = resolveAttachment(input);
  const horiz = sourceSide === "left" || sourceSide === "right";
  const facing = OPPOSITE[sourceSide] === targetSide;
  const perpAligned = horiz ? sourcePoint.y === targetPoint.y : sourcePoint.x === targetPoint.x;

  // (1) 정면 정렬 → 곧은 직선. **조기 반환이 아니라 base 후보다** — 처음 회피를 붙일 때
  // 마지막 반환부에만 검사를 달았더니 이 분기가 그 앞에서 빠져나가 직선이 장애물을 정통으로
  // 관통했다(실측: internet→igw 가 두 변이 정렬돼 있어 sec-tools 를 그대로 뚫었다).
  let straightBase: RouteOutput | null = null;
  if (facing && perpAligned) {
    const [svgPath, labelX, labelY] = getStraightPath({
      sourceX: sourcePoint.x,
      sourceY: sourcePoint.y,
      targetX: targetPoint.x,
      targetY: targetPoint.y,
    });
    straightBase = { points: [sourcePoint, targetPoint], svgPath, sourceSide, targetSide, labelAnchor: { x: labelX, y: labelY } };
  }

  // (2) 마주보는 전진 케이스는 offset 을 간격 절반으로 제한(오버슈트 지그재그 방지)
  const gap = horiz ? Math.abs(targetPoint.x - sourcePoint.x) : Math.abs(targetPoint.y - sourcePoint.y);
  const offset = facing ? Math.max(0, Math.min(DEFAULT_OFFSET, gap / 2 - 1)) : DEFAULT_OFFSET;

  let base: RouteOutput;
  if (straightBase !== null) {
    base = straightBase;
  } else {
    const [svgPath, labelX, labelY] = getSmoothStepPath({
      sourceX: sourcePoint.x,
      sourceY: sourcePoint.y,
      sourcePosition: SIDE_TO_POSITION[sourceSide],
      targetX: targetPoint.x,
      targetY: targetPoint.y,
      targetPosition: SIDE_TO_POSITION[targetSide],
      borderRadius: Math.min(BORDER_RADIUS, offset),
      offset,
    });
    base = {
      points: polylineFromStepPath(svgPath),
      svgPath,
      sourceSide,
      targetSide,
      labelAnchor: { x: labelX, y: labelY },
    };
  }

  /**
   * 장애물 회피([[avoid]]) — 세 겹의 보수성으로 기존 동작을 보존한다:
   * 1) obstacles 미전달(생략/빈 배열) → 이 분기 자체가 없다. 기존과 **문자 그대로** 동일.
   * 2) smoothstep 경로가 이미 깨끗하면 그대로 쓴다 — 두 점 직결이 가능한 자리에서는
   *    기존 미학(짧은 offset 진출)이 회피 격자 경로보다 낫다.
   * 3) 회피가 경로를 못 찾으면(포위 등) 관통하는 기존 경로로 폴백한다 — 선이 사라지는 것이
   *    가장 나쁜 실패다(어디로든 이어져는 있어야 한다).
   */
  const obstacles = input.obstacles ?? [];
  if (obstacles.length === 0 || pathClear(base.points, obstacles)) return base;
  const avoided = avoidRoute(input, { sourcePoint, targetPoint, sourceSide, targetSide }, obstacles);
  if (avoided === null) return base;
  return {
    points: avoided.points,
    // 라운딩 반지름을 여백의 절반으로 제한한다 — 회피 경로는 장애물에서 [[AVOID_MARGIN]]
    // (진출점이 붙은 이웃은 반감돼 그 절반)만큼만 떨어져 있는데, 기본 반지름(14)의 곡선은
    // 현 중점이 꼭짓점에서 r·(1−√2/2)≈4px 안쪽이라 6px 통로에서 모서리를 스쳤다(실측).
    svgPath: roundedOrthogonalPath(avoided.points, AVOID_MARGIN / 2),
    sourceSide: avoided.sourceSide,
    targetSide: avoided.targetSide,
    labelAnchor: polylineMidpoint(avoided.points),
  };
};

const ALL_SIDES: readonly Side[] = ["top", "right", "bottom", "left"];

interface AvoidRoute {
  points: Vec2[];
  sourceSide: Side;
  targetSide: Side;
}

/**
 * 회피 경로. 먼저 양 끝 상자를 모른 채 찾고, 그 경로가 멀쩡하면 그대로 쓴다. 자기 상자의 테두리에 붙거나
 * 뚫으면([[leavesCleanly]]), 또는 남의 상자를 여전히 뚫으면(간격이 진출량보다 좁은 이웃은 탐색이
 * 포기한다) 양 끝 상자도 장애물로 넣어 다시 찾는다. 이때 auto 인 끝은 나머지 변도 시험해 가장 싼
 * 경로를 고른다 — 원래 변 바로 앞이 막힌 경우라 그 변을 고집하면 나가자마자 여러 번 꺾인다(실측:
 * 온보딩 문서 윗변 네 번 → 오른쪽 변 한 번).
 *
 * 변 시험을 **고장 난 경로에만** 하는 이유: 라우터는 다른 선을 보지 못한다. 멀쩡한 선까지 싼 변으로
 * 옮기면 여러 선이 변 가운데 한 점에 몰려 겹침·교차가 늘었다(실측: platform·devops 문서).
 */
function avoidRoute(input: RouteInput, at: Attachment, obstacles: readonly Rect[]): AvoidRoute | null {
  const attempt = (a: Attachment, rects: readonly Rect[], costLimit?: number): AvoidRoute | null => {
    const points = orthogonalAvoidPath({
      start: a.sourcePoint,
      startSide: a.sourceSide,
      end: a.targetPoint,
      endSide: a.targetSide,
      obstacles: rects,
      costLimit,
    });
    return points === null ? null : { points, sourceSide: a.sourceSide, targetSide: a.targetSide };
  };

  const plain = attempt(at, obstacles);
  if (plain === null) return null;
  const clear = (r: AvoidRoute): boolean => pathClear(r.points, obstacles);
  if (clear(plain) && leavesCleanly(plain.points, input.source, at.sourceSide, input.target, at.targetSide)) {
    return plain;
  }

  // 나갈 자리가 남의 상자 속인 변은 반드시 관통하므로 탐색하지 않는다. 원래 변을 맨 앞에 둔다.
  const ends = (self: Rect, hint: SideHint, side: Side, point: Vec2): { side: Side; point: Vec2 }[] => {
    const all = [{ side, point }];
    if (hint === "auto") {
      for (const s of ALL_SIDES) if (s !== side) all.push({ side: s, point: sideMidpoint(self, s) });
    }
    return all.filter((e) => !exitBlocked(e.point, e.side, obstacles));
  };
  const pairs: { at: Attachment; min: number }[] = [];
  for (const s of ends(input.source, input.sourceSideHint, at.sourceSide, at.sourcePoint)) {
    for (const t of ends(input.target, input.targetSideHint, at.targetSide, at.targetPoint)) {
      pairs.push({
        at: { sourcePoint: s.point, targetPoint: t.point, sourceSide: s.side, targetSide: t.side },
        min: Math.abs(s.point.x - t.point.x) + Math.abs(s.point.y - t.point.y),
      });
    }
  }
  // 가까운 조합부터 찾아 한도를 빨리 낮춘다. 정렬은 안정적이라 같은 거리면 원래 변이 먼저다.
  pairs.sort((a, b) => a.min - b.min);

  const withEnds = [...obstacles, input.source, input.target];
  let best: AvoidRoute | null = null;
  let bestCost = Infinity;
  for (const p of pairs) {
    if (p.min >= bestCost) break;
    const alt = attempt(p.at, withEnds, bestCost);
    if (alt === null || !clear(alt)) continue;
    const cost = pathCost(alt.points);
    if (cost < bestCost) {
      best = alt;
      bestCost = cost;
    }
  }
  if (best !== null) return best;
  // 어느 변으로도 깨끗한 길이 없다(다닥다닥 붙은 배치) — 자기 테두리를 스치는 선이 남의 상자를
  // 관통하는 폴백보다 낫다.
  return plain;
}

// ══════════════════════════════════════════════════════════════════
// waypoint 경유 라우팅 (R23)
// ══════════════════════════════════════════════════════════════════

/** 경유점을 겨냥한 부착 계산용 퇴화 사각형(중심=경유점). */
function aimRect(p: Vec2): Rect {
  return { x: p.x, y: p.y, w: 0, h: 0 };
}

/** 연속 중복점 제거. */
function dedupe(points: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) out.push(p);
  }
  return out;
}

/** 폴리라인의 길이 기준 중앙점 — waypoint 경로의 labelAnchor. */
export function polylineMidpoint(points: readonly Vec2[]): Vec2 | undefined {
  if (points.length === 0) return undefined;
  if (points.length === 1) return points[0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  }
  let acc = 0;
  const half = total / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (acc + seg >= half && seg > 0) {
      const t = (half - acc) / seg;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    acc += seg;
  }
  return points[points.length - 1];
}

/**
 * 직교 폴리라인 → 라운딩 svgPath. getSmoothStepPath 와 같은 구성
 * (`L<접근> Q<모서리> <이탈>`)이라 polylineFromStepPath 로 왕복 가능하다.
 */
export function roundedOrthogonalPath(points: readonly Vec2[], radius: number): string {
  if (points.length === 0) return "";
  const first = points[0]!;
  let d = `M${first.x} ${first.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!;
    const c = points[i]!;
    const next = points[i + 1]!;
    const dIn = Math.hypot(c.x - prev.x, c.y - prev.y);
    const dOut = Math.hypot(next.x - c.x, next.y - c.y);
    const r = Math.min(radius, dIn / 2, dOut / 2);
    if (r < 0.5) {
      d += `L${c.x} ${c.y}`;
      continue;
    }
    const inUx = (c.x - prev.x) / dIn;
    const inUy = (c.y - prev.y) / dIn;
    const outUx = (next.x - c.x) / dOut;
    const outUy = (next.y - c.y) / dOut;
    const approach = { x: c.x - inUx * r, y: c.y - inUy * r };
    const leave = { x: c.x + outUx * r, y: c.y + outUy * r };
    d += `L${approach.x} ${approach.y}Q${c.x} ${c.y} ${leave.x} ${leave.y}`;
  }
  const last = points[points.length - 1]!;
  d += `L${last.x} ${last.y}`;
  return d;
}

/**
 * 경유점을 직교 유지하며 순서대로 통과하는 폴리라인을 만든다.
 * - 출발: sourceSide 에 수직인 축으로 먼저 진행(노드에서 곧게 이탈).
 * - 중간: 축이 안 맞으면 직전 진행축 우선으로 L자 엘보 삽입.
 * - 도착: targetSide 에 수직인 축으로 마지막 세그먼트가 들어가도록 엘보 결정.
 */
export function orthogonalPolyline(
  sourcePoint: Vec2,
  targetPoint: Vec2,
  waypoints: readonly Vec2[],
  sourceSide: Side,
  targetSide: Side,
): Vec2[] {
  const anchors: Vec2[] = [sourcePoint, ...waypoints, targetPoint];
  const pts: Vec2[] = [sourcePoint];
  let axis: "h" | "v" = sourceSide === "left" || sourceSide === "right" ? "h" : "v";

  for (let i = 1; i < anchors.length; i++) {
    const cur = pts[pts.length - 1]!;
    const next = anchors[i]!;
    const isLast = i === anchors.length - 1;

    if (cur.x === next.x) {
      pts.push(next);
      axis = "v";
      continue;
    }
    if (cur.y === next.y) {
      pts.push(next);
      axis = "h";
      continue;
    }

    // 마지막 접근은 targetSide 에 수직으로 들어가야 화살표가 변에 곧게 닿는다.
    const preferH = isLast ? targetSide === "top" || targetSide === "bottom" : axis === "h";
    // preferH: 수평 먼저(모서리 = next.x, cur.y) → 이후 수직 진입.
    const corner: Vec2 = preferH ? { x: next.x, y: cur.y } : { x: cur.x, y: next.y };
    pts.push(corner, next);
    axis = preferH ? "v" : "h";
  }
  return dedupe(pts);
}

/** waypoint 경유 직교 라우팅. */
function routeOrthogonalVia(input: RouteInput, waypoints: readonly Vec2[]): RouteOutput {
  const first = waypoints[0]!;
  const last = waypoints[waypoints.length - 1]!;
  const s = attachEndpoint(input.source, aimRect(first), input.sourceSideHint);
  const t = attachEndpoint(input.target, aimRect(last), input.targetSideHint);
  const points = orthogonalPolyline(s.point, t.point, waypoints, s.side, t.side);
  const svgPath = roundedOrthogonalPath(points, BORDER_RADIUS);
  const out: RouteOutput = { points, svgPath, sourceSide: s.side, targetSide: t.side };
  const anchor = polylineMidpoint(points);
  if (anchor) out.labelAnchor = anchor;
  return out;
}

/** waypoint 경유 직선 라우팅 — 모든 점을 그대로 잇는 폴리라인. */
function routeStraightVia(input: RouteInput, waypoints: readonly Vec2[]): RouteOutput {
  const first = waypoints[0]!;
  const last = waypoints[waypoints.length - 1]!;
  const s = attachEndpoint(input.source, aimRect(first), input.sourceSideHint);
  const t = attachEndpoint(input.target, aimRect(last), input.targetSideHint);
  const points = dedupe([s.point, ...waypoints, t.point]);
  const svgPath = points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
  const out: RouteOutput = { points, svgPath, sourceSide: s.side, targetSide: t.side };
  const anchor = polylineMidpoint(points);
  if (anchor) out.labelAnchor = anchor;
  return out;
}

/** 직선(straight) 라우팅 — 부착점 2점을 그대로 잇는다. */
export const routeStraight: RouteFn = (input: RouteInput): RouteOutput => {
  const { sourcePoint, targetPoint, sourceSide, targetSide } = resolveAttachment(input);
  const [svgPath, labelX, labelY] = getStraightPath({
    sourceX: sourcePoint.x,
    sourceY: sourcePoint.y,
    targetX: targetPoint.x,
    targetY: targetPoint.y,
  });
  return {
    points: [sourcePoint, targetPoint],
    svgPath,
    sourceSide,
    targetSide,
    labelAnchor: { x: labelX, y: labelY },
  };
};

/** 베지어(bezier) 라우팅 — getBezierPath. 폴리라인은 부착점 2점으로 근사. */
export const routeBezier: RouteFn = (input: RouteInput): RouteOutput => {
  const { sourcePoint, targetPoint, sourceSide, targetSide } = resolveAttachment(input);
  const [svgPath, labelX, labelY] = getBezierPath({
    sourceX: sourcePoint.x,
    sourceY: sourcePoint.y,
    sourcePosition: SIDE_TO_POSITION[sourceSide],
    targetX: targetPoint.x,
    targetY: targetPoint.y,
    targetPosition: SIDE_TO_POSITION[targetSide],
  });
  return {
    points: [sourcePoint, targetPoint],
    svgPath,
    sourceSide,
    targetSide,
    labelAnchor: { x: labelX, y: labelY },
  };
};

/** routing 모드로 분기하는 진입점. waypoint 는 orthogonal/straight 만 소비(bezier 는 무시, R23). */
export const route: RouteFn = (input: RouteInput): RouteOutput => {
  const wps = input.waypoints ?? [];
  switch (input.routing) {
    case "straight":
      return wps.length > 0 ? routeStraightVia(input, wps) : routeStraight(input);
    case "bezier":
      return routeBezier(input);
    case "orthogonal":
    default:
      return wps.length > 0 ? routeOrthogonalVia(input, wps) : routeOrthogonal(input);
  }
};
