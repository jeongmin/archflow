/**
 * @archflow/react public API: the Scene→RF adapter (WP6). Re-exports both the pure logic
 * (toReactFlow/reparentOp/moveSubtreeDelta/hitModel) and the thin render wrappers (components/*).
 */
export {
  toReactFlow,
  zIndexFor,
  type ArchNode,
  type ArchNodeData,
  type ArchNodeType,
  type ArchEdge,
  type ArchEdgeData,
  type ArchEdgeType,
  type ToReactFlowResult,
} from "./toReactFlow.js";

export { reparentOp } from "./reparentOp.js";
export { headerFlexAxes, type HeaderAlign, type HeaderFlexAxes } from "./headerLayout.js";

export { moveSubtreeDelta } from "./moveSubtreeDelta.js";

export {
  pointerEventsFor,
  hitTestContainer,
  type ContainerPart,
  type ContainerHitZone,
  type ContainerHitTestInput,
} from "./hitModel.js";

export { dashArrayFor, markerIdFor, midpointOf } from "./edgeMarker.js";

export { ContainerNode } from "./components/ContainerNode.js";
export { LeafNode } from "./components/LeafNode.js";
export { FloatingEdge } from "./components/FloatingEdge.js";
export { nodeTypes, edgeTypes } from "./components/registry.js";
