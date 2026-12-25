/**
 * Resize handles: grips for resizing on the selected node (03-ux §3.2).
 *
 * This component **only displays**. The studio decides whether to give handles (whether
 * `data.resize` exists) and the lower bounds (`minW`/`minH`) and injects them into the node data
 * (`ArchNodeData.resize` in [[toReactFlow]]), and RF passes the drag result on as
 * `dimensions`/`position` changes of `onNodesChange`: node components know nothing about the store.
 *
 * There is no upper bound. `size` has no diagnostics, so the lower bound is the only defense (0 and
 * negatives go straight into rects), and the spec gives no basis for an upper bound.
 */
import { NodeResizeControl, NodeResizer } from "@xyflow/react";
import { ACCENT } from "@archflow/core";
import type { CSSProperties } from "react";
import type { ArchNodeData } from "../toReactFlow.js";

/**
 * `pointerEvents: "auto"` is **required**. The root of `ContainerNode` is `pointer-events: none`
 * (the empty inside must pass through to the pane), so descendant handles inherit it and cannot be
 * grabbed. Measured: container handles could not be grabbed at all. Leaves showed no symptom since
 * their root is not none.
 */
const HANDLE_STYLE: CSSProperties = {
  pointerEvents: "auto",
  width: 9,
  height: 9,
  borderRadius: 2,
};

export interface NodeResizeHandlesProps {
  resize: ArchNodeData["resize"];
  selected: boolean | undefined;
  /**
   * Containers get **only the four corners**. Side (line) grips would overlap the border ring, which is
   * the container's drag grip (hitModel), so putting resize on the sides would make the container
   * impossible to move. The spec requires 8 handles for leaves (§3.2).
   */
  cornersOnly?: boolean;
}

const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;

export function NodeResizeHandles({ resize, selected, cornersOnly }: NodeResizeHandlesProps) {
  if (!resize || selected !== true) return null;
  const common = { minWidth: resize.minW, minHeight: resize.minH, color: ACCENT.base };

  if (cornersOnly) {
    return (
      <>
        {CORNERS.map((position) => (
          <NodeResizeControl key={position} {...common} position={position} style={HANDLE_STYLE} />
        ))}
      </>
    );
  }
  return <NodeResizer {...common} handleStyle={HANDLE_STYLE} lineStyle={{ pointerEvents: "auto" }} />;
}
