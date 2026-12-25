/**
 * FloatingEdge: the RF custom edge. Scene (the routing package) has already settled svgPath, so it
 * is drawn as is without recomputing (R29: guaranteeing a path literally identical to RF's is the
 * routing package's job). A pure render wrapper.
 */
import { memo } from "react";
import { ACCENT, EDGE_FLOW, EDGE_LABEL_PAD_X, EDGE_LABEL_PAD_Y } from "@archflow/core";
import { BaseEdge, EdgeLabelRenderer, EdgeText, type EdgeProps } from "@xyflow/react";
import type { ArchEdge } from "../toReactFlow.js";
import { dashArrayFor, markerIdFor, midpointOf } from "../edgeMarker.js";

function FloatingEdgeImpl({ id, data, style, markerEnd: markerEndProp, selected }: EdgeProps<ArchEdge>) {
  if (!data) return null;

  const { svgPath, style: kindStyle, label, labelAnchor, points, mergedCount, dimmed, highlighted, flows } = data;
  const opacity = dimmed && !selected ? 0.35 : 1;
  const width = highlighted || selected ? kindStyle.width + 1 : kindStyle.width;
  const hasArrow = kindStyle.arrowEnd !== "none";
  const markerId = markerIdFor(id, kindStyle.arrowEnd);
  const anchor = labelAnchor ?? midpointOf(points);

  return (
    <>
      {hasArrow && (
        <defs>
          <marker
            id={markerId}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="8"
            markerHeight="8"
            orient="auto-start-reverse"
          >
            {kindStyle.arrowEnd === "circle" ? (
              <circle cx="5" cy="5" r="4" fill={kindStyle.color} />
            ) : kindStyle.arrowEnd === "diamond" ? (
              <path d="M0,5 L5,0 L10,5 L5,10 z" fill={kindStyle.color} />
            ) : (
              <path d="M0,0 L10,5 L0,10 z" fill={kindStyle.color} />
            )}
          </marker>
        </defs>
      )}
      {selected && (
        <path
          d={svgPath}
          fill="none"
          stroke={ACCENT.base}
          strokeWidth={width + 5}
          strokeOpacity={0.25}
          strokeLinecap="round"
        />
      )}
      <BaseEdge
        id={id}
        path={svgPath}
        markerEnd={hasArrow ? `url(#${markerId})` : markerEndProp}
        style={{
          ...style,
          stroke: kindStyle.color,
          strokeWidth: width,
          strokeDasharray: dashArrayFor(kindStyle.dash),
          opacity,
        }}
      />
      {flows && (
        // `opacity` must stay an attribute: the dots show only while the keyframes raise it, so print and
        // reduced motion (`animation: none`) fall back to hidden.
        <path
          className={EDGE_FLOW.name}
          d={svgPath}
          fill="none"
          stroke={kindStyle.color}
          opacity={0}
          strokeWidth={width + EDGE_FLOW.grow}
          strokeLinecap="round"
          strokeDasharray={`0 ${EDGE_FLOW.gap}`}
          style={{ pointerEvents: "none" }}
        />
      )}
      {/* Not passed to BaseEdge, which would draw the label under the flow dots. */}
      {label && anchor && (
        <EdgeText
          x={anchor.x}
          y={anchor.y}
          label={label}
          labelBgPadding={[EDGE_LABEL_PAD_X, EDGE_LABEL_PAD_Y]}
          labelBgBorderRadius={3}
        />
      )}
      {mergedCount > 1 && anchor && (
        <EdgeLabelRenderer>
          <div
            className="af-edge-badge"
            style={{
              position: "absolute",
              pointerEvents: "none",
              transform: `translate(-50%, -50%) translate(${anchor.x}px, ${anchor.y + (label ? 16 : 0)}px)`,
              fontSize: 10,
              padding: "1px 5px",
              borderRadius: 8,
              background: "rgba(0,0,0,0.55)",
              color: "#fff",
            }}
          >
            ×{mergedCount}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const FloatingEdge = memo(FloatingEdgeImpl);
