/**
 * Placing edge labels: moves the labels that are in the way of something to a free place by their line.
 *
 * ## Why it exists
 *
 * The router puts a label in the middle of its own line, knowing nothing about other lines, boxes or
 * labels. The label is drawn on an opaque background, so in a tight place it covers a box, hides another
 * label, is crossed by a foreign line, or swallows a line shorter than itself. Only the scene sees the
 * whole picture, and only after [[separate]] has settled where the lines lie.
 *
 * ## How
 *
 * A label whose place has no defect stays **exactly** where the router put it. The defects are those of
 * the diagnostics W404 (box, other label) and W409 (foreign line), judged by the same formulas, and three
 * more that no diagnostic reports: the label covers a container title, one of its own arrowheads, or the
 * trunk it shares with other lines. Of two labels that are fine except that they overlap each other, the
 * earlier one in the document stays.
 *
 * The remaining labels are placed one by one in document order, around everything already placed. Three
 * kinds of place are tried, and a later kind only if no earlier one is free of defects:
 *
 * 1. On the line, along every straight stretch of its own part (without a trunk), not covering a bend.
 * 2. Right beside the line, [[BESIDE_GAP]] away from it. The line then runs unbroken, which is what a line
 *    shorter than its label needs.
 * 3. On a bend, or up to [[MAX_DETACH]] off the line, with no foreign line in between. When even the strip
 *    beside a short line is taken by the boxes at its ends, this is the nearest place above or below them.
 *
 * Within a kind, the place nearest to where the router put the label wins. Distance from other lines and
 * labels, and container borders left visible, count as some px of distance. So does being nearer to a
 * foreign line than to the own one, which counts most: such a label is read as the foreign line's.
 *
 * ## What it guarantees
 *
 * - Same input, same output. Under `others: hide` the caller passes the same lines as under `dim`.
 * - A label never ends up with a worse defect than it had. If every place has one, the least bad is
 *   taken: on another line before on a box or a label, and on those as little as possible.
 * - Adding or removing a line moves the label of another one only if the two lines or their labels meet,
 *   or if the freed or taken room decides where an already displaced label goes.
 *
 * It moves labels only, never lines. So where a layout leaves no room for a label, the defect stays.
 */
import { MARKER_SHAPES } from "@archflow/core";
import type { ArrowMarker, Rect, Size, Vec2 } from "@archflow/core";
import { inset, overlapArea, segmentEntersRect, segments } from "./geometry.js";
import { sharedTrunk, straighten, withoutTail, type TrunkLine } from "./trunk.js";

/** A foreign line may graze this much (px) of the label's padding. The same inset as W402 and W409. */
export const STRIKE_INSET = 2;
/** Distance (px) between a line and the background of a label beside it: half an arrowhead fits in between. */
export const BESIDE_GAP = 5;
/** How far (px) a label may be from its line on top of [[BESIDE_GAP]]. Farther reads as unrelated. */
export const MAX_DETACH = 48;
/** Length (px) at an end of the line that stays visible: the marker, or this much line where there is none. */
const TAIL_CLEAR = 6;
/** Nearer than this (px) to a foreign line or another label, it is less clear what belongs to what. */
const CROWDED = 6;
/** Distance (px) between places tried along a line, and away from it. */
const STEP = 4;
const DETACH_STEP = 4;
/** A label beside a stretch is next to at least this much (px) of it, or to all of a shorter stretch. */
const MIN_BESIDE = 16;

/**
 * Costs of defects. Any defect outweighs the kind of place, and that outweighs every distance. On another
 * line is bad, but away from the own line with a foreign one in between is worse: it reads as the foreign
 * line's label, which is wrong and not just ugly.
 */
const COST_COVER = 4e6;
/** On top of [[COST_COVER]], by the share of the label that lies on the box or the other label. */
const COST_COVERED = 1.6e7;
const COST_SEVERED = 6e6;
const COST_STRIKE = 3e6;
const COST_END = 2e6;
const COST_TITLE = 1e6;
const COST_TRUNK = 1e6;
/** Lowest cost that is a defect. */
const DEFECT = 1e6;
/**
 * Added for the kind of place. A label covering a bend of its own line leaves two loose ends, so a place
 * beside the line is better, if there is one.
 */
const COST_BESIDE = 1e4;
const COST_BEND = 1.5e4;
const COST_DETACHED = 4e4;
/** The kinds of place, cheapest first, with the distances (px) from the line beyond [[BESIDE_GAP]]. */
const KINDS: readonly Kind[] = [
  { cost: 0, off: null },
  { cost: COST_BESIDE, off: [0] },
  { cost: COST_DETACHED, off: Array.from({ length: MAX_DETACH / DETACH_STEP }, (_, k) => (k + 1) * DETACH_STEP) },
];

/** In px of distance from the place the router chose. */
const COST_CROWDED = 30;
/** By the share of the stretch that the label beside or off it is not next to. */
const COST_LOOSE = 200;
/** For a label touching a foreign line but not its own. Falls to 0 where both are equally far away. */
const COST_MISREAD = 600;
/** A detached label is off more by being away from its line than by sliding along it. */
const DETACH_WEIGHT = 4;

export interface LabelLine extends TrunkLine {
  /** The place the router (or [[separate]]) chose. Without one there is nothing to place. */
  anchor: Vec2 | undefined;
  /** Size of the label background, null for a line without a label. */
  label: Size | null;
  /**
   * The label stays: a merge badge, whose offset from the anchor is up to each renderer, or a curve, whose
   * `points` are only its ends, so places along it are not known.
   */
  fixed: boolean;
}

export interface LabelScene {
  /** Leaf boxes and collapsed containers: a label on one hides its text or border. */
  boxes: readonly Rect[];
  /** Title texts of the expanded containers. */
  titles: readonly Rect[];
  /** Expanded containers. A label may lie on their border but better does not. */
  frames: readonly Rect[];
  /** Everything drawn but the labels. */
  extent: Rect;
}

type Segment = readonly [Vec2, Vec2];

/** What a label must keep clear of, worked out once per label. */
interface Surroundings {
  size: Size;
  /** Foreign lines, each without the trunk it shares with this one. */
  foreign: readonly Segment[][];
  trunk: readonly Segment[];
  /** The ends of the own line that stay visible. */
  ends: readonly Segment[];
  /** The own line. */
  own: readonly Segment[];
}

interface Kind {
  cost: number;
  /** null: on the line. */
  off: readonly number[] | null;
}

interface Place {
  at: Vec2;
  /** The part of the cost that is known without looking at the picture. */
  base: number;
  /** The own stretch the label belongs to. */
  stretch: Segment;
  /** Distance (px) from the line, 0 on it. */
  away: number;
}

/**
 * @param lines all lines of the picture in document order
 * @returns index → new center of the label, for the labels that moved
 */
export function placeLabels(lines: readonly LabelLine[], scene: LabelScene): Map<number, Vec2> {
  const out = new Map<number, Vec2>();
  const placed: Rect[] = [];
  const waiting: { i: number; anchor: Vec2; around: Surroundings }[] = [];

  // Labels that are fine where they are come first, whatever their position in the document: a label
  // that has to move must not take the place of one that does not.
  const fixed = lines.filter((l) => l.fixed && l.label && l.anchor);
  for (const l of fixed) placed.push(rectAt(l.anchor!, l.label!));
  for (const [i, l] of lines.entries()) {
    if (l.fixed || !l.label || !l.anchor) continue;
    const around = surroundings(lines, i, l.label);
    const r = rectAt(l.anchor, l.label);
    if (defects(r, around, scene, placed) === 0) placed.push(r);
    else waiting.push({ i, anchor: l.anchor, around });
  }

  for (const { i, anchor, around } of waiting) {
    const at = bestPlace(lines[i]!, anchor, around, scene, placed);
    placed.push(rectAt(at, around.size));
    if (at !== anchor) out.set(i, at);
  }
  return out;
}

function rectAt(c: Vec2, s: Size): Rect {
  return { x: c.x - s.w / 2, y: c.y - s.h / 2, w: s.w, h: s.h };
}

const endClear = (marker: ArrowMarker): number => (marker === "none" ? TAIL_CLEAR : MARKER_SHAPES[marker].length);

function surroundings(lines: readonly LabelLine[], i: number, size: Size): Surroundings {
  const line = lines[i]!;
  let trunk = 0;
  const foreign: Segment[][] = [];
  for (const [k, o] of lines.entries()) {
    if (k === i) continue;
    const shared = sharedTrunk(line, o);
    trunk = Math.max(trunk, shared);
    foreign.push(segments(withoutTail(o.points, shared)));
  }
  const own = straighten(line.points);
  const back = [...own].reverse();
  return {
    size,
    foreign,
    trunk: trunk > 0 ? segments(head(back, trunk)) : [],
    ends: [
      ...segments(head(own, endClear(line.style.arrowStart))),
      ...segments(head(back, endClear(line.style.arrowEnd))),
    ],
    own: segments(withoutTail(own, trunk)),
  };
}

/** The first `len` px of a polyline. */
function head(pts: readonly Vec2[], len: number): Vec2[] {
  const out = pts.slice(0, 1);
  for (let k = 1; k < pts.length && len > 0; k++) {
    const a = pts[k - 1]!;
    const b = pts[k]!;
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const t = d === 0 ? 1 : Math.min(1, len / d);
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    len -= d;
  }
  return out;
}

/** Whether one of the segments runs through `r`. Most are far away, so those are ruled out cheaply first. */
function enters(segs: readonly Segment[], r: Rect): boolean {
  for (const [a, b] of segs) {
    if (a.x <= r.x && b.x <= r.x) continue;
    if (a.y <= r.y && b.y <= r.y) continue;
    if (a.x >= r.x + r.w && b.x >= r.x + r.w) continue;
    if (a.y >= r.y + r.h && b.y >= r.y + r.h) continue;
    if (segmentEntersRect(a, b, r)) return true;
  }
  return false;
}

/**
 * Cost of what the label at `r` covers, or is struck by. 0: nothing wrong. Gives up at `limit`: most
 * places tried are on a box, and there is no need to know how much worse than the best one they are.
 */
function defects(
  r: Rect,
  { foreign, trunk, ends }: Surroundings,
  { boxes, titles }: LabelScene,
  placed: readonly Rect[],
  limit = Infinity,
): number {
  let c = 0;
  // By area: in a gap lower than the label, grazing the boxes on both sides beats lying on one of them.
  for (const b of boxes) c += coverCost(r, b);
  for (const p of placed) c += coverCost(r, p);
  if (c >= limit) return c;
  for (const t of titles) if (overlapArea(r, t) > 0) c += COST_TITLE;
  if (enters(ends, r)) c += COST_END;
  const text = inset(r, STRIKE_INSET);
  if (text === undefined) return c;
  if (enters(trunk, text)) c += COST_TRUNK;
  for (const o of foreign) if (enters(o, text)) c += COST_STRIKE;
  return c;
}

function coverCost(r: Rect, o: Rect): number {
  const area = overlapArea(r, o);
  return area > 0 ? COST_COVER + (COST_COVERED * area) / (r.w * r.h) : 0;
}

/** What makes one place without defects better than another. */
function unease(p: Place, r: Rect, around: Surroundings, scene: LabelScene, placed: readonly Rect[]): number {
  let c = 0;
  const wide = inset(r, -CROWDED)!;
  for (const o of around.foreign) if (enters(o, wide)) c += COST_CROWDED;
  for (const o of placed) if (overlapArea(wide, o) > 0) c += COST_CROWDED;
  // Outside the picture, a label makes it larger.
  const { x, y, w, h } = scene.extent;
  c += Math.max(0, x - r.x, r.x + r.w - x - w) + Math.max(0, y - r.y, r.y + r.h - y - h);
  // The background cuts a gap into a container border: as bad as the gap is long.
  for (const f of scene.frames) c += borderInside(f, r);
  for (const s of around.own) {
    if (s === p.stretch) continue;
    if (segmentEntersRect(s[0], s[1], r)) c += COST_BEND;
    else if (segmentEntersRect(s[0], s[1], wide)) c += COST_CROWDED;
  }
  if (p.away > 0) {
    let near = p.away;
    for (const o of around.foreign) for (const s of o) near = Math.min(near, distance(s, r, near));
    c += COST_MISREAD * (1 - near / p.away);
  }
  if (p.away > BESIDE_GAP) {
    const between = spanned(r, p.stretch);
    if (around.foreign.some((o) => enters(o, between))) c += COST_SEVERED;
    for (const o of placed) if (overlapArea(between, o) > 0) c += COST_SEVERED;
  }
  return c;
}

/** Distance (px) from a segment to a rectangle, or `limit` if it is at least that. */
function distance([a, b]: Segment, r: Rect, limit: number): number {
  // Between the bounding boxes: exact for the horizontal and vertical lines, a lower bound for others.
  const gap = Math.hypot(
    Math.max(0, r.x - Math.max(a.x, b.x), Math.min(a.x, b.x) - r.x - r.w),
    Math.max(0, r.y - Math.max(a.y, b.y), Math.min(a.y, b.y) - r.y - r.h),
  );
  if (gap >= limit || a.x === b.x || a.y === b.y) return Math.min(gap, limit);
  if (segmentEntersRect(a, b, r)) return 0;
  // Apart from each other, the nearest points are an end of the segment or a corner of the rectangle.
  let min = limit;
  for (const p of [a, b]) {
    min = Math.min(min, Math.hypot(Math.max(0, r.x - p.x, p.x - r.x - r.w), Math.max(0, r.y - p.y, p.y - r.y - r.h)));
  }
  const d = { x: b.x - a.x, y: b.y - a.y };
  for (const x of [r.x, r.x + r.w]) {
    for (const y of [r.y, r.y + r.h]) {
      const t = Math.max(0, Math.min(1, ((x - a.x) * d.x + (y - a.y) * d.y) / (d.x * d.x + d.y * d.y)));
      min = Math.min(min, Math.hypot(a.x + d.x * t - x, a.y + d.y * t - y));
    }
  }
  return min;
}

/** Length of the border of `f` that lies inside `r`. */
function borderInside(f: Rect, r: Rect): number {
  const w = Math.min(f.x + f.w, r.x + r.w) - Math.max(f.x, r.x);
  const h = Math.min(f.y + f.h, r.y + r.h) - Math.max(f.y, r.y);
  if (w <= 0 || h <= 0) return 0;
  let len = 0;
  for (const y of [f.y, f.y + f.h]) if (y > r.y && y < r.y + r.h) len += w;
  for (const x of [f.x, f.x + f.w]) if (x > r.x && x < r.x + r.w) len += h;
  return len;
}

/** The rectangle between a label and the nearest point of its stretch, as wide as the label. */
function spanned(r: Rect, [a, b]: Segment): Rect {
  const cx = Math.max(Math.min(a.x, b.x), Math.min(Math.max(a.x, b.x), r.x + r.w / 2));
  const cy = Math.max(Math.min(a.y, b.y), Math.min(Math.max(a.y, b.y), r.y + r.h / 2));
  const x = Math.min(r.x, cx);
  const y = Math.min(r.y, cy);
  return { x, y, w: Math.max(r.x + r.w, cx) - x, h: Math.max(r.y + r.h, cy) - y };
}

/** The cheapest place. The router's own comes first and wins ties. */
function bestPlace(
  line: LabelLine,
  anchor: Vec2,
  around: Surroundings,
  scene: LabelScene,
  placed: readonly Rect[],
): Vec2 {
  let best = anchor;
  const here = rectAt(anchor, around.size);
  const was = defects(here, around, scene, placed);
  let min = was;
  // Cheapest first by the part known in advance, so the search ends at the first place good enough.
  for (const kind of KINDS) {
    if (kind.cost >= min) break;
    const places = candidates(line, anchor, around, kind).sort((a, b) => a.base - b.base);
    for (const p of places) {
      if (p.base >= min) break;
      const r = rectAt(p.at, around.size);
      const wrong = defects(r, around, scene, placed, min - p.base);
      if (p.base + wrong >= min) continue;
      const c = p.base + wrong + unease(p, r, around, scene, placed);
      if (c < min) {
        min = c;
        best = p.at;
      }
    }
  }
  // Not worth moving for less than a whole defect, such as a slightly smaller overlap with the same box.
  return min < was - DEFECT / 2 ? best : anchor;
}

/** Places of one kind along every stretch of the line that is its own. */
function candidates(line: LabelLine, anchor: Vec2, { own, size }: Surroundings, { cost, off }: Kind): Place[] {
  const out: Place[] = [];
  for (const stretch of own) {
    const [a, b] = stretch;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len === 0) continue;
    const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    // Half the extent of the label along the stretch and across it.
    const along = (size.w * Math.abs(u.x) + size.h * Math.abs(u.y)) / 2;
    const across = (size.w * Math.abs(u.y) + size.h * Math.abs(u.x)) / 2;
    const add = (t: number, d: number, extra: number, away: number): void => {
      const at = { x: a.x + u.x * t - u.y * d, y: a.y + u.y * t + u.x * d };
      out.push({ at, base: cost + extra + Math.hypot(at.x - anchor.x, at.y - anchor.y), stretch, away });
    };

    if (off === null) {
      for (const t of steps(len, 0)) add(t, 0, 0, 0);
      continue;
    }

    // Beside the line the label may stick out past the stretch.
    const over = along - Math.min(MIN_BESIDE, len, along);
    const gap = line.style.width / 2 + BESIDE_GAP + across;
    for (const t of steps(len, over)) {
      const next = Math.min(len, t + along) - Math.max(0, t - along);
      const loose = COST_LOOSE * (1 - next / Math.min(len, along * 2));
      for (const side of [-1, 1]) {
        for (const d of off) add(t, side * (gap + d), loose + d * DETACH_WEIGHT, BESIDE_GAP + d);
      }
    }
  }
  return out;
}

/** The middle of a stretch, then every [[STEP]] px in both directions up to `over` px past its ends. */
function steps(len: number, over: number): number[] {
  const out = [len / 2];
  for (let d = STEP; d <= len / 2 + over; d += STEP) out.push(len / 2 - d, len / 2 + d);
  return out;
}
