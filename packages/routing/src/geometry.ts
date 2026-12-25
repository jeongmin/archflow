/**
 * Pure geometry helpers for floating orthogonal edges.
 *
 * Attach points are determined by the **intersection of the center line with the border** of the two
 * node rectangles (literally the same calculation as React Flow's official floating-edge recipe,
 * R29/export D2). This module is pure TS with no DOM/React dependency and consumes only core's
 * Rect/Vec2/Side.
 */
import type { Rect, Vec2, Side } from "@archflow/core";

/** Rectangle center coordinates. */
export function rectCenter(r: Rect): Vec2 {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/**
 * The point where the line from the center of rectangle `a` to the center of rectangle `b` meets the
 * border of `a`. The same formula as the RF `getSmoothStepPath` floating recipe (FloatingEdge.tsx).
 * A degenerate rectangle (width/height 0) returns the center, to stop NaN propagation.
 */
export function borderIntersection(a: Rect, b: Rect): Vec2 {
  const aw = a.w / 2;
  const ah = a.h / 2;
  if (aw === 0 || ah === 0) return rectCenter(a);

  const x2 = a.x + aw; // a center x
  const y2 = a.y + ah; // a center y
  const x1 = b.x + b.w / 2; // b center x
  const y1 = b.y + b.h / 2; // b center y

  const xx1 = (x1 - x2) / (2 * aw) - (y1 - y2) / (2 * ah);
  const yy1 = (x1 - x2) / (2 * aw) + (y1 - y2) / (2 * ah);
  const d = Math.abs(xx1) + Math.abs(yy1) || 1;
  const k = 1 / d;

  return {
    x: aw * (k * xx1 + k * yy1) + x2,
    y: ah * (-k * xx1 + k * yy1) + y2,
  };
}

/**
 * Decides which side of rectangle `r` the point `p` is on (the RF `sideOf` recipe).
 * After rounding, a ±1px border tolerance absorbs floating point boundaries.
 */
export function sideOfPoint(r: Rect, p: Vec2): Side {
  const px = Math.round(p.x);
  const py = Math.round(p.y);
  if (px <= Math.round(r.x) + 1) return "left";
  if (px >= Math.round(r.x + r.w) - 1) return "right";
  if (py <= Math.round(r.y) + 1) return "top";
  return "bottom";
}

/** Middle of the given side (fixed attachment, when fromSide/toSide is not auto). */
export function sideMidpoint(r: Rect, side: Side): Vec2 {
  switch (side) {
    case "top":
      return { x: r.x + r.w / 2, y: r.y };
    case "bottom":
      return { x: r.x + r.w / 2, y: r.y + r.h };
    case "left":
      return { x: r.x, y: r.y + r.h / 2 };
    case "right":
      return { x: r.x + r.w, y: r.y + r.h / 2 };
  }
}

/**
 * Automatically picks the side of `from` facing `to` from their relative position (comparing dx,dy):
 * right/left if horizontal dominates (|dx| >= |dy|), bottom/top if vertical dominates.
 * In aligned placements it gives the same result as the floating-intersection-based `sideOfPoint`.
 */
export function autoSide(from: Rect, to: Rect): Side {
  const fc = rectCenter(from);
  const tc = rectCenter(to);
  const dx = tc.x - fc.x;
  const dy = tc.y - fc.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}
