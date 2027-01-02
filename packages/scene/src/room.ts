/**
 * Making room for labels: the last resort for a label that found no free place ([[labels]]). A line that
 * runs through it, or touches it, slides aside ([[slideOffLabels]]).
 *
 * One line moves at a time, and only if the picture gets better by it: the label in question must lose a
 * defect, no other label may get one, and the lines may not cross more often. The label of the line that
 * moved is placed anew on its new path. So a picture whose labels are all fine is left exactly as it is.
 */
import { polylineMidpoint, type Vec2 } from "@archflow/core";
import { labelDefects, pillAt, replaceLabel, type LabelLine, type LabelScene, type Pill } from "./labels.js";
import { distanceTo, enters, sayTheSame, touches } from "./ownership.js";
import { inset, segments } from "./geometry.js";
import { carryPoint, slideOffLabels, type LineContext } from "./separate.js";

/** Attempts per picture. Real ones need a few; a hopelessly dense one should not cost more time for nothing. */
const MAX_ATTEMPTS = 24;
/** A line farther than this (px) from a label makes no difference to it. */
const NEARBY = 60;

export interface RoomLine extends LabelLine {
  /** Where the label was placed. */
  at: Vec2 | undefined;
  /** What the line has to respect if it moves. null: it stays. */
  limits: LineContext | null;
}

/** @returns index → the line with its new points, anchor and label place, for those that changed */
export function makeRoom(all: readonly RoomLine[], scene: LabelScene): Map<number, RoomLine> {
  const lines = [...all];
  const out = new Map<number, RoomLine>();
  let attempts = 0;
  /** The labels where they are now, without the one of line `but`. */
  const pillsBut = (but: number): Pill[] => lines.flatMap((l, k) => (k === but ? [] : (pillAt(l, l.at) ?? [])));
  const cost = (k: number): number => labelDefects(lines, k, lines[k]!.at, scene, pillsBut(k));

  for (const i of lines.keys()) {
    const pill = pillAt(lines[i]!, lines[i]!.at);
    if (!pill) continue;
    for (const f of lines.keys()) {
      const line = lines[f]!;
      if (f === i || line.limits === null || !disturbs(line, pill)) continue;
      if (++attempts > MAX_ATTEMPTS) return out;

      const others = lines.filter((_, k) => k !== f).map((l) => l.points);
      const points = slideOffLabels(line.points, line.limits, others, pillsBut(f).map((p) => p.r));
      if (points === null) continue;
      const near = [...lines.keys()].filter((k) => {
        const r = pillAt(lines[k]!, lines[k]!.at)?.r;
        return k === f || (r && Math.min(distanceTo(segments(line.points), r), distanceTo(segments(points), r)) < NEARBY);
      });
      const before = near.map(cost);
      const anchor = line.anchor && (carryPoint(line.anchor, line.points, points) ?? polylineMidpoint(points));
      lines[f] = { ...line, points, anchor };
      lines[f] = { ...lines[f], at: replaceLabel(lines, f, scene, pillsBut(f)) };
      const after = near.map(cost);
      if (after.every((c, n) => c <= before[n]!) && after.some((c, n) => c < before[n]!)) out.set(f, lines[f]);
      else lines[f] = line;
    }
  }
  return out;
}

function disturbs(line: LabelLine, { r, text }: Pill): boolean {
  if (sayTheSame(line.text, text)) return false;
  const segs = segments(line.points);
  return enters(segs, inset(r, 2) ?? r) || touches(segs, r, line.style.width);
}
