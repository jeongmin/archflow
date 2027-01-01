/**
 * LeafNode: the RF custom leaf node. A pure render wrapper (no formatting or decision logic; Scene
 * settles everything). There is no jsdom, so rendering is not unit tested (by design).
 */
import { memo } from "react";
import { ACCENT, isCylinder } from "@archflow/core";
import type { NodeProps } from "@xyflow/react";
import { getIconDataUri } from "@archflow/icons";
import type { ArchNode } from "../toReactFlow.js";
import { borderWidth, boxShadow } from "../nodeLook.js";
import { CylinderBody, cylinderRootStyle } from "./CylinderBody.js";
import { LeafOutline } from "./LeafOutline.js";
import { FloatingHandles } from "./handles.js";
import { NodeResizeHandles } from "./resizer.js";

function LeafNodeImpl({ data, selected }: NodeProps<ArchNode>) {
  const { style, label, sublabel, endpoint, icon, dimmed, resize } = data;
  const opacity = dimmed ? Math.min(style.opacity, 0.4) : style.opacity;
  const cylinder = isCylinder(data);

  return (
    <div
      className="af-leaf"
      style={{
        width: "100%",
        height: "100%",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        gap: 2,
        padding: "8px 12px",
        background: style.fill,
        // Only reserves the room: LeafOutline draws the line.
        border: `${borderWidth(data)}px solid transparent`,
        borderRadius: style.radius,
        boxShadow: boxShadow(data),
        opacity,
        color: style.textColor,
        overflow: "hidden",
        // Selection ring (03-ux §3.2): an outline does not affect layout, so the card size stays stable even
        // when it overlaps the highlighted boxShadow.
        // Multi-selection uses a **thin ring** (§3.3): each ring claims less and the dashed bbox frame
        // says what the group is. Single selection stays 2px.
        outline: selected ? `${data.multi === true ? 1 : 2}px solid ${ACCENT.base}` : undefined,
        outlineOffset: 1,
        // Same root and content: only the CSS box gives way to the drawn body.
        ...(cylinder ? cylinderRootStyle(data) : undefined),
      }}
    >
      {cylinder ? <CylinderBody data={data} selected={selected === true} /> : <LeafOutline data={data} />}
      <FloatingHandles />
      <NodeResizeHandles resize={resize} selected={selected} />
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {icon &&
          (getIconDataUri(icon) ? (
            <img
              className="af-leaf-icon"
              src={getIconDataUri(icon)}
              alt=""
              width={16}
              height={16}
              style={{ flex: "0 0 auto", objectFit: "contain" }}
            />
          ) : (
            <span
              className="af-leaf-icon"
              style={{ width: 16, height: 16, background: "rgba(0,0,0,0.12)", borderRadius: 3, flex: "0 0 auto" }}
            />
          ))}
        <span
          style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
        >
          {label}
        </span>
      </div>
      {sublabel && <span style={{ color: style.subColor, fontSize: 12 }}>{sublabel}</span>}
      {endpoint && (
        <span style={{ fontFamily: "monospace", fontSize: 11, color: style.subColor }}>{endpoint}</span>
      )}
    </div>
  );
}

export const LeafNode = memo(LeafNodeImpl);
