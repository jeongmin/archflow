/**
 * How hard a placement is to read, for choosing between passes that never settle (`layout.ts`).
 *
 * Routing happens after layout, so this looks at straight lines between box centers: their total
 * length plus a fixed charge per crossing. It only ranks placements of the same model.
 */
import type { NodeId, Rect, ResolvedModel, Vec2 } from "@archflow/core";

/**
 * Length that one crossing is worth, in px. On 90 generated diagrams 400 gave fewer crossings than
 * 150 or 0 at the same total length (within 2%).
 */
const CROSSING_COST = 400;

interface Segment {
  from: NodeId;
  to: NodeId;
  a: Vec2;
  b: Vec2;
}

const center = (r: Rect): Vec2 => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Which side of the line a→b the point c is on. */
const side = (a: Vec2, b: Vec2, c: Vec2): number =>
  Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));

function cross(p: Segment, q: Segment): boolean {
  // Lines that meet at a shared box do not count as crossing.
  if (p.from === q.from || p.from === q.to || p.to === q.from || p.to === q.to) return false;
  return (
    side(p.a, p.b, q.a) * side(p.a, p.b, q.b) < 0 && side(q.a, q.b, p.a) * side(q.a, q.b, p.b) < 0
  );
}

export function readingCost(model: ResolvedModel, rects: ReadonlyMap<NodeId, Rect>): number {
  // A box inside a collapsed container has no rect: its line ends at the nearest ancestor with one.
  const visible = (id: NodeId): NodeId | null => {
    let cur: NodeId | null = id;
    while (cur !== null && !rects.has(cur)) cur = model.nodes.get(cur)?.parentId ?? null;
    return cur;
  };
  const segments: Segment[] = [];
  let length = 0;
  for (const e of model.edges) {
    const from = visible(e.from);
    const to = visible(e.to);
    if (from === null || to === null || from === to) continue;
    const a = center(rects.get(from)!);
    const b = center(rects.get(to)!);
    length += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    segments.push({ from, to, a, b });
  }
  let crossings = 0;
  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 1; j < segments.length; j++) {
      if (cross(segments[i]!, segments[j]!)) crossings++;
    }
  }
  return length + crossings * CROSSING_COST;
}
