/**
 * Drawing an orthogonal polyline. Two stages need the same result: the router, and the scene pass that
 * moves settled lines apart (`packages/scene/src/separate.ts`). Scene depends on core only, so the
 * shared implementation is here.
 */
import type { Vec2 } from "./types.js";

/** Midpoint of a polyline by length: the labelAnchor of waypoint paths. */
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
 * Orthogonal polyline → rounded svgPath. Same layout as getSmoothStepPath
 * (`L<approach> Q<corner> <departure>`), so it can round-trip through polylineFromStepPath.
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
