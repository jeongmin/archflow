/**
 * Routing contract: lives here so that scene (consumer) and routing (implementation) depend only on
 * core (R9 non-breaking addition). scene receives an injected RouteFn and fills
 * SceneEdge.points/svgPath. routing implements this signature.
 */
import type { Rect, Vec2, Side, SideHint, RoutingMode } from "./types.js";

export interface RouteInput {
  /** Absolute rectangles of the source/target nodes (visible endpoints after lifting). */
  source: Rect;
  target: Rect;
  sourceSideHint: SideHint; // auto = floating intersection chosen automatically
  targetSideHint: SideHint;
  routing: RoutingMode; // orthogonal | straight | bezier
  /**
   * [R23] Manual waypoints (absolute coordinates, passed through in order). Omitted/empty = automatic
   * routing. orthogonal passes through them staying orthogonal, straight makes a polyline, bezier
   * ignores them.
   */
  waypoints?: readonly Vec2[];
  /**
   * Obstacles to avoid (absolute coordinates). Omitted/empty = no avoidance, literally identical to
   * the previous behavior (R9 non-breaking).
   *
   * The caller (scene) passes them with **both end nodes and their ancestors and descendants already
   * excluded**: the router trusts the list and avoids all of them. Consumed only by orthogonal:
   * straight/bezier are shapes the user chose explicitly, so detouring would no longer be that mode,
   * and waypoints are a manual route that takes precedence over avoidance.
   */
  obstacles?: readonly Rect[];
  /**
   * An end is a corner of a diamond. Its side hint then says where the line **must** attach, so there is
   * no other side to fall back to, and the router keeps the line off the two boxes it joins as well.
   * Consumed only by orthogonal. Omitted = literally identical to the previous behavior.
   */
  aroundEnds?: boolean;
}

export interface RouteOutput {
  points: Vec2[]; // Polyline (absolute coordinates). Start = source attachment point, end = target attachment point
  svgPath: string; // d attribute for rendering (rounding included)
  sourceSide: Side; // the sides actually attached to
  targetSide: Side;
  labelAnchor?: Vec2; // reference point for label placement (usually the center)
  /**
   * Present when the router chose the path freely and `points` are the exact corners of `svgPath`,
   * rounded by this radius: the caller may then slide segments sideways and redraw the line with
   * `roundedOrthogonalPath`. Absent for shapes the user chose (waypoints, straight, bezier).
   */
  cornerRadius?: number;
}

export type RouteFn = (input: RouteInput) => RouteOutput;
