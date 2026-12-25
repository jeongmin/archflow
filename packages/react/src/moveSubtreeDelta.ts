/**
 * moveSubtreeDelta — 컨테이너 드래그(헤더 그립) 시 서브트리 전체를 델타만큼 이동한 절대좌표를 낸다.
 * RF 는 parentId 미사용(R 어댑터 확정)이라 자식 추종은 어댑터가 이 함수로 직접 구현해야 한다.
 * 순수 함수, DOM 무의존.
 */
import type { Scene, NodeId, Vec2 } from "@archflow/core";

/**
 * rootId 및 그 모든 자손(Scene.nodes 의 parentId 체인 기준)의 새 절대좌표를 반환한다.
 * rootId 가 Scene 에 없으면 빈 Map. 자손이 아닌 노드는 결과에 포함되지 않는다.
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
