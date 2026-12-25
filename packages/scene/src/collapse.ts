/**
 * collapse 집합 계산 — R20 우선순위, R15 축소, §4.4 자손 hidden.
 */
import type { ResolvedModel, ViewDef, ViewState, NodeId } from "@archflow/core";

/**
 * collapsed 컨테이너 집합.
 * 우선순위(R20): 세션(`ViewState.sessionCollapsed`) > 뷰(`view.collapse`/`view.expand`) > 문서 기본값(`def.collapsed`).
 * 리프 노드는 collapse 대상이 아니다(컨테이너만).
 */
export function computeCollapsed(
  model: ResolvedModel,
  viewDef: ViewDef | null,
  view: ViewState,
): Set<NodeId> {
  const collapsed = new Set<NodeId>();
  for (const node of model.nodes.values()) {
    if (!node.isContainer) continue;
    let state = node.def.collapsed === true; // 1) 문서 기본값
    if (viewDef) {
      // 2) 뷰 오버라이드 (collapse 가 우선 적용 후 expand 로 되돌릴 수 있음)
      if (viewDef.collapse?.includes(node.id)) state = true;
      if (viewDef.expand?.includes(node.id)) state = false;
    }
    const session = view.sessionCollapsed.get(node.id); // 3) 세션 최우선
    if (session !== undefined) state = session;
    if (state) collapsed.add(node.id);
  }
  return collapsed;
}

/**
 * 지목된 뿌리들의 **자손 전부**(+선택적으로 뿌리 자신).
 *
 * `model.nodes` 는 DFS(부모 선행) 순서라[I10] 한 번의 순회로 완성된다 — 자손에 도달할 때 그 부모의
 * 소속이 이미 확정되어 있다.
 */
function descendantsOf(
  model: ResolvedModel,
  roots: ReadonlySet<NodeId>,
  includeRoots: boolean,
): Set<NodeId> {
  const out = new Set<NodeId>(includeRoots ? roots : []);
  for (const node of model.nodes.values()) {
    if (node.parentId === null) continue;
    if (out.has(node.parentId) || roots.has(node.parentId)) out.add(node.id);
  }
  return out;
}

/**
 * collapsed 컨테이너의 모든 자손 = hidden. **컨테이너 자신은 빠진다** — 접힘은 *안*을 감추고
 * 컨테이너는 리프 카드로 계속 보인다(§5.2).
 */
export function computeCollapseHidden(
  model: ResolvedModel,
  collapsed: ReadonlySet<NodeId>,
): Set<NodeId> {
  return descendantsOf(model, collapsed, false);
}

/**
 * 수동 숨김(§5.6)의 실효 집합 — **지목된 노드 자신 + 자손 전부**.
 *
 * 접힘과 뿌리 처리가 반대인 것이 핵심이다: 접힘은 안을 감추고 껍데기를 남기지만, 숨김은 그 노드를
 * 없애는 것이므로 껍데기가 남으면 안 되고, 자손을 남기면 부모 박스 없이 허공에 뜬 카드가 된다
 * (자식 rect 은 절대 좌표라 부모가 사라져도 제자리에 그려진다).
 */
export function computeManualHidden(
  model: ResolvedModel,
  manual: ReadonlySet<NodeId> | undefined,
): Set<NodeId> {
  if (manual === undefined || manual.size === 0) return new Set();
  return descendantsOf(model, manual, true);
}
