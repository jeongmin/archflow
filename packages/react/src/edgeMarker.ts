/**
 * Small pure transforms needed to render FloatingEdge: dasharray stringification and arrow marker id
 * derivation. The SVG marker elements stay in the component (JSX); deterministic value computation is
 * moved here.
 */
import { MARKER_SHAPES, type ArrowMarker, type Dash, type Vec2 } from "@archflow/core";

/** core Dash("solid"|"dashed"|"dotted"|custom SVG dasharray) → CSS strokeDasharray. */
export function dashArrayFor(dash: Dash): string | undefined {
  switch (dash) {
    case "solid":
      return undefined;
    case "dashed":
      return "6 5";
    case "dotted":
      return "2 4";
    default:
      return dash; // An already normalized custom dasharray string (see the Dash comment in types.ts)
  }
}

/** Arrow marker <defs> id per edge. With arrowEnd="none" no marker is drawn, so no call needed. */
export function markerIdFor(edgeId: string, arrowEnd: ArrowMarker): string {
  return `af-arrow-${arrowEnd}-${edgeId}`;
}

/**
 * Marker shape in scene units, with the tip at (0,0) pointing along +x. `length` and `halfWidth` bound
 * the shape. The sizes are core's, which the exporter draws from too, so both show the same heads.
 */
export function markerShape(kind: Exclude<ArrowMarker, "none">): {
  length: number;
  halfWidth: number;
  /** Absent for `circle`, which is drawn as a circle */
  d?: string;
  /** Width of the same-colored outline */
  strokeWidth: number;
} {
  const { length, halfWidth, outline: strokeWidth } = MARKER_SHAPES[kind];
  const size = { length, halfWidth, strokeWidth };
  if (kind === "circle") return size;
  if (kind === "diamond") {
    return { ...size, d: `M${-length},0 L${-length / 2},${-halfWidth} L0,0 L${-length / 2},${halfWidth} Z` };
  }
  return { ...size, d: `M${-length},${-halfWidth} L0,0 L${-length},${halfWidth} Z` };
}

/** Fallback when labelAnchor is not provided (custom routers etc.): approximate polyline middle. */
export function midpointOf(points: readonly Vec2[]): Vec2 | undefined {
  if (points.length === 0) return undefined;
  const lo = Math.floor((points.length - 1) / 2);
  const hi = Math.ceil((points.length - 1) / 2);
  const a = points[lo];
  const b = points[hi];
  if (!a || !b) return undefined;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
