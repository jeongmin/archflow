/**
 * Obstacle-avoiding orthogonal routing: pure geometry (ignorant of renderer and model).
 *
 * ## Why it is here
 *
 * v1 routing (route.ts) knew **only the two** rectangles, start and end. `getSmoothStepPath` just
 * joins two points with minimal bends and does not know what lies between, so in documents with many
 * nodes lines crossed other boxes (measured: in the AWS dev environment document 9 of 18 edges ran
 * through, 25 cases in total). Delegating to ELK was rejected by a spike: `fixed` does not compute
 * routing (0 sections error), INTERACTIVE uses positions only as hints and relays out (violates
 * R37), and INCLUDE_CHILDREN is incompatible with scoped runs.
 *
 * ## Approach: a grid of inflated boundary coordinates + A*
 *
 * Obstacles are inflated by [[AVOID_MARGIN]], a sparse grid is built from their boundary x/y
 * coordinates (plus the two exit points), and A* searches it. Cost = Manhattan distance +
 * [[BEND_PENALTY]] per bend: the goal is the path with **the fewest bends**, not the shortest (at
 * equal length a straight line wins on both looks and readability).
 *
 * Why the grid is sparse: the only interesting coordinates are obstacle boundaries. With N obstacles
 * there are at most 2N+2 coordinate candidates per axis, so the state space is O(N²) and the edges
 * O(N²): around 1ms at document scale (tens of nodes).
 */
import type { Rect, Vec2, Side } from "@archflow/core";

/** Margin keeping lines off obstacles. Same value as the exit distance, so paths do not hug boxes. */
export const AVOID_MARGIN = 12;

/**
 * Added cost of one bend (in px). The less bent route is chosen even if its detour is longer by up to
 * this × the number of bends. Too large and paths that swing wide around obstacles win; too small and
 * they become staircases. A quarter of half a node cell (≈160px) gives a taste of roughly "no bends
 * within one box width".
 */
export const BEND_PENALTY = 40;

/** Cost of an orthogonal polyline, same measure as search (length + [[BEND_PENALTY]] per bend). */
export function pathCost(points: readonly Vec2[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.abs(points[i]!.x - points[i - 1]!.x) + Math.abs(points[i]!.y - points[i - 1]!.y);
  }
  return len + Math.max(0, points.length - 2) * BEND_PENALTY;
}

/** The rectangle r inflated by m on all sides. */
export function inflate(r: Rect, m: number): Rect {
  return { x: r.x - m, y: r.y - m, w: r.w + m * 2, h: r.h + m * 2 };
}

/** Whether p is in the **open interior** of r (on the boundary counts as outside: grazing allowed). */
function insideOpen(r: Rect, p: Vec2, eps = 1e-6): boolean {
  return p.x > r.x + eps && p.x < r.x + r.w - eps && p.y > r.y + eps && p.y < r.y + r.h - eps;
}

/**
 * Whether the axis-parallel segment a→b passes through the open interior of r. Grazing along the
 * boundary is not running through: the boundary of an inflated obstacle is the travel corridor, so
 * forbidding boundary grazing would remove the corridor.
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
  // Non-orthogonal segments (for the straight-mode fallback check): uniform sampling approximation.
  for (let t = 1; t < 16; t++) {
    const p = { x: a.x + ((b.x - a.x) * t) / 16, y: a.y + ((b.y - a.y) * t) / 16 };
    if (insideOpen(r, p, eps)) return true;
  }
  return false;
}

/** Whether the polyline runs through none of the obstacles (original rects, not inflated). */
export function pathClear(points: readonly Vec2[], obstacles: readonly Rect[]): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    for (const r of obstacles) if (segmentHitsRect(a, b, r)) return false;
  }
  return true;
}

/** Unit vector of a side's outward normal. */
const OUTWARD: Record<Side, Vec2> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/**
 * Whether the path leaves and enters its **own boxes** at both ends cleanly. The search does not know
 * its own boxes, so it may pick a move from the exit point back toward the box for free (same axis,
 * 0 bends), and collinear merging erases the doubled-back part, leaving only a line that runs along
 * the border or pierces the box (measured: two work documents).
 *
 * The first and last segments must follow the side's outward normal, and the other segments must not
 * touch the own boxes.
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
  // Inflate by 1px so that segments flowing along the border also count as touching.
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
  /** Start attach point (on the node border) and its side. */
  start: Vec2;
  startSide: Side;
  /** End attach point and its side. */
  end: Vec2;
  endSide: Side;
  /** Rectangles to avoid (absolute, before inflation). The caller decides whether to include the end boxes ([[leavesCleanly]]). */
  obstacles: readonly Rect[];
  /** Paths with [[pathCost]] at or above this are not sought (null): ends the search early. */
  costLimit?: number;
  /**
   * The line may turn at the entry point to come in. Without it the search must already move along the
   * entry axis there, so a side that points away from everything is never reached.
   */
  turnAtEnd?: boolean;
}

/** The exit point [[AVOID_MARGIN]] out from the side's attach point. */
export function exitPoint(p: Vec2, side: Side): Vec2 {
  const o = OUTWARD[side];
  return { x: p.x + o.x * AVOID_MARGIN, y: p.y + o.y * AVOID_MARGIN };
}

/** Whether the exit point is inside some obstacle: leaving by that side must run through that box. */
export function exitBlocked(p: Vec2, side: Side, obstacles: readonly Rect[]): boolean {
  const e = exitPoint(p, side);
  return obstacles.some((r) => insideOpen(r, e));
}

/**
 * An orthogonal polyline avoiding obstacles. Returns it including the start and end attach points, or
 * null if none is found.
 *
 * The start first moves out [[AVOID_MARGIN]] along the normal of startSide, and the end comes in
 * through the matching entry point: the first and last segments are always perpendicular to the
 * attachment side, so arrows meet boxes head on (the same convention as the offset exit of
 * getSmoothStepPath).
 */
export function orthogonalAvoidPath(input: AvoidInput): Vec2[] | null {
  const { start, startSide, end, endSide } = input;

  const sOut = OUTWARD[startSide];
  const eOut = OUTWARD[endSide];
  const sPrime = exitPoint(start, startSide);
  const ePrime = exitPoint(end, endSide);
  // The search cost counts only between the exit points: compare it with the limit minus the end stubs.
  const limit = (input.costLimit ?? Infinity) - AVOID_MARGIN * 2;

  /**
   * For an obstacle that swallows an exit point, **halve the inflation of that obstacle only** until it
   * no longer swallows it. In a tightly packed row (child spacing 20 < 2×margin 24) the sibling next
   * to the arrival point is this case. At first such obstacles were removed entirely, and then lines
   * ran straight through that sibling (measured: 5 of the 6 remaining run-throughs in the AWS
   * document were all this pattern). The halving loop is bounded at 5 rounds; if it still swallows,
   * the exit point is inside the original rect (the attachment itself is pathological), and only then
   * is the obstacle removed.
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

  // ── coordinate candidates: obstacle boundaries + both exit points ──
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
   * Whether a grid point is inside an obstacle. **Redundant for correctness** (every segment touching
   * an inner point passes through the interior, so segClear blocks it anyway; a mutant sweep confirmed
   * that all property tests pass with this check off). It is kept only for performance: removing inner
   * points from the state space in advance drops their 4-direction segment checks (each O(number of
   * obstacles)) entirely.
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
  // The halving loop above guarantees that exit points themselves are outside all obstacles, so a
  // blocked check here would be unreachable defense and is left out (unobservable code).

  // ── A*: state = (grid point, last move axis). A bend = a change of axis. ──
  // Start axis = the axis of the exit normal (a first move off that axis costs 1 bend). Arrival must
  // end on the axis of the entry normal (the ePrime→end segment is on that axis, so arriving on the
  // other axis bends once more there, and that bend is included in the cost for a fair comparison).
  const AXIS_X = 0;
  const AXIS_Y = 1;
  const sAxis = sOut.x !== 0 ? AXIS_X : AXIS_Y;
  const eAxis = eOut.x !== 0 ? AXIS_X : AXIS_Y;

  const stateId = (node: number, axis: number): number => node * 2 + axis;
  const g = new Map<number, number>();
  const cameFrom = new Map<number, number>();
  const h = (ix: number, iy: number): number => Math.abs(xs[ix]! - ePrime.x) + Math.abs(ys[iy]! - ePrime.y);

  // An array priority queue without a binary heap: enough with O(N²) states and O(N²) edges.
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

  const goalNode = idOf(eIx, eIy);
  const goalState = stateId(goalNode, eAxis);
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

    const turned = gCur + BEND_PENALTY;
    if (input.turnAtEnd && node === goalNode && turned < Math.min(limit, g.get(goalState) ?? Infinity)) {
      g.set(goalState, turned);
      cameFrom.set(goalState, cur);
      push(goalState, turned);
    }
    // Move one step (to the next candidate coordinate) among the 4-direction neighbors.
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
      // Obstacle checks (each O(number of obstacles)) run only on moves that pass the cheap cost check.
      if (blocked(nx, ny) || !segClear(ix, iy, nx, ny)) continue;
      g.set(nState, nG);
      cameFrom.set(nState, cur);
      push(nState, nG + h(nx, ny));
    }
  }

  if (!g.has(goalState)) return null;

  // Path reconstruction → absolute coordinates → collinear merging.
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
    if (b && b.x === p.x && b.y === p.y) continue; // Duplicate point
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) {
      out[out.length - 1] = p; // collinear: absorb the middle point
      continue;
    }
    out.push(p);
  }
  return out;
}
