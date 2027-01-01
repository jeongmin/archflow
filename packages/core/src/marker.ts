/**
 * Arrowhead geometry, and how far a line has to stop short of a tip so that it ends inside its head.
 *
 * A line drawn all the way to the tip is wider there than the head is, and its round cap reaches past
 * the point. The exporter and the canvas share both the shapes and the trimming.
 */
import { EDGE_ARROW } from "./constants.js";
import type { ArrowMarker, Vec2 } from "./types.js";

/** Scene units, measured back from the tip. `circle` is the disc of diameter `length`. */
export const MARKER_SHAPES: Record<
  Exclude<ArrowMarker, "none">,
  {
    length: number;
    /** Distance from the tip to where the shape is widest */
    widest: number;
    halfWidth: number;
    /** Width of the same-colored outline */
    outline: number;
  }
> = {
  arrow: {
    length: EDGE_ARROW.length,
    widest: EDGE_ARROW.length,
    halfWidth: EDGE_ARROW.halfWidth,
    outline: EDGE_ARROW.strokeWidth,
  },
  triangle: { length: 9, widest: 9, halfWidth: 4.95, outline: 0 },
  diamond: { length: 18, widest: 9, halfWidth: 4.5, outline: 0 },
  circle: { length: 9, widest: 4.5, halfWidth: 4.5, outline: 0 },
};

/**
 * How far back from the tip a line of `width` ends: where its round cap, a disc of radius width/2,
 * touches the sides of the head from inside. Never past the widest part, where a line too wide for
 * its head shows on both sides whatever the inset.
 */
export function markerInset(kind: ArrowMarker, width: number): number {
  if (kind === "none") return 0;
  const { widest, halfWidth, outline } = MARKER_SHAPES[kind];
  const cap = width / 2;
  // A disc inside a disc touches the tip point itself when its center is one radius back.
  if (kind === "circle") return Math.min(cap, widest);
  const sinSide = halfWidth / Math.hypot(halfWidth, widest);
  return Math.min(widest, Math.max(0, (cap - outline / 2) / sinSide));
}

/** One path segment as Bézier control points: 2 for a line, 3 or 4 for a curve. */
type Segment = readonly Vec2[];

const STEPS = 64;

function lerp(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** The part of `seg` from its start to `t` (de Casteljau). */
function head(seg: Segment, t: number): Segment {
  const out: Vec2[] = [];
  for (let row = seg; row.length > 0; row = row.slice(1).map((p, i) => lerp(row[i]!, p, t))) {
    out.push(row[0]!);
  }
  return out;
}

const pointAt = (seg: Segment, t: number): Vec2 => head(seg, t)[seg.length - 1]!;

function segmentLength(seg: Segment): number {
  let total = 0;
  let prev = seg[0]!;
  for (let i = 1; i <= STEPS; i++) {
    const p = pointAt(seg, i / STEPS);
    total += Math.hypot(p.x - prev.x, p.y - prev.y);
    prev = p;
  }
  return total;
}

/**
 * Removes the end of a path until it is `inset` behind the tip **along the head's axis**, which is the
 * direction the path arrives in. Arc length would not do: on a last segment shorter than the inset it
 * walks back around the corner and leaves a gap beside the head. So where the path turns away from
 * the axis before reaching the inset, it is cut at the turn.
 */
function trimEnd(segments: readonly Segment[], inset: number): Segment[] {
  const last = segments[segments.length - 1];
  if (!last || inset <= 0) return [...segments];
  const tip = last[last.length - 1]!;
  const from = [...last].reverse().find((p) => p.x !== tip.x || p.y !== tip.y);
  if (!from) return [...segments];
  const span = Math.hypot(tip.x - from.x, tip.y - from.y);
  const ux = (tip.x - from.x) / span;
  const uy = (tip.y - from.y) / span;
  const behind = (p: Vec2) => (tip.x - p.x) * ux + (tip.y - p.y) * uy;

  let reached = 0;
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i]!;
    let keep = 1; // the last parameter that still moved away from the tip
    for (let step = STEPS - 1; step >= 0; step--) {
      const t = step / STEPS;
      const d = behind(pointAt(seg, t));
      if (d >= inset) {
        let near = keep;
        let far = t;
        for (let k = 0; k < 30; k++) {
          const mid = (near + far) / 2;
          if (behind(pointAt(seg, mid)) >= inset) far = mid;
          else near = mid;
        }
        return [...segments.slice(0, i), head(seg, far)];
      }
      if (d <= reached + 1e-9) return [...segments.slice(0, i), head(seg, keep)];
      reached = d;
      keep = t;
    }
  }
  return [];
}

const reversed = (segments: readonly Segment[]): Segment[] =>
  segments.map((s) => [...s].reverse()).reverse();

/** Reads the absolute `M L Q C` paths the routers write. Anything else gives undefined. */
function parsePath(d: string): Segment[] | undefined {
  const segments: Segment[] = [];
  let at: Vec2 | undefined;
  for (const [, cmd, args] of d.matchAll(/([a-zA-Z])([^a-df-zA-DF-Z]*)/g)) {
    const nums = args!.split(/[\s,]+/).filter(Boolean).map(Number);
    const size = { M: 1, L: 1, Q: 2, C: 3 }[cmd!];
    if (!size || nums.length !== size * 2 || !nums.every(Number.isFinite)) return undefined;
    const pts = Array.from({ length: size }, (_, i) => ({ x: nums[i * 2]!, y: nums[i * 2 + 1]! }));
    if (cmd !== "M") {
      if (!at) return undefined;
      segments.push([at, ...pts]);
    }
    at = pts[pts.length - 1];
  }
  return segments;
}

const coord = (p: Vec2): string => `${Math.round(p.x * 1000) / 1000} ${Math.round(p.y * 1000) / 1000}`;

/**
 * The stroke of a line with arrowheads: `path` shortened at every end that carries a marker. The
 * markers themselves stay on the ends of the original path.
 *
 * `dashOffset` is the length removed at the start. Passed as `stroke-dashoffset`, it leaves every dash
 * where it was on the full path. A path with no marker, or one that cannot be read, comes back as is.
 */
export function trimEdgePath(
  path: string,
  markers: { arrowStart: ArrowMarker; arrowEnd: ArrowMarker },
  width: number,
): { d: string; dashOffset: number } {
  const startInset = markerInset(markers.arrowStart, width);
  const endInset = markerInset(markers.arrowEnd, width);
  const segments = startInset > 0 || endInset > 0 ? parsePath(path) : undefined;
  if (!segments?.length) return { d: path, dashOffset: 0 };

  const endTrimmed = trimEnd(segments, endInset);
  const trimmed = reversed(trimEnd(reversed(endTrimmed), startInset));
  const total = (s: readonly Segment[]) => s.reduce((sum, seg) => sum + segmentLength(seg), 0);
  const dashOffset = startInset > 0 ? Math.round((total(endTrimmed) - total(trimmed)) * 1000) / 1000 : 0;

  // Nothing left: the heads cover the whole line. A lone moveto draws nothing.
  if (trimmed.length === 0) return { d: `M${coord(segments[0]![0]!)}`, dashOffset };
  const body = trimmed.map((s) => "LQC"[s.length - 2]! + s.slice(1).map(coord).join(" "));
  return { d: `M${coord(trimmed[0]![0]!)}${body.join("")}`, dashOffset };
}
