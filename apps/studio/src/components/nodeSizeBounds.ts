/**
 * Lower bound of node size: the single source that makes inspector input and resize handles use **the
 * same value**.
 *
 * size has no diagnostic at all (the schema w and h have no minimum): `{w:0}` or negatives go
 * straight out as a rect, so the lower bound exists only in the UI. So if the two input paths
 * diverge, a value entering through one bypasses the rules of the other. It is extracted as a pure
 * function and pinned by tests.
 *
 * The container lower bound being the **child bbox** is the R16 rule ("resize lower bound = child
 * bbox"). Overflow itself is allowed (no automatic clip), but the UI does not create it.
 */
import type { NodeId, SceneNode, Size } from "@archflow/core";

/** Lower bound of a leaf: the minimum at which rendering does not get crushed. */
export const MIN_SIDE = 8;

/**
 * The size the direct children take inside the container. `undefined` if no children or collapsed.
 *
 * Scene rects are absolute, so the container origin is subtracted to get relative values. Why it is
 * not computed when collapsed: children stay in the scene with only a `hidden` flag and their rects
 * point at expanded positions, while the container rect is swapped for a shrunken card (R15), so the
 * two coordinate systems do not match.
 */
export function childBoundsOf(
  nodes: readonly SceneNode[] | undefined,
  nodeId: NodeId,
  self: SceneNode,
): Size | undefined {
  if (!self.isContainer || self.collapsed || !nodes) return undefined;
  let w = 0;
  let h = 0;
  for (const n of nodes) {
    if (n.parentId !== nodeId) continue;
    w = Math.max(w, Math.ceil(n.rect.x + n.rect.w - self.rect.x));
    h = Math.max(h, Math.ceil(n.rect.y + n.rect.h - self.rect.y));
  }
  return w > 0 && h > 0 ? { w, h } : undefined;
}

/** Minimum size allowed for this node: the child bbox for a container, `MIN_SIDE` otherwise. */
export function minSizeOf(childBounds: Size | undefined): Size {
  return childBounds ?? { w: MIN_SIDE, h: MIN_SIDE };
}

/** Applies the lower bound to **both axes**: checking one axis lets the other pass unchecked. */
export function clampSize(size: Size, min: Size): Size {
  return { w: Math.max(min.w, size.w), h: Math.max(min.h, size.h) };
}
