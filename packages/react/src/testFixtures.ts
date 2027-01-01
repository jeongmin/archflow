/**
 * Test-only Scene fixture builder: builds SceneNode/SceneEdge by hand, without going through
 * compile() of @archflow/scene, so pure functions such as toReactFlow are tested independently.
 * (The file name has no .test., so vitest does not collect it as a suite: helpers only.)
 */
import { DEFAULT_THEME } from "@archflow/core";
import type { Scene, SceneNode, SceneEdge, KindDef, Rect } from "@archflow/core";

export function makeStyle(over: Partial<SceneNode["style"]> = {}): SceneNode["style"] {
  return {
    shape: "rect",
    fill: "#ffffff",
    stroke: "#333333",
    strokeWidth: 1,
    strokeDash: "solid",
    radius: 6,
    textColor: "#111111",
    subColor: "#666666",
    headerFill: "#eeeeee",
    opacity: 1,
    shadow: false,
    icon: "",
    defaultSize: { w: 160, h: 84 },
    ...over,
  };
}

export function makeNode(over: Partial<SceneNode> & { id: string }): SceneNode {
  return {
    parentId: null,
    rect: { x: 0, y: 0, w: 100, h: 60 },
    isContainer: false,
    collapsed: false,
    style: makeStyle(),
    label: over.id,
    dimmed: false,
    hidden: false,
    highlighted: false,
    ...over,
  };
}

export const KIND_STYLE: Required<KindDef> = {
  label: "default",
  color: "#334455",
  dash: "solid",
  width: 1.5,
  arrowStart: "none",
  arrowEnd: "arrow",
  routing: "orthogonal",
  animated: false,
};

export function makeEdge(over: Partial<SceneEdge> & { id: string; from: string; to: string }): SceneEdge {
  return {
    kind: "default",
    style: KIND_STYLE,
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ],
    svgPath: "M0 0 L10 10",
    sourceSide: "right",
    targetSide: "left",
    mergedCount: 1,
    sources: [over.id],
    waypoints: [],
    flows: false,
    dimmed: false,
    hidden: false,
    highlighted: false,
    ...over,
  };
}

export function makeScene(nodes: SceneNode[], edges: SceneEdge[] = [], bounds?: Rect): Scene {
  return {
    nodes,
    edges,
    bounds: bounds ?? { x: 0, y: 0, w: 400, h: 400 },
    revision: 0,
    theme: DEFAULT_THEME,
  };
}
