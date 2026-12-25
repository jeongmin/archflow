/**
 * moveSubtreeDelta: on a container drag (header grip), produces absolute coordinates of the whole
 * subtree moved by the delta. RF does not use parentId (settled in the R adapter), so the adapter
 * has to make children follow with this function. Pure, no DOM dependency.
 */
import type { Scene, NodeId, Vec2 } from "@archflow/core";

/**
 * Returns new absolute coordinates for rootId and all its descendants (by the parentId chain of
 * Scene.nodes). An empty Map if rootId is not in the Scene. Non-descendants are not included.
 */
export function moveSubtreeDelta(
  scene: Scene,
  rootId: NodeId,
  dx: number,
  dy: number,
): Map<NodeId, Vec2> {
  const result = new Map<NodeId, Vec2>();

  const byId = new Map(scene.nodes.map((n) => [n.id, n] as const));
  const root = byId.get(rootId);
  if (!root) return result;

  const childrenOf = new Map<NodeId, NodeId[]>();
  for (const n of scene.nodes) {
    if (n.parentId === null) continue;
    const arr = childrenOf.get(n.parentId);
    if (arr) arr.push(n.id);
    else childrenOf.set(n.parentId, [n.id]);
  }

  const stack: NodeId[] = [rootId];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined) continue;
    const node = byId.get(id);
    if (!node) continue;
    result.set(id, { x: node.rect.x + dx, y: node.rect.y + dy });
    const kids = childrenOf.get(id);
    if (kids) for (const k of kids) stack.push(k);
  }

  return result;
}
