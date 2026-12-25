/**
 * RF nodeTypes/edgeTypes 레지스트리 — toReactFlow 가 낸 type:"leaf"|"container"|"floating" 키와 1:1.
 */
import type { NodeTypes, EdgeTypes } from "@xyflow/react";
import { ContainerNode } from "./ContainerNode.js";
import { LeafNode } from "./LeafNode.js";
import { FloatingEdge } from "./FloatingEdge.js";

export const nodeTypes: NodeTypes = {
  leaf: LeafNode,
  container: ContainerNode,
};

export const edgeTypes: EdgeTypes = {
  floating: FloatingEdge,
};
