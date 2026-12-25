/**
 * toReactFlow(scene) — Scene(IR 3단) → RF nodes/edges (절대좌표, parentId 미사용, R 어댑터 확정).
 * 순수 함수. 지오메트리·스타일 확정은 전부 Scene 소유 — 여기서는 형태만 옮긴다(재계산 없음).
 */
import type {
  Scene,
  SceneNode,
  SceneEdge,
  NodeId,
  Vec2,
  Side,
  KindDef,
} from "@archflow/core";
import type { Node as RFNode, Edge as RFEdge } from "@xyflow/react";

/** RF 커스텀 노드 타입 키. nodeTypes = { leaf: LeafNode, container: ContainerNode }. */
export type ArchNodeType = "leaf" | "container";
/** RF 커스텀 엣지 타입 키. edgeTypes = { floating: FloatingEdge }. */
export type ArchEdgeType = "floating";

/**
 * RF 노드 data — SceneNode 전체(label/sublabel/style/rect/collapsed/dimmed/hidden/highlighted/
 * header/icon/endpoint/childCount 포함)를 그대로 옮긴다. +N 뱃지의 `childCount` 는 compile 이 문서
 * 기준으로 채운다(렌더 여부는 컴포넌트가 판단).
 */
export type ArchNodeData = SceneNode &
  Record<string, unknown> & {
    /**
     * 리사이즈 핸들 힌트 — **어댑터가 계산하지 않는다**. 핸들을 줄지, 하한이 얼마인지는 문서
     * `size` 유무와 R16 자식 bbox 에 달려 있어 Scene 이 모르는 정보다(SceneNode 는 rect 만 갖는다).
     * 스튜디오가 선택된 노드에만 주입한다(`selected` 를 주입하는 것과 같은 자리).
     *
     * 핸들 인터랙션 자체는 RF 의 `NodeResizer` 가 처리하고, 결과는 `onNodesChange` 의
     * `dimensions`/`position` 변경으로 흘러나간다 — 노드 컴포넌트는 스토어를 모른다.
     */
    resize?: { minW: number; minH: number };
    /** 핸들을 주지 않는 이유 — 스펙(§3.2)이 auto 컨테이너에 안내 툴팁을 요구한다. */
    resizeHint?: string;
    /**
     * 이 선택이 **다중의 일부**인가 — 03-ux §3.3 이 다중선택에 *"각 요소 얇은 링"* 을 요구한다.
     * `selected: boolean` 만으로는 단일/다중을 구분할 수 없어 힌트로 내린다(`resizeHint` 와 같은
     * 통로: 어댑터가 아니라 **스튜디오가** 주입한다 — Scene 은 선택을 모른다).
     */
    multi?: boolean;
  };
export type ArchNode = RFNode<ArchNodeData, ArchNodeType>;

/**
 * RF 엣지 data — Scene 이 이미 확정한 svgPath/points 를 그대로 옮긴다(재계산 금지, R29).
 * labelAnchor 는 스펙 목록엔 없으나 "labelAnchor 에 라벨 렌더" 요구를 만족하려면 필요해
 * 함께 옮긴다(의도적 확장 — 리포트에 기재).
 */
export interface ArchEdgeData extends Record<string, unknown> {
  svgPath: string;
  points: readonly Vec2[];
  style: Required<KindDef>;
  label?: string;
  labelAnchor?: Vec2;
  sourceSide: Side;
  targetSide: Side;
  mergedCount: number;
  dimmed: boolean;
  highlighted: boolean;
  /** [R23] 라우팅이 소비한 수동 경유점 — 선택 시 waypoint 핸들 UI 의 소스. */
  waypoints: readonly Vec2[];
}
export type ArchEdge = RFEdge<ArchEdgeData, ArchEdgeType>;

export interface ToReactFlowResult {
  nodes: ArchNode[];
  edges: ArchEdge[];
}

/** 부모 선행(topological) 순서를 이용해 O(n)으로 depth 를 채운다(Scene.nodes 는 항상 이 순서, I10). */
function computeDepths(nodes: readonly SceneNode[]): Map<NodeId, number> {
  const depthOf = new Map<NodeId, number>();
  for (const n of nodes) {
    const parentDepth = n.parentId === null ? -1 : (depthOf.get(n.parentId) ?? -1);
    depthOf.set(n.id, parentDepth + 1);
  }
  return depthOf;
}

/** depth 기반 zIndex — 컨테이너는 낮게(서로 depth 로 타이브레이크), 리프는 항상 그 위. */
export function zIndexFor(isContainer: boolean, depth: number): number {
  return isContainer ? depth : 1000 + depth;
}

/**
 * 엣지 zIndex — 모든 컨테이너(depth < 1000)보다 위, 모든 리프(1000+)보다 아래.
 * 컨테이너 프레임 div 가 엣지 SVG 를 가리면 컨테이너 위를 지나는 구간에서 엣지
 * 클릭(선택)이 불가능해지므로 그 사이로 올린다.
 */
export const EDGE_Z_INDEX = 999;

export function toReactFlow(scene: Scene): ToReactFlowResult {
  const depthOf = computeDepths(scene.nodes);

  const nodes: ArchNode[] = scene.nodes.map((n) => {
    const depth = depthOf.get(n.id) ?? 0;
    const data: ArchNodeData = { ...n };
    return {
      id: n.id,
      type: n.isContainer ? "container" : "leaf",
      position: { x: n.rect.x, y: n.rect.y },
      data,
      // Scene 이 정확한 rect 를 확정하므로 RF 에 치수를 직접 주입한다. ResizeObserver 측정
      // 완료를 기다리지 않고 엣지가 즉시 마운트되어, 백그라운드/헤드리스 탭에서도 렌더된다.
      width: n.rect.w,
      height: n.rect.h,
      measured: { width: n.rect.w, height: n.rect.h },
      style: { width: n.rect.w, height: n.rect.h },
      hidden: n.hidden,
      zIndex: zIndexFor(n.isContainer, depth),
    };
  });

  const edges: ArchEdge[] = scene.edges.map((e: SceneEdge) => ({
    id: e.id,
    source: e.from,
    target: e.to,
    type: "floating",
    hidden: e.hidden,
    zIndex: EDGE_Z_INDEX,
    data: {
      svgPath: e.svgPath,
      points: e.points,
      style: e.style,
      label: e.label,
      labelAnchor: e.labelAnchor,
      sourceSide: e.sourceSide,
      targetSide: e.targetSide,
      mergedCount: e.mergedCount,
      dimmed: e.dimmed,
      highlighted: e.highlighted,
      waypoints: e.waypoints,
    },
  }));

  return { nodes, edges };
}
