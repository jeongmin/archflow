/**
 * LeafNode: the RF custom leaf node. A pure render wrapper (no formatting or decision logic; Scene
 * settles everything). There is no jsdom, so rendering is not unit tested (by design).
 */
import { memo } from "react";
import { ACCENT, isCylinder, nodeSheen } from "@archflow/core";
import type { NodeProps } from "@xyflow/react";
import type { ArchNode } from "../toReactFlow.js";
import { borderWidth, boxBackground, boxShadow } from "../nodeLook.js";
import { CylinderBody, cylinderRootStyle } from "./CylinderBody.js";
import { LeafContent, leafContentOf, squeezedText } from "./LeafContent.js";
import { LeafOutline } from "./LeafOutline.js";
import { HighlightRing } from "./HighlightRing.js";
import { FloatingHandles } from "./handles.js";
import { NodeResizeHandles } from "./resizer.js";

function LeafNodeImpl({ data, selected }: NodeProps<ArchNode>) {
  const { style, theme, dimmed, resize } = data;
  const opacity = dimmed ? theme.dimOpacity : style.opacity;
  const cylinder = isCylinder(data);
  const content = leafContentOf(data);

  return (
    <div
      className="af-leaf"
      // A squeezed line is hard to read: the tooltip shows it in full.
      title={squeezedText(content)}
      style={{
        width: "100%",
        height: "100%",
        boxSizing: "border-box",
        background: boxBackground(style.fill, nodeSheen(data, theme)),
        // Only reserves the room: LeafOutline draws the line.
        border: `${borderWidth(data)}px solid transparent`,
        borderRadius: style.radius,
        boxShadow: boxShadow(data, theme.mode),
        opacity,
        fontFamily: theme.font,
        color: style.textColor,
        overflow: "hidden",
        // Selection ring (03-ux §3.2): an outline does not affect layout, so the card size stays stable even
        // when it overlaps the highlighted boxShadow.
        // Multi-selection uses a **thin ring** (§3.3): each ring claims less and the dashed bbox frame
        // says what the group is. Single selection stays 2px.
        outline: selected ? `${data.multi === true ? 1 : 2}px solid ${ACCENT.base}` : undefined,
        outlineOffset: 1,
        // Same root and content: only the CSS box gives way to the drawn body.
        ...(cylinder ? cylinderRootStyle() : undefined),
      }}
    >
      <HighlightRing data={data} />
      {cylinder ? <CylinderBody data={data} selected={selected === true} /> : <LeafOutline data={data} />}
      <FloatingHandles />
      <NodeResizeHandles resize={resize} selected={selected} />
      <LeafContent data={data} content={content} />
    </div>
  );
}

export const LeafNode = memo(LeafNodeImpl);
