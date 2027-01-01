/**
 * Packing the unconnected parts of a container (used by `layout.ts` when boxes in the container
 * connect outside it).
 *
 * ELK lays out unconnected parts separately and then packs their bounding boxes. Inside a container
 * those bounding boxes include the ghosts that stand for outside partners, so which boxes ELK took as
 * one part, and how far in from the left a part started, followed from who shared a partner. In one
 * column of four boxes that gave gaps of 20, 20 and 64, and a box with a partner on the left was
 * shifted one layer spacing against a box with a partner on the right. ELK also orders the parts by
 * area, which ignores where their lines lead. So ELK gets each part on its own, and the parts are
 * placed here.
 */
import type { Rect, Vec2 } from "@archflow/core";
import type { ElkChild, ElkEdgeIn } from "./elk.js";
import type { Direction } from "./options.js";

/** One laid-out part: its boxes, relative to the min corner of the part. */
export interface Block {
  boxes: ReadonlyMap<string, Rect>;
  /** Its lines lead only to partners behind the container in the flow. */
  trailing: boolean;
}

/** Groups `ids` into connected components. Components and their members keep the order of `ids`. */
export function components(ids: readonly string[], edges: readonly ElkEdgeIn[]): string[][] {
  const parent = new Map<string, string>(ids.map((id) => [id, id]));
  const rootOf = (id: string): string => {
    let cur = id;
    while (parent.get(cur) !== cur) cur = parent.get(cur)!;
    return cur;
  };
  for (const e of edges) parent.set(rootOf(e.to), rootOf(e.from));
  const byRoot = new Map<string, string[]>();
  for (const id of ids) {
    const root = rootOf(id);
    const members = byRoot.get(root);
    if (members) members.push(id);
    else byRoot.set(root, [id]);
  }
  return [...byRoot.values()];
}

/** Box extent in flow terms: a = along the flow (+ is the direction of travel), c = across it. */
interface Extent {
  a0: number;
  a1: number;
  c0: number;
  c1: number;
}

/**
 * Stacks the blocks across the flow in the given order.
 *
 * - Blocks start at a common leading edge. A block whose lines lead only to partners behind the
 *   container goes to the trailing edge instead when it is at least a layer shorter than the
 *   container: at the leading edge its lines would run past the whole container.
 * - A block moves up beside an earlier one where it fits (a short part next to the empty corner of a
 *   long one), but never above it, so the order across the flow holds.
 * - `spacing` separates boxes that overlap along the flow, `layerSpacing` the ones side by side.
 */
export function stackBlocks(
  blocks: readonly Block[],
  spacing: number,
  layerSpacing: number,
  direction: Direction,
): Map<string, Vec2> {
  const horizontal = direction === "RIGHT" || direction === "LEFT";
  const reversed = direction === "LEFT" || direction === "UP";
  const lengthOf = (b: Block): number =>
    [...b.boxes.values()].reduce((m, r) => Math.max(m, horizontal ? r.x + r.w : r.y + r.h), 0);
  const total = blocks.reduce((m, b) => Math.max(m, lengthOf(b)), 0);

  const out = new Map<string, Vec2>();
  const placed: Extent[] = [];
  let previous = 0;
  for (const b of blocks) {
    const free = total - lengthOf(b);
    const toTrailingEdge = b.trailing && free > layerSpacing;
    // With a reversed direction the flow enters on the right (or the bottom).
    const shift = toTrailingEdge !== reversed ? free : 0;
    const extents = [...b.boxes.values()].map(
      (r): Extent =>
        horizontal
          ? { a0: shift + r.x, a1: shift + r.x + r.w, c0: r.y, c1: r.y + r.h }
          : { a0: shift + r.y, a1: shift + r.y + r.h, c0: r.x, c1: r.x + r.w },
    );
    let at = previous;
    for (const q of placed) {
      for (const e of extents) {
        const sideBySide = e.a0 >= q.a1 + layerSpacing || q.a0 >= e.a1 + layerSpacing;
        if (!sideBySide) at = Math.max(at, q.c1 + spacing - e.c0);
      }
    }
    for (const e of extents) placed.push({ ...e, c0: at + e.c0, c1: at + e.c1 });
    for (const [id, r] of b.boxes) {
      out.set(id, horizontal ? { x: shift + r.x, y: at + r.y } : { x: at + r.x, y: shift + r.y });
    }
    previous = at;
  }
  return out;
}
