/**
 * 노드 크기의 하한 — 인스펙터 입력과 리사이즈 핸들이 **같은 값**을 쓰게 하는 단일 출처.
 *
 * size 에는 진단이 하나도 없다(스키마의 w·h 에 minimum 이 없다) — `{w:0}`·음수가 그대로 rect 로
 * 나가므로 하한은 UI 에만 있다. 그래서 두 입력 경로가 갈라지면 한쪽으로 들어온 값이 다른 쪽의
 * 규칙을 우회한다. 순수 함수로 뽑아 테스트로 고정한다.
 *
 * 컨테이너 하한이 **자식 bbox** 인 것은 R16 의 규정이다("리사이즈 하한 = 자식 bbox"). 넘침 자체는
 * 허용이지만(자동 clip 금지) UI 가 만들지는 않는다.
 */
import type { NodeId, SceneNode, Size } from "@archflow/core";

/** 리프의 하한 — 렌더가 뭉개지지 않는 최소치. */
export const MIN_SIDE = 8;

/**
 * 직계 자식이 컨테이너 안에서 차지하는 크기. 자식이 없거나 접혀 있으면 `undefined`.
 *
 * scene rect 는 절대 좌표라 컨테이너 원점을 빼서 상대값으로 만든다. 접혔을 때 계산하지 않는 이유:
 * 자식은 `hidden` 플래그만 달고 scene 에 남아 rect 가 펼쳤을 때의 좌표를 가리키는데, 컨테이너 rect
 * 는 축소 카드로 바꿔치기돼(R15) 두 좌표계가 어긋난다.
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

/** 이 노드에 허용되는 최소 크기 — 컨테이너는 자식 bbox, 그 외는 `MIN_SIDE`. */
export function minSizeOf(childBounds: Size | undefined): Size {
  return childBounds ?? { w: MIN_SIDE, h: MIN_SIDE };
}

/** 하한을 **양축에** 적용한다 — 한 축만 검사하면 반대 축이 검증 없이 통과한다. */
export function clampSize(size: Size, min: Size): Size {
  return { w: Math.max(min.w, size.w), h: Math.max(min.h, size.h) };
}
