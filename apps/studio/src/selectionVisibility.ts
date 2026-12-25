/**
 * 소스 캐럿이 가리킨 정의 → **캔버스가 실제로 보여줄 수 있는 선택**(03-ux §2.2 소스 → 캔버스).
 *
 * 캔버스 클릭 경로는 보이는 것만 고를 수 있으니 "선택은 화면에 있다" 가 공짜로 성립한다. 소스
 * 경로는 그렇지 않다 — 접힌 컨테이너의 자손이나 뷰에서 숨은 노드의 정의에도 캐럿을 둘 수 있고,
 * 그대로 선택하면 상태바만 "노드 1개 선택" 이고 링·인스펙터·리사이즈 핸들이 전부 없는 유령
 * 상태가 된다(실측).
 *
 * 그래서 **그 정의의 현재 캔버스 대리자**로 좁힌다:
 * - 노드: 자신이 보이면 자신, 아니면 가장 가까운 보이는 조상(접힘은 자손을 컨테이너로 승격시키므로
 *   그 컨테이너가 지금 그 노드를 대표한다).
 * - 엣지: 자신이 보이면 자신, 아니면 그 원본 id 를 병합해 담은 가시 엣지(R8 §4.4 승격·병합의
 *   `SceneEdge.sources`).
 * - 대리자가 없으면(뷰에서 통째로 숨음) 선택 해제.
 */
import type { ArchDoc, NodeDef, NodeId, Scene } from "@archflow/core";

export interface SelectionTarget {
  kind: "node" | "edge";
  id: string;
}

/** `id` 의 조상 체인 — 가까운 부모부터 루트 순. 못 찾으면 빈 배열. */
export function ancestorChain(nodes: readonly NodeDef[] | undefined, id: NodeId): NodeId[] {
  const chain: NodeId[] = [];
  const walk = (list: readonly NodeDef[] | undefined): boolean => {
    for (const n of list ?? []) {
      if (n.id === id) return true;
      if (walk(n.children)) {
        chain.push(n.id);
        return true;
      }
    }
    return false;
  };
  walk(nodes);
  return chain;
}

/**
 * **입력 시점 승격 전용.** 집합에 그대로 `map` 하면 안 된다 — N→1 로 붕괴한다.
 *
 * 실측(platform 픽스처 `overview` 뷰, `collapse: [llm-path, svcs]`): `svcs` 의 자식 4개를 각각
 * 통과시키면 대리자가 `[svcs, svcs, svcs, svcs]` — **유니크 1개**다. 다중 선택에 map 하면 사용자가
 * 넷을 골랐는데 "1개 선택" 이 된다. 보유 중인 선택을 정리할 때는 승격이 아니라 **필터**여야 하고,
 * 그것이 아래 `pruneSelection` 이다.
 */
export function visibleTarget(
  doc: ArchDoc | null,
  scene: Scene | null,
  target: SelectionTarget | null,
): SelectionTarget | null {
  if (target === null || scene === null) return null;

  if (target.kind === "edge") {
    if (scene.edges.some((e) => e.id === target.id && !e.hidden)) return target;
    const merged = scene.edges.find((e) => !e.hidden && e.sources.includes(target.id));
    return merged ? { kind: "edge", id: merged.id } : null;
  }

  const shown = (id: string): boolean => scene.nodes.some((n) => n.id === id && !n.hidden);
  if (shown(target.id)) return target;
  for (const ancestor of ancestorChain(doc?.nodes, target.id)) {
    if (shown(ancestor)) return { kind: "node", id: ancestor };
  }
  return null;
}

/**
 * **보유 시점 정리 — 필터다(승격 없음).** 지금 화면에 없는 것을 선택에서 뺀다.
 *
 * `visibleTarget` 과 방향이 반대다. 저쪽은 "소스가 가리킨 정의를 화면의 대리자로 **바꿔** 준다" 이고
 * 이쪽은 "이미 고른 것 중 화면에 없는 것을 **버린다**" 이다. 둘을 하나로 합치면 접힌 컨테이너의
 * 자식 넷을 고른 선택이 컨테이너 하나로 뭉개진다(위 주석의 실측).
 *
 * 선택은 **순서를 지킨다** — 사용자가 고른 차례가 인스펙터·상태바의 나열 순서이고, 정렬 기준을
 * 따로 두면 "방금 고른 것이 어디 갔는지" 를 알 수 없다. 같은 대상이 두 번 들어오는 것은 막는다
 * (토글 경로가 잘못 부르면 카운트가 조용히 부풀기 때문).
 *
 * 이 함수가 **모든 소비자의 단일 정본**이다. 예전에는 App 이 노드에만 가드를 걸고(엣지는 무가드)
 * 상태바에는 **가드 안 된 원본**을 넘겨서, 선택한 노드가 접히면 상태바는 "노드 1개 선택" 인데
 * 인스펙터는 "선택된 요소 없음" 이었다(실측). 다중 선택은 그 어긋남을 N배로 키운다.
 */
export function pruneSelection(
  scene: Scene | null,
  targets: readonly SelectionTarget[],
): SelectionTarget[] {
  if (scene === null) return [];
  const nodes = new Set(scene.nodes.filter((n) => !n.hidden).map((n) => n.id));
  const edges = new Set(scene.edges.filter((e) => !e.hidden).map((e) => e.id));
  const seen = new Set<string>();
  const out: SelectionTarget[] = [];
  for (const t of targets) {
    const key = `${t.kind}:${t.id}`;
    if (seen.has(key)) continue;
    if (!(t.kind === "node" ? nodes : edges).has(t.id)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/** 선택 집합에서 노드 id 만. 순서 보존. */
export const nodeIdsOf = (targets: readonly SelectionTarget[]): string[] =>
  targets.filter((t) => t.kind === "node").map((t) => t.id);

/** 선택 집합에서 엣지 id 만. 순서 보존. */
export const edgeIdsOf = (targets: readonly SelectionTarget[]): string[] =>
  targets.filter((t) => t.kind === "edge").map((t) => t.id);

/**
 * 클릭 한 번이 선택을 어떻게 바꾸는가(03-ux §3.1).
 *
 * `Shift` 는 **토글**이다 — 이미 있으면 빼고 없으면 더한다. 스펙이 "추가" 가 아니라 "토글(추가/제거)"
 * 이라고 적었고, 그래야 잘못 고른 것을 같은 제스처로 물릴 수 있다.
 *
 * **`target: null` = 빈 캔버스 클릭 → 선택 해제.** 이 분기를 호출부(React 콜백)에만 두었더니
 * 빈 캔버스를 누르는 순간 `null.kind` 를 읽고 앱이 백지가 됐다(실브라우저 실측). 순수 층이
 * 가져야 테스트가 지킨다 — 이 리포에는 렌더 테스트 인프라가 없다.
 */
export function applyClick(
  current: readonly SelectionTarget[],
  target: SelectionTarget | null,
  additive: boolean,
): SelectionTarget[] {
  if (target === null) return [];
  if (!additive) return [target];
  const at = current.findIndex((t) => t.kind === target.kind && t.id === target.id);
  if (at < 0) return [...current, target];
  return [...current.slice(0, at), ...current.slice(at + 1)];
}
