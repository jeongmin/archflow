/**
 * The trunk of a fan-in bundle, recognized by geometry. Label placement (`labels.ts`) and the
 * diagnostics (`lint.ts`) must agree on which part of two lines is shared on purpose.
 */
import type { SceneEdge, Vec2 } from "@archflow/core";

const EPS = 1e-9;

/** What decides whether two lines may share a trunk. */
export type TrunkLine = Pick<SceneEdge, "to" | "dimmed" | "highlighted" | "style" | "points">;

/**
 * Length of the trunk two lines share **on purpose**, 0 if there is none. Fan-in bundling (`bundle.ts`)
 * draws lines that enter the same target and look the same (style, dim, highlight: its `groupKey`) along
 * one stretch up to the entry point, so the intentional part is what both paths have in common counting
 * back from their ends. It is recognized by geometry because the Scene does not mark bundled edges, and
 * with the same tolerance as the overlap itself: two such lines entering a pixel apart without having
 * been bundled read the same as a trunk. Overlap anywhere else, or between lines that look different or
 * end at different targets, is not excused.
 */
export function sharedTrunk(a: TrunkLine, b: TrunkLine): number {
  if (a.to !== b.to || a.dimmed !== b.dimmed || a.highlighted !== b.highlighted) return 0;
  if (JSON.stringify(a.style) !== JSON.stringify(b.style)) return 0;
  return commonTail(a.points, b.points, a.style.width);
}

/** Length of the stretch two paths have in common up to their ends, counting parts up to `gap` px apart. */
export function commonTail(a: readonly Vec2[], b: readonly Vec2[], gap = 0): number {
  const near = gap + EPS;
  const pa = straighten(a).reverse();
  const pb = straighten(b).reverse();
  let total = 0;
  for (let k = 1; k < pa.length && k < pb.length; k++) {
    const [a1, a2, b1, b2] = [pa[k - 1]!, pa[k]!, pb[k - 1]!, pb[k]!];
    // Where this stretch begins (the end nearer the target) the two must be side by side.
    if (Math.hypot(b1.x - a1.x, b1.y - a1.y) > near) break;
    const la = Math.hypot(a2.x - a1.x, a2.y - a1.y);
    const lb = Math.hypot(b2.x - b1.x, b2.y - b1.y);
    const dot = (a2.x - a1.x) * (b2.x - b1.x) + (a2.y - a1.y) * (b2.y - b1.y);
    if (dot < la * lb * (1 - 1e-6)) break;
    total += Math.min(la, lb);
    // The paths part where one of them turns earlier than the other.
    if (Math.abs(la - lb) > near) break;
  }
  return total;
}

/** The polyline without repeated points and without bend points in the middle of a straight run. */
export function straighten(pts: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const b = out[out.length - 1];
    if (b && Math.hypot(p.x - b.x, p.y - b.y) <= EPS) continue;
    const a = out[out.length - 2];
    if (a && b) {
      const cross = (b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x);
      const dot = (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y);
      if (Math.abs(cross) <= EPS && dot > 0) out.pop();
    }
    out.push(p);
  }
  return out;
}

/** The polyline with the last `len` px of its length cut off. */
export function withoutTail(pts: readonly Vec2[], len: number): readonly Vec2[] {
  if (len <= 0) return pts;
  let rest = len;
  for (let k = pts.length - 1; k > 0; k--) {
    const a = pts[k - 1]!;
    const b = pts[k]!;
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d - rest > EPS) {
      const t = (d - rest) / d;
      return [...pts.slice(0, k), { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }];
    }
    rest -= d;
  }
  return [];
}
