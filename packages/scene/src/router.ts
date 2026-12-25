/**
 * Fallback straight router: joins the centers of the two rectangles with a straight line.
 * By signature compile requires a router, but this implementation is the default for convenience
 * without injection and in tests. Real orthogonal routing is a RouteFn that @archflow/routing
 * implements and injects.
 */
import type { RouteFn } from "@archflow/core";
import { center, sideToward } from "./geometry.js";

export const straightRouter: RouteFn = (input) => {
  const s = center(input.source);
  const t = center(input.target);
  const points = [s, t];
  return {
    points,
    svgPath: `M ${s.x} ${s.y} L ${t.x} ${t.y}`,
    sourceSide: sideToward(input.source, t),
    targetSide: sideToward(input.target, s),
    labelAnchor: { x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 },
  };
};
