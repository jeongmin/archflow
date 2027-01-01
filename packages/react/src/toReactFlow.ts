/**
 * toReactFlow(scene): Scene (IR stage 3) → RF nodes/edges (absolute coordinates, no parentId,
 * settled in the R adapter). A pure function. Scene owns all geometry and style decisions; only the
 * shape is converted here (no recomputation).
 */
import type {
  Scene,
  SceneNode,
  SceneEdge,
  NodeId,
  Vec2,
  Side,
  KindDef,
  ResolvedTheme,
} from "@archflow/core";
import type { Node as RFNode, Edge as RFEdge } from "@xyflow/react";

/** RF custom node type keys. nodeTypes = { leaf: LeafNode, container: ContainerNode }. */
export type ArchNodeType = "leaf" | "container";
/** RF custom edge type key. edgeTypes = { floating: FloatingEdge }. */
export type ArchEdgeType = "floating";

/**
 * RF node data: carries the whole SceneNode as is (label/sublabel/style/rect/collapsed/dimmed/
 * hidden/highlighted/header/icon/endpoint/childCount included). compile fills `childCount` for the
 * +N badge from the document (the component decides whether to render it).
 *
 * `theme` is `Scene.theme`, the one the exporter draws with. The node and edge colors are already in
 * its mode; the components read from it what a Scene does not carry per element (font, dim opacity,
 * ring color) and pick their own additions with `paletteFor(theme.mode)`.
 */
export type ArchNodeData = SceneNode &
  Record<string, unknown> & {
    theme: ResolvedTheme;
    /**
     * Resize handle hint: **the adapter does not compute it**. Whether to give handles and what the
     * lower bound is depend on whether the document has `size` and on the R16 children bbox, which
     * Scene does not know (SceneNode only has a rect). The studio injects it only into selected nodes
     * (the same place where it injects `selected`).
     *
     * RF's `NodeResizer` handles the handle interaction itself, and the result flows out as
     * `dimensions`/`position` changes of `onNodesChange`: node components know nothing about the store.
     */
    resize?: { minW: number; minH: number };
    /** Why handles are withheld: the spec (§3.2) requires a notice tooltip on auto containers. */
    resizeHint?: string;
    /**
     * Whether this selection is **part of a multi-selection**: 03-ux §3.3 requires *"a thin ring on each
     * element"* for multi-selection. `selected: boolean` alone cannot tell single from multiple, so it
     * is passed down as a hint (the same channel as `resizeHint`: injected by **the studio**, not the
     * adapter, because Scene knows nothing about selection).
     */
    multi?: boolean;
  };
export type ArchNode = RFNode<ArchNodeData, ArchNodeType>;

/**
 * RF edge data: carries the svgPath/points Scene already settled (no recomputation, R29).
 * labelAnchor is not in the spec list, but it is needed to meet the "render the label at
 * labelAnchor" requirement, so it is carried too (an intentional extension, noted in the report).
 */
export interface ArchEdgeData extends Record<string, unknown> {
  svgPath: string;
  points: readonly Vec2[];
  style: Required<KindDef>;
  theme: ResolvedTheme;
  label?: string;
  labelAnchor?: Vec2;
  sourceSide: Side;
  targetSide: Side;
  mergedCount: number;
  dimmed: boolean;
  highlighted: boolean;
  /** Whether the flow overlay is drawn. Settled by the compiler, which knows the active view. */
  flows: boolean;
  /** [R23] Manual waypoints routing consumed: the source of the waypoint handle UI when selected. */
  waypoints: readonly Vec2[];
}
export type ArchEdge = RFEdge<ArchEdgeData, ArchEdgeType>;

export interface ToReactFlowResult {
  nodes: ArchNode[];
  edges: ArchEdge[];
}

/** Fills depth in O(n) using parent-first (topological) order (Scene.nodes is always so, I10). */
function computeDepths(nodes: readonly SceneNode[]): Map<NodeId, number> {
  const depthOf = new Map<NodeId, number>();
  for (const n of nodes) {
    const parentDepth = n.parentId === null ? -1 : (depthOf.get(n.parentId) ?? -1);
    depthOf.set(n.id, parentDepth + 1);
  }
  return depthOf;
}

/** Depth-based zIndex: containers low (tie-broken among themselves by depth), leaves always above. */
export function zIndexFor(isContainer: boolean, depth: number): number {
  return isContainer ? depth : 1000 + depth;
}

/**
 * Edge zIndex: above all containers (depth < 1000) and below all leaves (1000+). If a container
 * frame div covered the edge SVG, edges could not be clicked (selected) where they pass over a
 * container, so they are raised in between.
 */
export const EDGE_Z_INDEX = 999;

export function toReactFlow(scene: Scene): ToReactFlowResult {
  const depthOf = computeDepths(scene.nodes);

  const nodes: ArchNode[] = scene.nodes.map((n) => {
    const depth = depthOf.get(n.id) ?? 0;
    const data: ArchNodeData = { ...n, theme: scene.theme };
    return {
      id: n.id,
      type: n.isContainer ? "container" : "leaf",
      position: { x: n.rect.x, y: n.rect.y },
      data,
      // Scene settles exact rects, so dimensions are injected into RF directly. Edges mount immediately
      // without waiting for ResizeObserver measurement, so they render in background and headless tabs.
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
      theme: scene.theme,
      label: e.label,
      labelAnchor: e.labelAnchor,
      sourceSide: e.sourceSide,
      targetSide: e.targetSide,
      mergedCount: e.mergedCount,
      dimmed: e.dimmed,
      highlighted: e.highlighted,
      flows: e.flows,
      waypoints: e.waypoints,
    },
  }));

  return { nodes, edges };
}
