/**
 * Keeping lines apart: slides segments of settled orthogonal paths sideways until no two lines share a
 * straight stretch.
 *
 * ## Why it exists
 *
 * The router draws one line at a time from the boxes alone. Every line that passes the same box is
 * offered the same few grid coordinates, and lines leaving one side aim at similar points of the
 * border, so unrelated lines end up on top of each other and a reader cannot tell which goes where.
 * The router is pure geometry per line and stays that way; this pass is the only place that compares
 * lines.
 *
 * ## How
 *
 * Lines are placed one after another: first those that may not move (waypoints, straight and bezier
 * lines, fan-in bundles), then the rest in document order. A line that keeps [[LANE_GAP]] from the
 * lines placed before it is left **exactly** as it was. Otherwise each of its segments may slide
 * sideways to a position one lane (or half a lane) beside a placed line, or one lane beside a border.
 * The number of bends does not grow and the line stays on the same sides of its boxes, so a path is one
 * number per segment, and the cost of a segment depends only on itself and its two neighbors. The
 * cheapest combination is therefore found exactly, by dynamic programming along the line.
 *
 * Two lines that were on top of each other sometimes cannot be parted without a crossing by moving the
 * later one alone (request and response between the same two boxes). In that case only, the earlier
 * line of the pair is placed once more, beside the later one.
 *
 * ## What it guarantees
 *
 * - Same input, same output. Under `others: hide` the caller passes the same lines as under `dim`.
 * - The order of the document decides who gives way: a line added at the end goes around the lines
 *   already there. One of those moves only if the new line ran on top of it and would now cross it, or
 *   if the new line may not move itself. Lines that were touching neither keep their path.
 * - Running through a box costs more than any overlap, so separating never sends a line through one.
 * - Overlapping costs more than anything else. It remains only where there is no free lane: both lines
 *   may not move, or a side or corridor is full even at half a lane each.
 *
 * ## Lines and text
 *
 * At the end, a line that runs through a container title ([[separateLines]]) or through the label of another
 * line ([[slideOff]], once the labels have their places) slides off it in the same way, around all other
 * lines. It stays if that would take a crossing, an overlap or a long way.
 *
 * It only slides: it never adds a bend or chooses another way around a box. Crossings are avoided where
 * a lane allows it, but one that two lines on top of each other were hiding can become visible.
 */
import type { Rect, Side, Vec2 } from "@archflow/core";
import { countCrossings, inset, segments } from "./geometry.js";
import { enters } from "./ownership.js";
import { commonTail, straighten, withoutTail } from "./trunk.js";

/**
 * Distance between lanes (px), center to center: an arrowhead is 9px across, so two arrows side by
 * side on one border still show background between them.
 */
export const LANE_GAP = 12;
/** Nearer than this (px), strokes of the usual widths touch and two lines read as one. */
const TOUCH = 3;
/** Two lines this near may run side by side for this long (px): shorter is a passing corner. */
const SHORT = 6;
/** Distance (px) kept from boxes, and at the ends of a side from the rounded corners. */
const BOX_CLEAR = 6;
const CORNER_CLEAR = 12;
/** A moved line keeps this much (px) straight in front of a box, for the arrowhead, or else pays. */
const STUB = 12;
const MIN_STUB = 6;
/** Positions tried per segment. The nearest ones are kept. */
const MAX_LANES = 13;

/**
 * Costs, in px of extra line length. Only their order matters: through a box ≫ on top of a line ≫ on
 * top of a box border ≫ hugging a box > crossing > narrow lane > small jog > moving at all.
 */
const COST_BOX = 1e6;
const COST_OVERLAP = 1e4;
const COST_BORDER = 2e3;
const COST_TIGHT = 200;
const COST_CROSSING = 150;
/** At half a lane. Grows as lines get closer. */
const COST_NARROW = 50;
const COST_JOG = 20;
const COST_MOVE = 1;
/**
 * Through a text. A title is worth less than a crossing, so a line goes no farther out of its way than that.
 * A label that is struck through is not only harder to read, it may also be taken for the other line's.
 */
const COST_TITLE = 140;
const COST_LABEL = 1000;
/** Distance (px) between a line and the text it slid off. */
const TEXT_CLEAR = 6;
/** A line may graze this much (px) of a text. The same inset as W409. */
const GRAZE = 2;

export interface Line {
  points: readonly Vec2[];
  /** What a line that may move has to respect. null: the line stays as it is. */
  free: LineContext | null;
  /**
   * The same for a line of a bundle. It stays where it was drawn, except that its own part may slide off a
   * text it runs through.
   */
  branch?: LineContext | null;
}

export interface LineContext {
  source: Rect;
  target: Rect;
  sourceSide: Side;
  targetSide: Side;
  /** Boxes the line must not run through (the router's list: without the ends and their relatives). */
  obstacles: readonly Rect[];
  /** Containers around the ends. The line crosses their borders but should not run along them. */
  frames: readonly Rect[];
  /** Length (px) at the target end that stays in place: the trunk the line shares with its bundle. */
  trunk?: number;
  /** Ends on a corner of a diamond: a line that slides along the side would leave the shape. */
  sourceFixed?: boolean;
  targetFixed?: boolean;
}

/** A text on the canvas that lines should not run through. */
export interface Text {
  /** All the room it may take. */
  rect: Rect;
  /** The part that certainly has text in it. */
  core: Rect;
}

/** An axis-parallel segment: `at` on its own axis, from `lo` to `hi` along the other. */
interface Seg {
  /** true: horizontal, so `at` is a y and `lo`..`hi` are x. */
  h: boolean;
  at: number;
  lo: number;
  hi: number;
}

/**
 * @param lines all lines of the picture in document order
 * @param titles the container titles
 * @returns index → new points, for the lines that moved
 */
export function separateLines(lines: readonly Line[], titles: readonly Text[] = []): Map<number, Vec2[]> {
  const out = new Map<number, Vec2[]>();
  const drawn = lines.map((l) => segsOf(l.points));
  /** Where each line lies now. */
  const segs = [...drawn];
  const placed = [...lines.keys()].filter((i) => lines[i]!.free === null);
  /** Places line `k` beside all other placed lines. */
  const move = (k: number): void => {
    const { points, free } = lines[k]!;
    if (free === null) return;
    const moved = place(out.get(k) ?? points, free, placed.filter((o) => o !== k).flatMap((o) => segs[o]!));
    if (moved === null) return;
    out.set(k, moved);
    segs[k] = segsOf(moved);
  };

  for (const [i, l] of lines.entries()) {
    if (l.free === null) continue;
    const near = placed.some((k) => runsBeside(drawn[i]!, segs[k]!));
    // The lines this one was drawn on top of. A crossing with one of them is this pass's own doing: the
    // earlier line has moved aside into the way.
    const under = placed.filter((k) => runsBeside(drawn[i]!, drawn[k]!));
    placed.push(i);
    if (near || under.some((k) => crosses(segs[i]!, segs[k]!))) move(i);
    for (const k of under) if (crosses(segs[i]!, segs[k]!)) move(k);
  }

  for (const [i, { points, free, branch }] of lines.entries()) {
    const ctx = free ?? branch;
    const now = out.get(i) ?? points;
    if (!ctx || throughTexts(now, titles) === 0) continue;
    const others = lines.flatMap((l, k) => (k === i ? [] : [out.get(k) ?? l.points]));
    const moved = slideOff(now, ctx, others, titles, COST_TITLE);
    if (moved !== null) out.set(i, moved);
  }
  return out;
}

/** Slides a line off the labels it runs through, if there is a way like the one for titles. */
export function slideOffLabels(
  points: readonly Vec2[],
  ctx: LineContext,
  others: readonly (readonly Vec2[])[],
  labels: readonly Rect[],
): Vec2[] | null {
  // Touching is as bad as running through, so the part to stay out of is a little larger than the label.
  return slideOff(points, ctx, others, labels.map((r) => ({ rect: r, core: inset(r, -2 * GRAZE)! })), COST_LABEL);
}

/** Null if the line stays: no way runs through fewer texts without crossing the other lines more often. */
function slideOff(
  drawn: readonly Vec2[],
  ctx: LineContext,
  lines: readonly (readonly Vec2[])[],
  texts: readonly Text[],
  cost: number,
): Vec2[] | null {
  // The junction of a bundle is a point in the middle of a straight run. What the others share with this
  // line from there on is not in its way.
  const points = ctx.trunk ? straighten(drawn) : drawn;
  const shared = ctx.trunk ? lines.map((l) => commonTail(points, l)) : [];
  const others = ctx.trunk ? lines.map((l, k) => withoutTail(l, shared[k]!)) : lines;
  // Two branches can meet before the junction. That part has to stay as well, or it is no longer shared.
  const limits = ctx.trunk ? { ...ctx, trunk: shared.reduce((a, b) => Math.max(a, b), ctx.trunk) } : ctx;
  const moved = place(points, limits, others.flatMap(segsOf), { all: texts, struck: struckBy(points, texts), cost });
  if (moved === null || throughTexts(moved, texts) >= throughTexts(points, texts)) return null;
  const crossings = (p: readonly Vec2[]): number => others.reduce((n, o) => n + countCrossings(p, o), 0);
  return crossings(moved) > crossings(points) ? null : moved;
}

function struckBy(points: readonly Vec2[], texts: readonly Text[]): Text[] {
  const segs = segments(points);
  return texts.filter((t) => {
    const r = inset(t.core, GRAZE);
    return r !== undefined && enters(segs, r);
  });
}

const throughTexts = (points: readonly Vec2[], texts: readonly Text[]): number => struckBy(points, texts).length;

/** The axis-parallel segments of a path. Diagonal ones cannot run along an orthogonal line. */
function segsOf(points: readonly Vec2[]): Seg[] {
  const out: Seg[] = [];
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1]!;
    const b = points[k]!;
    if (a.y === b.y && a.x !== b.x) out.push({ h: true, at: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) });
    else if (a.x === b.x && a.y !== b.y) out.push({ h: false, at: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) });
  }
  return out;
}

/** What two parallel segments at distance `d` cost when they run side by side for `len`. */
function besideCost(d: number, len: number): number {
  // Lines that end where another begins on the same straight line look connected.
  if (d < TOUCH) return len > -SHORT ? COST_OVERLAP + Math.max(0, len) : 0;
  return d < LANE_GAP - 1e-6 && len > SHORT ? COST_NARROW * (LANE_GAP / d - 1) : 0;
}

/** Whether some segment of a line runs on top of, or nearer than a lane to, one of `others`. */
function runsBeside(line: readonly Seg[], others: readonly Seg[]): boolean {
  return line.some((s) =>
    others.some((o) => o.h === s.h && besideCost(Math.abs(o.at - s.at), Math.min(o.hi, s.hi) - Math.max(o.lo, s.lo)) > 0),
  );
}

function crosses(a: readonly Seg[], b: readonly Seg[]): boolean {
  return a.some((s) => b.some((o) => o.h !== s.h && o.lo < s.at && s.at < o.hi && s.lo < o.at && o.at < s.hi));
}

/** A box seen by a segment: its two borders parallel to the segment, and its extent along it. */
function facing(r: Rect, h: boolean): { near: number; far: number; lo: number; hi: number } {
  return h
    ? { near: r.y, far: r.y + r.h, lo: r.x, hi: r.x + r.w }
    : { near: r.x, far: r.x + r.w, lo: r.y, hi: r.y + r.h };
}

const isVertical = (side: Side): boolean => side === "top" || side === "bottom";

interface Texts {
  all: readonly Text[];
  /** Those the line runs through now. */
  struck: readonly Text[];
  /** What running through one costs. */
  cost: number;
}
const NO_TEXTS: Texts = { all: [], struck: [], cost: 0 };

/** The cheapest path for one line beside the placed ones, or null if it has it already. */
function place(points: readonly Vec2[], ctx: LineContext, placed: readonly Seg[], texts = NO_TEXTS): Vec2[] | null {
  const segs = segsOf(points);
  const n = segs.length;
  // Only a clean staircase is understood: alternating axes, perpendicular to the sides at both ends.
  if (n === 0 || n !== points.length - 1) return null;
  for (let i = 1; i < n; i++) if (segs[i]!.h === segs[i - 1]!.h) return null;
  if (segs[0]!.h === isVertical(ctx.sourceSide) || segs[n - 1]!.h === isVertical(ctx.targetSide)) return null;

  // Fixed coordinates at both ends: the border each end attaches to, along the end segment.
  const start = segs[0]!.h ? points[0]!.x : points[0]!.y;
  const end = segs[n - 1]!.h ? points[n]!.x : points[n]!.y;
  // How much of each segment belongs to the trunk.
  const held: number[] = new Array<number>(n).fill(0);
  for (let i = n - 1, rest = ctx.trunk ?? 0; i >= 0 && rest > 0; i--) {
    held[i] = Math.min(rest, segs[i]!.hi - segs[i]!.lo);
    rest -= held[i]!;
  }
  const lanes = segs.map((s, i) => (held[i]! > 0 ? [s.at] : lanesFor(s, i, n, ctx, placed, texts)));
  const costs = segs.map((s, i) =>
    lanes[i]!.map((at) => segmentCost(s, i, n, at, held[i]!, points, ctx, placed, texts)));

  // best[a][b]: cheapest way to lay segments 0..i with segment i on lane a and segment i+1 on lane b.
  // from[i][a][b]: the lane of segment i−1 in that solution.
  const from: number[][][] = [];
  let best: number[][] = [];
  for (let i = 0; i < n; i++) {
    const prev = i === 0 ? [start] : lanes[i - 1]!;
    const next = i === n - 1 ? [end] : lanes[i + 1]!;
    const cur: number[][] = [];
    const back: number[][] = [];
    for (let a = 0; a < lanes[i]!.length; a++) {
      const row: number[] = [];
      const rowBack: number[] = [];
      const cost = costs[i]![a]!;
      for (let b = 0; b < next.length; b++) {
        let min = Infinity;
        let arg = 0;
        for (let p = 0; p < prev.length; p++) {
          const before = i === 0 ? 0 : best[p]![a]!;
          if (before >= min) continue;
          const c = before + cost(prev[p]!, next[b]!);
          if (c < min) {
            min = c;
            arg = p;
          }
        }
        row.push(min);
        rowBack.push(arg);
      }
      cur.push(row);
      back.push(rowBack);
    }
    best = cur;
    from.push(back);
  }

  let lane = 0;
  for (let a = 1; a < best.length; a++) if (best[a]![0]! < best[lane]![0]!) lane = a;
  if (!Number.isFinite(best[lane]![0]!)) return null;
  const at: number[] = new Array<number>(n);
  let after = 0;
  for (let i = n - 1; i >= 0; i--) {
    at[i] = lanes[i]![lane]!;
    const p = from[i]![lane]![after]!;
    after = lane;
    lane = p;
  }
  if (at.every((v, i) => v === segs[i]!.at)) return null;
  return corners(segs, at, start, end);
}

/**
 * The polyline of segments lying at `at`. Segments that shrank to nothing disappear. null if the line
 * would double back on itself.
 */
function corners(segs: readonly Seg[], at: readonly number[], start: number, end: number): Vec2[] | null {
  const n = segs.length;
  const out: Vec2[] = [];
  for (let k = 0; k <= n; k++) {
    const i = Math.min(k, n - 1);
    // Corner k lies on segment i, where segment k−1 (or the border) cuts it.
    const along = k === 0 ? start : k === n ? end : at[k - 1]!;
    const p = segs[i]!.h ? { x: along, y: at[i]! } : { x: at[i]!, y: along };
    const b = out[out.length - 1];
    if (b && b.x === p.x && b.y === p.y) continue;
    const a = out[out.length - 2];
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) {
      if ((b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y) < 0) return null;
      out.pop();
    }
    out.push(p);
  }
  return out;
}

/**
 * Positions worth trying for a segment: where it is, one lane or half a lane beside each placed line
 * near it, and one lane beside each border near it. An end segment stays on the border of its box,
 * clear of the corners. Nearest first, so the first of several equally cheap solutions is the one that
 * moves least.
 */
function lanesFor(
  s: Seg,
  i: number,
  n: number,
  ctx: LineContext,
  placed: readonly Seg[],
  { struck }: Texts,
): number[] {
  if ((i === 0 && ctx.sourceFixed) || (i === n - 1 && ctx.targetFixed)) return [s.at];
  let min = -Infinity;
  let max = Infinity;
  const attach = (r: Rect): void => {
    const { near, far } = facing(r, s.h);
    const clear = Math.min(CORNER_CLEAR, (far - near) / 4);
    min = Math.max(min, near + clear);
    max = Math.min(max, far - clear);
  };
  if (i === 0) attach(ctx.source);
  if (i === n - 1) attach(ctx.target);

  const reach = MAX_LANES * LANE_GAP;
  const found = new Set<number>();
  const beside = (at: number, lo: number, hi: number, gaps: readonly number[]): void => {
    if (Math.abs(at - s.at) > reach || lo > s.hi + reach || hi < s.lo - reach) return;
    for (const d of gaps) for (const v of [at - d, at + d]) if (v >= min && v <= max && v !== s.at) found.add(v);
  };
  for (const p of placed) if (p.h === s.h) beside(p.at, p.lo, p.hi, [LANE_GAP, LANE_GAP / 2]);
  for (const r of [...ctx.obstacles, ...ctx.frames]) {
    const { near, far, lo, hi } = facing(r, s.h);
    beside(near, lo, hi, [LANE_GAP]);
    beside(far, lo, hi, [LANE_GAP]);
  }
  const near = [...found].sort((a, b) => Math.abs(a - s.at) - Math.abs(b - s.at) || a - b);
  const lanes = [s.at, ...near.slice(0, MAX_LANES - 1)];
  // Beside the texts in the way, however far: that is what the line is being moved for.
  for (const { rect } of struck) {
    const { near: before, far: after } = facing(rect, s.h);
    for (const v of [before - TEXT_CLEAR, after + TEXT_CLEAR]) {
      if (v >= min && v <= max && !lanes.includes(v)) lanes.push(v);
    }
  }
  return lanes;
}

/**
 * The cost of segment `i` lying at `at`, as a function of where its neighbors cut it. What does not
 * depend on the neighbors is worked out once.
 */
function segmentCost(
  s: Seg,
  i: number,
  n: number,
  at: number,
  held: number,
  points: readonly Vec2[],
  ctx: LineContext,
  placed: readonly Seg[],
  texts: Texts,
): (from: number, to: number) => number {
  const moved = COST_MOVE * Math.abs(at - s.at);
  const beside: { lo: number; hi: number; d: number }[] = [];
  const across: number[] = [];
  for (const p of placed) {
    if (p.h === s.h) {
      const d = Math.abs(p.at - at);
      if (d < LANE_GAP - 1e-6) beside.push({ lo: p.lo, hi: p.hi, d });
    } else if (p.lo < at && at < p.hi) across.push(p.at);
  }

  // Boxes as spans on this segment's own line: [lo, hi, cost of touching].
  const spans: [number, number, number][] = [];
  const box = (r: Rect, solid: boolean): void => {
    const { near, far, lo, hi } = facing(r, s.h);
    const d = Math.min(Math.abs(at - near), Math.abs(at - far));
    if (solid && at > near && at < far) spans.push([lo, hi, COST_BOX]);
    else if (d < TOUCH) spans.push([lo, hi, COST_BORDER]);
    else if (d < BOX_CLEAR) spans.push([lo, hi, COST_TIGHT]);
  };
  for (const r of ctx.obstacles) box(r, true);
  if (i > 0) box(ctx.source, true);
  if (i < n - 1) box(ctx.target, true);
  for (const r of ctx.frames) box(r, false);
  for (const t of texts.all) {
    const core = facing(t.core, s.h);
    const all = facing(t.rect, s.h);
    if (at > core.near + GRAZE && at < core.far - GRAZE) spans.push([core.lo + GRAZE, core.hi - GRAZE, texts.cost]);
    else if (at > all.near && at < all.far) spans.push([all.lo, all.hi, COST_JOG]);
  }

  // Which way the segment runs now, and how long it is. An end segment must keep pointing away from its
  // box, with room for the arrowhead if it had it.
  const run = s.h ? points[i + 1]!.x - points[i]!.x : points[i + 1]!.y - points[i]!.y;
  const dir = Math.sign(run);
  const isEnd = i === 0 || i === n - 1;
  const minStub = held > 0 ? held : Math.min(MIN_STUB, Math.abs(run));
  const stub = Math.min(STUB, Math.abs(run));
  return (from, to) => {
    const len = Math.abs(to - from);
    if ((isEnd || held > 0) && (to - from) * dir < minStub - 1e-6) return Infinity;
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    let c = len + moved;
    if (isEnd && len < stub - 1e-6) c += COST_TIGHT;
    if (len > 0 && len < STUB) c += COST_JOG;
    if (len === 0) return c;
    for (const p of beside) c += besideCost(p.d, Math.min(hi, p.hi) - Math.max(lo, p.lo));
    for (const x of across) if (x > lo && x < hi) c += COST_CROSSING;
    for (const [near, far, cost] of spans) if (lo < far && hi > near) c += cost;
    return c;
  };
}

/**
 * Where a point of the old path ends up on the new one: the same share of the same segment. Used for
 * the label anchor, so a label moves with its line and no further. Undefined if the point was not on
 * the path or its segment is gone.
 */
export function carryPoint(p: Vec2, before: readonly Vec2[], after: readonly Vec2[]): Vec2 | undefined {
  if (before.length !== after.length) return undefined;
  for (let k = 1; k < before.length; k++) {
    const a = before[k - 1]!;
    const b = before[k]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len === 0) continue;
    const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (len * len);
    if (t < 0 || t > 1 || Math.hypot(a.x + (b.x - a.x) * t - p.x, a.y + (b.y - a.y) * t - p.y) > 0.5) continue;
    const c = after[k - 1]!;
    const d = after[k]!;
    return { x: c.x + (d.x - c.x) * t, y: c.y + (d.y - c.y) * t };
  }
  return undefined;
}
