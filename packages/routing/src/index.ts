/**
 * @archflow/routing public API (WP4).
 *
 * Floating orthogonal edge routing: attaches at the intersection of the center line with the border
 * of the two node rectangles, and uses the path generators of `@xyflow/system` to make an svgPath
 * identical character for character to React Flow's (R29).
 * The RouteFn contract is defined in route-contract of @archflow/core.
 */
export {
  route,
  routeOrthogonal,
  routeStraight,
  routeBezier,
  resolveAttachment,
  polylineFromStepPath,
  SIDE_TO_POSITION,
  BORDER_RADIUS,
} from "./route.js";

export {
  orthogonalAvoidPath,
  pathClear,
  segmentHitsRect,
  inflate,
  AVOID_MARGIN,
  BEND_PENALTY,
} from "./avoid.js";

export {
  rectCenter,
  borderIntersection,
  sideOfPoint,
  sideMidpoint,
  autoSide,
} from "./geometry.js";
