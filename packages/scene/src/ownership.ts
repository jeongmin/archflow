/**
 * Which line a label belongs to, as a reader sees it. Label placement (`labels.ts`) avoids what the
 * diagnostics (`lint.ts`) report, so both judge with the formulas here.
 *
 * A label is read as the label of the line it lies on, or else of the nearest one. So its owner is unclear
 *
 * - on a trunk that its line shares with one that says something else, or nothing: the label could be meant
 *   for everything on the trunk,
 * - off its own line, where another line is as near or nearer,
 * - where another line, or the label of one, touches it.
 *
 * Lines with the same label cannot be confused: read either way, the label is right.
 */
import type { Rect, Vec2 } from "@archflow/core";
import { segmentEntersRect } from "./geometry.js";

export type Segment = readonly [Vec2, Vec2];

/** Background (px) that has to show between a label and the stroke of a foreign line, or they look attached. */
const LINE_APART = 1;
/** The same between two labels. More, because two pills on top of each other look like one with two rows. */
export const LABEL_APART = 4;
/** The same between a label and a container title. */
export const TITLE_APART = 2;

const EPS = 1e-6;

/** Whether two things say the same to a reader. Two that say nothing do not. */
export const sayTheSame = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && a === b;

/** Whether one of the segments runs through `r`. Most are far away, so those are ruled out cheaply first. */
export function enters(segs: readonly Segment[], r: Rect): boolean {
  for (const [a, b] of segs) {
    if (a.x <= r.x && b.x <= r.x) continue;
    if (a.y <= r.y && b.y <= r.y) continue;
    if (a.x >= r.x + r.w && b.x >= r.x + r.w) continue;
    if (a.y >= r.y + r.h && b.y >= r.y + r.h) continue;
    if (segmentEntersRect(a, b, r)) return true;
  }
  return false;
}

/** Distance (px) from the nearest of the segments to a rectangle, or `limit` if it is at least that. */
export function distanceTo(segs: readonly Segment[], r: Rect, limit = Infinity): number {
  let min = limit;
  for (const s of segs) min = distance(s, r, min);
  return min;
}

/** Whether a line drawn `width` px wide is so close to a label that no background shows between them. */
export function touches(segs: readonly Segment[], r: Rect, width: number): boolean {
  const near = LINE_APART + width / 2;
  return distanceTo(segs, r, near) < near;
}

/** Whether a label `away` px from its own line reads as the label of something `near` px from it. */
export const readsAsForeign = (away: number, near: number): boolean => away > EPS && near <= away + EPS;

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
