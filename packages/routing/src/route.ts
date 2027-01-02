/**
 * Edge routing: implements the RouteFn contract (packages/core/src/route-contract.ts).
 *
 * Core principle (export §1.2 / R29): renderers do not calculate. svgPath is generated entirely by
 * `getSmoothStepPath`/`getBezierPath`/`getStraightPath` of `@xyflow/system`, which guarantees a path
 * d **literally identical** to the React Flow adapter's (export D2).
 *
 * Attachment decision:
 *  - sideHint = "auto" → attaches at the intersection of the center line with the border of the two
 *    rectangles (floating); the side is determined from the intersection.
 *  - sideHint = a side → attached fixed at the middle of that side.
 */
import { getSmoothStepPath, getBezierPath, getStraightPath, Position } from "@xyflow/system";
import { polylineMidpoint, roundedOrthogonalPath } from "@archflow/core";
import type { RouteFn, RouteInput, RouteOutput, Side, Vec2, Rect, SideHint } from "@archflow/core";
import { borderIntersection, sideOfPoint, sideMidpoint } from "./geometry.js";
import { AVOID_MARGIN, exitBlocked, leavesCleanly, orthogonalAvoidPath, pathClear, pathCost } from "./avoid.js";

/** Same corner rounding as RF. Matches the prototype FloatingEdge (borderRadius: 14). */
export const BORDER_RADIUS = 14;

/** core Side → @xyflow Position. Same string values, but mapped explicitly for type safety. */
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

/** Decides one endpoint's attach point and side. auto: intersection toward the other rect's center. */
function attachEndpoint(self: Rect, other: Rect, hint: SideHint): { point: Vec2; side: Side } {
  if (hint === "auto") {
    const point = borderIntersection(self, other);
    return { point, side: sideOfPoint(self, point) };
  }
  return { point: sideMidpoint(self, hint), side: hint };
}

/** Decides both attachments. auto is always computed from the other rect's **center** (RF recipe). */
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
 * Recovers the orthogonal polyline bend points from the rounded path made by getSmoothStepPath.
 * Path layout: `M<start>` + (per bend `L<approach>Q<corner> <departure>`) + `L<end>`.
 * The actual corners are the control points of each Q; approach and departure points are rounding
 * helpers and are omitted. → Returns a clean orthogonal polyline [start, corner1, …, end].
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
      // Q cx cy ex ey: the control point (cx,cy) is the orthogonal corner
      const [cx, cy] = nums;
      if (cx !== undefined && cy !== undefined) push({ x: cx, y: cy });
    } else if (type === "L" && i === lastIndex) {
      // Only the last L is the end point. Middle L's are rounding approach points and are skipped.
      const [x, y] = nums;
      if (x !== undefined && y !== undefined) push({ x, y });
    }
  }
  return points;
}

const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
const DEFAULT_OFFSET = 20;

/**
 * Orthogonal routing: floating attachment + getSmoothStepPath.
 * Polish (avoids zigzags between close nodes):
 *  1) facing sides + aligned on the perpendicular axis → a straight line (avoids smoothstep's
 *     tight-gap overshoot).
 *  2) other facing forward cases → clamp offset to half the gap to prevent backtracking.
 *  3) everything else → default offset (same output as RF getSmoothStepPath, R29).
 */
export const routeOrthogonal: RouteFn = (input: RouteInput): RouteOutput => {
  const { sourcePoint, targetPoint, sourceSide, targetSide } = resolveAttachment(input);
  const horiz = sourceSide === "left" || sourceSide === "right";
  const facing = OPPOSITE[sourceSide] === targetSide;
  const perpAligned = horiz ? sourcePoint.y === targetPoint.y : sourcePoint.x === targetPoint.x;

  // (1) Head-on alignment → straight line. **A base candidate, not an early return**: when avoidance
  // was first added, only the final return had the check, so this branch exited before it and the
  // straight line ran right through an obstacle (measured: internet→igw had two aligned sides and
  // pierced sec-tools).
  let straightBase: RouteOutput | null = null;
  if (facing && perpAligned) {
    const [svgPath, labelX, labelY] = getStraightPath({
      sourceX: sourcePoint.x,
      sourceY: sourcePoint.y,
      targetX: targetPoint.x,
      targetY: targetPoint.y,
    });
    straightBase = {
      points: [sourcePoint, targetPoint],
      svgPath,
      sourceSide,
      targetSide,
      labelAnchor: { x: labelX, y: labelY },
      cornerRadius: BORDER_RADIUS,
    };
  }

  // (2) Facing forward cases limit offset to half the gap (prevents overshoot zigzags)
  const gap = horiz ? Math.abs(targetPoint.x - sourcePoint.x) : Math.abs(targetPoint.y - sourcePoint.y);
  const offset = facing ? Math.max(0, Math.min(DEFAULT_OFFSET, gap / 2 - 1)) : DEFAULT_OFFSET;

  const cornerRadius = Math.min(BORDER_RADIUS, offset);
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
      borderRadius: cornerRadius,
      offset,
    });
    base = {
      points: polylineFromStepPath(svgPath),
      svgPath,
      sourceSide,
      targetSide,
      labelAnchor: { x: labelX, y: labelY },
      cornerRadius,
    };
  }

  /**
   * Obstacle avoidance ([[avoid]]): preserves existing behavior with three layers of conservatism:
   * 1) obstacles not passed (omitted/empty array) → this branch does not exist. **Literally**
   *    identical to before.
   * 2) If the smoothstep path is already clean, it is used as is: where a direct two-point connection
   *    works, the existing look (short offset exit) beats the avoidance grid path.
   * 3) If avoidance finds no path (enclosure etc.), fall back to the existing path that runs through:
   *    a vanishing line is the worst failure (it must stay connected somehow).
   */
  const obstacles = input.obstacles ?? [];
  if (input.aroundEnds) return routeAroundEnds(input, { sourcePoint, targetPoint, sourceSide, targetSide }, base);
  if (obstacles.length === 0 || pathClear(base.points, obstacles)) return base;
  const avoided = avoidRoute(input, { sourcePoint, targetPoint, sourceSide, targetSide }, obstacles);
  if (avoided === null) return base;
  return {
    points: avoided.points,
    // Limits the rounding radius to half the margin: an avoidance path is only [[AVOID_MARGIN]] away
    // from obstacles (half that for a neighbor an exit point is attached to, which is halved), while a
    // curve of the default radius (14) has its chord midpoint r·(1−√2/2)≈4px inside the vertex, which
    // grazed corners in a 6px corridor (measured).
    svgPath: roundedOrthogonalPath(avoided.points, AVOID_MARGIN / 2),
    sourceSide: avoided.sourceSide,
    targetSide: avoided.targetSide,
    labelAnchor: polylineMidpoint(avoided.points),
    cornerRadius: AVOID_MARGIN / 2,
  };
};

/**
 * A line with an end on a corner of a diamond (`RouteInput.aroundEnds`). The side is given and may point
 * away from the other box, which the smoothstep path does not notice: it then runs through its own box.
 */
function routeAroundEnds(input: RouteInput, at: Attachment, base: RouteOutput): RouteOutput {
  const { sourcePoint: s, targetPoint: t, sourceSide, targetSide } = at;
  const obstacles = [...(input.obstacles ?? []), input.source, input.target];
  const acrossS = sourceSide === "left" || sourceSide === "right";
  const acrossT = targetSide === "left" || targetSide === "right";
  const drawn = (points: Vec2[], radius: number): RouteOutput => ({
    points,
    svgPath: roundedOrthogonalPath(points, radius),
    sourceSide,
    targetSide,
    labelAnchor: polylineMidpoint(points),
    cornerRadius: radius,
  });

  if (acrossS !== acrossT) {
    // One bend is enough wherever both stubs have room for it. The smoothstep path wants 20px for each, and
    // doubles back where a box is a little nearer than that.
    const corner = acrossS ? { x: t.x, y: s.y } : { x: s.x, y: t.y };
    const bent = [s, corner, t];
    if (stub(s, corner, sourceSide) >= AVOID_MARGIN && stub(t, corner, targetSide) >= AVOID_MARGIN && pathClear(bent, obstacles)) {
      return drawn(bent, BORDER_RADIUS);
    }
  } else if (pathClear(base.points, obstacles)) {
    // Redrawn from its bends: in a narrow gap the smoothstep path leaves no room to round them.
    return { ...base, svgPath: roundedOrthogonalPath(base.points, BORDER_RADIUS), cornerRadius: BORDER_RADIUS };
  }
  const around = orthogonalAvoidPath({ start: s, startSide: sourceSide, end: t, endSide: targetSide, obstacles, turnAtEnd: true });
  return around === null ? base : drawn(around, AVOID_MARGIN / 2);
}

/** How far `to` lies outside the side that `from` is on. Negative behind it. */
function stub(from: Vec2, to: Vec2, side: Side): number {
  switch (side) {
    case "top":
      return from.y - to.y;
    case "bottom":
      return to.y - from.y;
    case "left":
      return from.x - to.x;
    case "right":
      return to.x - from.x;
  }
}

const ALL_SIDES: readonly Side[] = ["top", "right", "bottom", "left"];

interface AvoidRoute {
  points: Vec2[];
  sourceSide: Side;
  targetSide: Side;
}

/**
 * The avoidance path. First it searches without knowing the end boxes and uses that path if it is
 * fine. If it sticks to or pierces the border of its own box ([[leavesCleanly]]), or still pierces
 * another box (the search gives up neighbors closer than the exit distance), it searches again with
 * both end boxes as obstacles. Then auto ends also try the other sides and pick the cheapest path:
 * this is the case where the space right in front of the original side is blocked, so insisting on
 * it bends several times right after leaving (measured: onboarding document, four bends from the top
 * side → one from the right side).
 *
 * Why sides are tried **only on broken paths**: the router cannot see other lines. Moving healthy
 * lines to a cheap side too crowds several lines onto one point in the middle of a side and
 * increased overlaps and crossings (measured: platform and devops documents).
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

  // A side whose exit spot is inside another box must run through, so skip it. Original side first.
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
  // Search nearby combinations first to lower the limit quickly. The sort is stable, so at equal
  // distance the original side comes first.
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
  // No clean way from any side (tightly packed placement): a line grazing its own border beats a
  // fallback that runs through another box.
  return plain;
}

// ══════════════════════════════════════════════════════════════════
// Waypoint routing (R23)
// ══════════════════════════════════════════════════════════════════

/** A degenerate rectangle (center = waypoint) for computing attachment aimed at a waypoint. */
function aimRect(p: Vec2): Rect {
  return { x: p.x, y: p.y, w: 0, h: 0 };
}

/** Removes consecutive duplicate points. */
function dedupe(points: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) out.push(p);
  }
  return out;
}

/**
 * Builds a polyline that passes through the waypoints in order while staying orthogonal.
 * - Departure: proceeds first on the axis perpendicular to sourceSide (leaves the node straight).
 * - Middle: when axes do not match, inserts an L elbow preferring the previous travel axis.
 * - Arrival: picks the elbow so the last segment comes in on the axis perpendicular to targetSide.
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

    // The last approach must enter perpendicular to targetSide so the arrow meets the side straight.
    const preferH = isLast ? targetSide === "top" || targetSide === "bottom" : axis === "h";
    // preferH: horizontal first (corner = next.x, cur.y) → then vertical entry.
    const corner: Vec2 = preferH ? { x: next.x, y: cur.y } : { x: cur.x, y: next.y };
    pts.push(corner, next);
    axis = preferH ? "v" : "h";
  }
  return dedupe(pts);
}

/** Orthogonal routing via waypoints. */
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

/** Straight routing via waypoints: a polyline joining all the points as they are. */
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

/** straight routing: joins the two attach points directly. */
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

/** bezier routing: getBezierPath. The polyline is approximated by the two attach points. */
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

/** Entry point dispatching on routing mode. Only orthogonal/straight use waypoints (R23). */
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
