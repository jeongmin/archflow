/**
 * RF nodeTypes/edgeTypes registry: 1:1 with the type:"leaf"|"container"|"floating" keys that
 * toReactFlow emits.
 */
import type { NodeTypes, EdgeTypes } from "@xyflow/react";
import { ContainerNode } from "./ContainerNode.js";
import { LeafNode } from "./LeafNode.js";
import { FloatingEdge } from "./FloatingEdge.js";
import { LegendNode } from "./LegendNode.js";

export const nodeTypes: NodeTypes = {
  leaf: LeafNode,
  container: ContainerNode,
  legend: LegendNode,
};

export const edgeTypes: EdgeTypes = {
  floating: FloatingEdge,
};
