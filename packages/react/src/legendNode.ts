/**
 * The legend of a Scene as a React Flow node, so that fit view holds it with the rest. It can be neither
 * selected, dragged nor connected, and lets the pointer through to the canvas.
 */
import type { Scene } from "@archflow/core";
import type { Node as RFNode } from "@xyflow/react";

/** No node of a document can have this id: `:` is not allowed in one. */
export const LEGEND_NODE_ID = "af:legend";

export function legendNode(scene: Scene | null | undefined): RFNode | null {
  const legend = scene?.legend;
  if (!scene || !legend) return null;
  const { x, y, w, h } = legend.rect;
  return {
    id: LEGEND_NODE_ID,
    type: "legend",
    position: { x, y },
    data: { legend, theme: scene.theme },
    width: w,
    height: h,
    measured: { width: w, height: h },
    style: { width: w, height: h, pointerEvents: "none" },
    selectable: false,
    draggable: false,
    connectable: false,
    focusable: false,
    deletable: false,
  };
}
