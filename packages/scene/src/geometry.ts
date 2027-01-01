/**
 * Pure geometry helpers internal to scene: no DOM or measurement dependency.
 */
import type { Rect, Vec2, Side } from "@archflow/core";

export function center(r: Rect): Vec2 {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** The dominant side toward `toward` seen from the rect center (for the straight fallback router). */
export function sideToward(from: Rect, toward: Vec2): Side {
  const c = center(from);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

/** Axis-aligned union bounding box of rectangles and points. Zero size at the origin if empty. */
export function unionRect(rects: readonly Rect[], points: readonly Vec2[]): Rect {
  if (rects.length === 0 && points.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.w > maxX) maxX = r.x + r.w;
    if (r.y + r.h > maxY) maxY = r.y + r.h;
  }
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

const EPS = 1e-9;

/**
 * Whether a segment passes through the **open interior** of a rectangle. True if clipping to the
 * closed rectangle with Liang–Barsky leaves some length and the midpoint of the clipped piece is
 * inside: the region is convex, so a midpoint on the boundary means the whole piece lies on one side
 * (a line flowing along the border). It applies to diagonal segments as is.
 */
export function segmentEntersRect(a: Vec2, b: Vec2, r: Rect): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) return false;
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - r.x, r.x + r.w - a.x, a.y - r.y, r.y + r.h - a.y];
  for (let i = 0; i < 4; i++) {
    const pi = p[i]!;
    const qi = q[i]!;
    if (Math.abs(pi) < EPS) {
      if (qi < 0) return false;
      continue;
    }
    const t = qi / pi;
    if (pi < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  if (t1 - t0 < EPS) return false;
  const tm = (t0 + t1) / 2;
  const mx = a.x + dx * tm;
  const my = a.y + dy * tm;
  return mx > r.x + EPS && mx < r.x + r.w - EPS && my > r.y + EPS && my < r.y + r.h - EPS;
}

// ── Polyline crossings (shared by lint W403 and the bundling guard) ──

export function countCrossings(pa: readonly Vec2[], pb: readonly Vec2[]): number {
  let n = 0;
  const sa = segments(pa);
  const sb = segments(pb);
  for (const [a1, a2] of sa) {
    for (const [b1, b2] of sb) {
      if (properCross(a1, a2, b1, b2)) n++;
    }
  }
  n += vertexCrossings(pa, sb);
  n += vertexCrossings(pb, sa);
  return n;
}

function properCross(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): boolean {
  const d1 = orient(b1, b2, a1);
  const d2 = orient(b1, b2, a2);
  const d3 = orient(a1, a2, b1);
  const d4 = orient(a1, a2, b2);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Times a bend point of `pts` lies inside a segment of `segs` and crosses over that line. */
function vertexCrossings(pts: readonly Vec2[], segs: readonly [Vec2, Vec2][]): number {
  let n = 0;
  for (let k = 1; k < pts.length - 1; k++) {
    const v = pts[k]!;
    const prev = pts[k - 1]!;
    const next = pts[k + 1]!;
    for (const [s1, s2] of segs) {
      if (!onSegmentInterior(v, s1, s2)) continue;
      if (orient(s1, s2, prev) * orient(s1, s2, next) < 0) n++;
    }
  }
  return n;
}

function onSegmentInterior(p: Vec2, s1: Vec2, s2: Vec2): boolean {
  if (orient(s1, s2, p) !== 0) return false;
  if (samePoint(p, s1) || samePoint(p, s2)) return false;
  return (
    p.x >= Math.min(s1.x, s2.x) - EPS &&
    p.x <= Math.max(s1.x, s2.x) + EPS &&
    p.y >= Math.min(s1.y, s2.y) - EPS &&
    p.y <= Math.max(s1.y, s2.y) + EPS
  );
}

/** Sign of the cross product (-1·0·1). Values within tolerance count as collinear (0). */
function orient(a: Vec2, b: Vec2, c: Vec2): number {
  const v = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return v > EPS ? 1 : v < -EPS ? -1 : 0;
}

function samePoint(a: Vec2, b: Vec2): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
}

export function segments(pts: readonly Vec2[]): [Vec2, Vec2][] {
  const segs: [Vec2, Vec2][] = [];
  for (let k = 0; k + 1 < pts.length; k++) segs.push([pts[k]!, pts[k + 1]!]);
  return segs;
}

/**
 * Whether two polylines have a stretch where they **run overlapped on one straight line** (overlap
 * length over `minLen`). Unlike a crossing, overlapped lines make it impossible to tell which line
 * goes where. Parallel segments up to `gap` apart count as the same straight line: drawn with a stroke
 * width, lines that close touch and read as one.
 */
export function pathsOverlap(pa: readonly Vec2[], pb: readonly Vec2[], minLen = 1, gap = 0): boolean {
  for (const [a1, a2] of segments(pa)) {
    const len = Math.hypot(a2.x - a1.x, a2.y - a1.y);
    if (len < EPS) continue;
    const ux = (a2.x - a1.x) / len;
    const uy = (a2.y - a1.y) / len;
    for (const [b1, b2] of segments(pb)) {
      // Signed distances of b's ends from the line through a: equal when parallel.
      const d1 = ux * (b1.y - a1.y) - uy * (b1.x - a1.x);
      const d2 = ux * (b2.y - a1.y) - uy * (b2.x - a1.x);
      if (Math.abs(d1 - d2) > EPS || Math.abs(d1) > gap + EPS) continue;
      // Overlap length of the two intervals projected onto direction a.
      const p = (b1.x - a1.x) * ux + (b1.y - a1.y) * uy;
      const q = (b2.x - a1.x) * ux + (b2.y - a1.y) * uy;
      if (Math.min(len, Math.max(p, q)) - Math.max(0, Math.min(p, q)) > minLen) return true;
    }
  }
  return false;
}

/** A rectangle's border as a closed polyline. */
export function rectOutline(r: Rect): Vec2[] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
    { x: r.x, y: r.y },
  ];
}

/** The rectangle shrunk by `d` on every side, or undefined if nothing is left. */
export function inset(r: Rect, d: number): Rect | undefined {
  const w = r.w - d * 2;
  const h = r.h - d * 2;
  if (w <= 0 || h <= 0) return undefined;
  return { x: r.x + d, y: r.y + d, w, h };
}

/** Overlapped area. 0 when the borders only touch. */
export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > EPS && h > EPS ? w * h : 0;
}
