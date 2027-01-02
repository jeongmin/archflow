/**
 * Bundling incoming edges (fan-in bundling): among lines of the same kind coming into the same
 * destination, those whose start boxes gather on the **same side** of it are collected into one
 * **junction** right in front of the box and sent in on one trunk.
 *
 * The entry side is chosen from where the start boxes are, not from the first drawn path: the first
 * path attaches toward the box center, so two start boxes right next to each other often split into
 * the bottom side and the right side.
 *
 * Routing each line separately sticks several arrows into one box and lines up parallel lines. A
 * bundled line is redrawn individually as `start → … → junction J → entry point T`, and the `J → T`
 * segment (trunk) has the **same coordinates** for every line, so they overlap and look like one
 * line with one arrowhead. So the Scene IR does not change: each edge is still its own (studio
 * selection and hover work as is) and renderers need no changes.
 *
 * Cases that are not bundled (conservative: the bundled picture must not get worse):
 * - Lines differing in kind, style or dim/highlight state (what the trunk's color and dashes mean
 *   becomes unclear)
 * - Lines with an arrowhead at the start too (`<->`, the caller leaves them out): half of such a line
 *   leaves the destination, so the trunk would not be "everything here goes in", and a start box close
 *   to the junction keeps a few px of its own with an arrowhead on them, which looks unconnected
 * - Lines that are not orthogonal, or have manual waypoints (the user chose that shape)
 * - Lines whose start box is not farther out than the junction (they would have to double back
 *   against the trunk to enter)
 * - Lines whose redrawn path runs through another box (does not undo what avoidance routing avoided)
 * - Lines whose redrawn path overlaps another line or the start box border on one straight line (you
 *   cannot tell which line goes where; the middle of a start side is usually where another arrow is)
 * - Lines whose label would have no clear place of its own before the junction. On the trunk, a label reads
 *   as the label of everything that goes in there, so each line needs a free place on or beside the part it
 *   does not share. This does not apply where all lines of the bundle say the same, and a line without a
 *   label has nothing to place.
 *
 * Lines are bundled only when two or more remain after this filtering. If the bundled result
 * **crosses other lines more**, the bundle is discarded: a branch detouring to set up the trunk can
 * cross neighboring lines (this stops W403 from growing).
 */
import type { Rect, RouteFn, RouteOutput, Side, SideHint, Vec2 } from "@archflow/core";
import { countCrossings, pathsOverlap, rectOutline, segmentEntersRect } from "./geometry.js";

/** Min and max junction-to-box-side distance (px). Actual: half the gap to the nearest start box. */
export const BUNDLE_JUNCTION_MIN = 12;
export const BUNDLE_JUNCTION_MAX = 32;
/**
 * How far (px) a redrawn branch must stay from other boxes. A line flowing along a border is not a
 * run-through, but it looks merged with the border and messier than before bundling.
 */
const CLEAR_MARGIN = 6;

export interface BundleCandidate {
  /** Index of this line in the `paths` passed to `bundleFanIn`. */
  edge: number;
  /** Same value for bundleable lines: built by the caller from destination, kind, style and state. */
  groupKey: string;
  source: Rect;
  target: Rect;
  sourceSideHint: SideHint;
  /** The corner this line must enter by, when the target is a diamond. */
  targetSide?: Side;
  /** An end is a corner of a diamond (`RouteInput.aroundEnds`). */
  aroundEnds?: boolean;
  /** Path drawn per edge. On a tie between start boxes, the entry side follows this path's side. */
  route: RouteOutput;
  /** Boxes this line must avoid (the caller has removed both ends and their ancestors/descendants). */
  obstacles: readonly Rect[];
}

/** A line of a bundle. Its own part may still be moved a little, the trunk may not. */
export interface BundledRoute extends RouteOutput {
  /** Length (px) of the trunk, from the junction to the box. */
  trunk: number;
  /** Like `cornerRadius`, which is not set because the line as a whole must stay. */
  branchRadius: number | undefined;
}

/** What bundling needs to know about the labels of the candidates. Both take `BundleCandidate.edge`. */
export interface BundleLabels {
  /** What the line says, null if nothing. */
  text(edge: number): string | null;
  /** Whether the label of the line has a free place of its own if these lines are drawn like this. */
  hasPlace(edge: number, drawn: ReadonlyMap<number, RouteOutput>): boolean;
}

const OUTWARD: Record<Side, Vec2> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/**
 * @param paths the paths of **all** edges of the scene (non-candidates included), seen by the
 *   crossing guard. Accepted bundles are written into this array too, so the next bundle judges
 *   against the changed picture.
 * @param labels what the lines say, and whether a bundled one can still say it
 * @returns edge index (`BundleCandidate.edge`) → bundled path. Unbundled lines are not included.
 */
export function bundleFanIn(
  cands: readonly BundleCandidate[],
  router: RouteFn,
  paths: (readonly Vec2[])[],
  labels: BundleLabels,
): Map<number, BundledRoute> {
  const out = new Map<number, BundledRoute>();
  const groups = new Map<string, number[]>();
  cands.forEach((c, i) => {
    const g = groups.get(c.groupKey);
    if (g) g.push(i);
    else groups.set(c.groupKey, [i]);
  });

  for (const idx of groups.values()) {
    // If lines crowd one destination from several sides, bundle each side separately, busiest first.
    let rest = idx;
    while (rest.length >= 2) {
      const pick = pickSide(rest, cands);
      if (pick === null) break;
      const bundled = bundleReadable(pick.side, pick.members, cands, router, paths, labels);
      if (bundled.size > 0 && !addsCrossings(bundled, cands, paths)) {
        for (const [i, r] of bundled) {
          const e = cands[i]!.edge;
          out.set(e, r);
          paths[e] = r.points;
        }
      }
      const tried = new Set(pick.members);
      rest = rest.filter((i) => !tried.has(i));
    }
  }
  return out;
}

/** Whether crossings between the bundle's changed lines and the rest increase over before. */
function addsCrossings(
  bundled: ReadonlyMap<number, RouteOutput>,
  cands: readonly BundleCandidate[],
  paths: readonly (readonly Vec2[])[],
): boolean {
  const after = new Map<number, readonly Vec2[]>();
  for (const [i, r] of bundled) after.set(cands[i]!.edge, r.points);
  const count = (pathOf: (e: number) => readonly Vec2[]): number => {
    let n = 0;
    const seen = new Set<number>();
    for (const e of after.keys()) {
      seen.add(e);
      for (let o = 0; o < paths.length; o++) if (!seen.has(o)) n += countCrossings(pathOf(e), pathOf(o));
    }
    return n;
  };
  return count((e) => after.get(e) ?? paths[e]!) > count((e) => paths[e]!);
}

const SIDES: readonly Side[] = ["top", "bottom", "left", "right"];

/**
 * The side where the most start boxes gather. A start box must be more than twice the minimum
 * junction distance away on that side for a junction to fit in between. On a tie, the side that more
 * lines entered in their first paths; still tied, SIDES order (determinism).
 */
function pickSide(idx: readonly number[], cands: readonly BundleCandidate[]): { side: Side; members: number[] } | null {
  let best: { side: Side; members: number[]; already: number } | null = null;
  for (const side of SIDES) {
    const members = idx.filter((i) => (cands[i]!.targetSide ?? side) === side && gapBeyond(cands[i]!.source, cands[i]!.target, side) >= BUNDLE_JUNCTION_MIN * 2);
    if (members.length < 2) continue;
    const already = members.filter((i) => cands[i]!.route.targetSide === side).length;
    if (best === null || members.length > best.members.length ||
      (members.length === best.members.length && already > best.already)) {
      best = { side, members, already };
    }
  }
  return best === null ? null : { side: best.side, members: best.members };
}

/**
 * Bundles one side's lines, without those whose label would be left without a place of its own. Each time
 * some drop out the rest is drawn again: the junction depends on who is in, and so does what is shared.
 */
function bundleReadable(
  side: Side,
  members: readonly number[],
  cands: readonly BundleCandidate[],
  router: RouteFn,
  paths: readonly (readonly Vec2[])[],
  labels: BundleLabels,
): Map<number, BundledRoute> {
  const edgeOf = (i: number): number => cands[i]!.edge;
  const mine = new Set(members.map(edgeOf));
  const others = paths.filter((_, e) => !mine.has(e));
  let left = members;
  while (left.length >= 2) {
    const bundled = bundleSide(side, left, cands, router, others);
    const texts = new Map([...bundled.keys()].map((i) => [i, labels.text(edgeOf(i))]));
    if (new Set(texts.values()).size <= 1) return bundled;
    const drawn = new Map([...bundled].map(([i, r]) => [edgeOf(i), r]));
    const mute = new Set([...bundled.keys()].filter((i) => texts.get(i) !== null && !labels.hasPlace(edgeOf(i), drawn)));
    if (mute.size === 0) return bundled;
    left = left.filter((i) => !mute.has(i));
  }
  return new Map();
}

/**
 * Redraws one side's lines through a junction. Returns a result only if two or more succeed.
 * @param others the paths of all lines that are not candidates for this side
 */
function bundleSide(
  side: Side,
  members: readonly number[],
  cands: readonly BundleCandidate[],
  router: RouteFn,
  others: readonly (readonly Vec2[])[],
): Map<number, BundledRoute> {
  const target = cands[members[0]!]!.target;
  const t = sideMidpoint(target, side);
  // The junction is in the middle of the free space before the entry point: half the distance to the
  // nearer of the closest start box and another box on the trunk's straight line. Looking only at the
  // start boxes would stick it to the border of a container in between.
  const blockers = members.flatMap((i) => cands[i]!.obstacles.filter((o) => onRay(o, t, side)));
  const minGap = Math.min(
    ...members.map((i) => gapBeyond(cands[i]!.source, target, side)),
    ...blockers.map((o) => gapBeyond(o, target, side)).filter((g) => g >= 0),
  );
  if (minGap < BUNDLE_JUNCTION_MIN * 2) return new Map();
  const d = Math.min(BUNDLE_JUNCTION_MAX, Math.floor(minGap / 2));
  const n = OUTWARD[side];
  const j = { x: t.x + n.x * d, y: t.y + n.y * d };

  const rerouted = new Map<number, BundledRoute>();
  for (const i of members) {
    const c = cands[i]!;
    // Start side: if the user chose one, only that. Otherwise draw the side facing the junction, the
    // other side toward the junction and auto, and use the earlier one, unless a later one cuts two or
    // more bends. The facing side bends several times right after leaving when a neighbor box is right
    // in front (vertically stacked boxes).
    const hints: SideHint[] =
      c.sourceSideHint === "auto" ? [FACING[side], sideToward(c.source, j, side), "auto"] : [c.sourceSideHint];
    for (const hint of hints) {
      const routed = rerouteThroughJunction(c, target, side, hint, j, t, router, others);
      if (routed === null) continue;
      const prev = rerouted.get(i);
      if (prev === undefined || routed.points.length <= prev.points.length - 2) rerouted.set(i, routed);
    }
  }
  return rerouted.size >= 2 ? rerouted : new Map();
}

/** The start side facing the junction when the start box is on the `side` of the destination. */
const FACING: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };

/** Of the two sides perpendicular to the destination side, the one toward junction `j`. */
function sideToward(src: Rect, j: Vec2, side: Side): Side {
  if (side === "top" || side === "bottom") return j.x >= src.x + src.w / 2 ? "right" : "left";
  return j.y >= src.y + src.h / 2 ? "bottom" : "top";
}

/**
 * Redraws as start → junction J → entry point T. The branch (start → J) is left to the router with J
 * as a size-0 destination, which yields an avoidance path around other boxes like the first path
 * (the destination box is added to the obstacles too). It enters J from the destination side so the
 * last segment is in line with the trunk (J → T). Returns null if the trunk is off, runs through
 * another box, or overlaps another line (`others`) or the start box border.
 */
function rerouteThroughJunction(
  c: BundleCandidate,
  target: Rect,
  side: Side,
  hint: SideHint,
  j: Vec2,
  t: Vec2,
  router: RouteFn,
  others: readonly (readonly Vec2[])[],
): BundledRoute | null {
  const branch = router({
    source: c.source,
    target: { x: j.x, y: j.y, w: 0, h: 0 },
    sourceSideHint: hint,
    targetSideHint: side,
    routing: "orthogonal",
    obstacles: [...c.obstacles, target],
    aroundEnds: c.aroundEnds,
  });
  const bp = branch.points;
  const end = bp[bp.length - 1];
  const prev = bp[bp.length - 2];
  if (!end || !prev || !same(end, j)) return null;
  // The last segment must be on the same line as the trunk to overlap without bending at J.
  const vertical = side === "top" || side === "bottom";
  if (vertical ? prev.x !== j.x : prev.y !== j.y) return null;
  const pts = [...bp, t];
  if (!clear(pts, c.obstacles)) return null;
  if (pathsOverlap(pts, rectOutline(c.source)) || others.some((o) => pathsOverlap(pts, o))) return null;
  const routed: BundledRoute = {
    points: pts,
    svgPath: `${branch.svgPath}L${t.x} ${t.y}`,
    sourceSide: branch.sourceSide,
    targetSide: side,
    trunk: Math.hypot(t.x - j.x, t.y - j.y),
    branchRadius: branch.cornerRadius,
  };
  // The label goes on the branch: on the trunk, labels of lines sharing it would overlap.
  if (branch.labelAnchor) routed.labelAnchor = branch.labelAnchor;
  return routed;
}

function same(a: Vec2, b: Vec2): boolean {
  return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
}

/** Outward distance from the destination side to the start box's near side. Negative: behind it. */
function gapBeyond(src: Rect, tgt: Rect, side: Side): number {
  switch (side) {
    case "top":
      return tgt.y - (src.y + src.h);
    case "bottom":
      return src.y - (tgt.y + tgt.h);
    case "left":
      return tgt.x - (src.x + src.w);
    case "right":
      return src.x - (tgt.x + tgt.w);
  }
}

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

/** Whether the line going out from `t` toward `side` (where the trunk lies) passes through a box. */
function onRay(o: Rect, t: Vec2, side: Side): boolean {
  return side === "top" || side === "bottom" ? o.x < t.x && t.x < o.x + o.w : o.y < t.y && t.y < o.y + o.h;
}

function clear(pts: readonly Vec2[], obstacles: readonly Rect[]): boolean {
  for (const o of obstacles) {
    const m = CLEAR_MARGIN;
    const r = { x: o.x - m, y: o.y - m, w: o.w + m * 2, h: o.h + m * 2 };
    for (let k = 1; k < pts.length; k++) if (segmentEntersRect(pts[k - 1]!, pts[k]!, r)) return false;
  }
  return true;
}
