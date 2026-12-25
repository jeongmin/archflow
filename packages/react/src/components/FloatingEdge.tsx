/**
 * FloatingEdge — RF 커스텀 엣지. svgPath 는 Scene(routing 패키지)이 이미 확정했으므로
 * 여기서는 재계산하지 않고 그대로 그린다(R29 — RF 와 문자 그대로 동일한 path 보장은
 * routing 패키지 책임). 순수 렌더 래퍼.
 */
import { memo } from "react";
import { ACCENT, EDGE_LABEL_PAD_X, EDGE_LABEL_PAD_Y } from "@archflow/core";
import { BaseEdge, EdgeLabelRenderer, type EdgeProps } from "@xyflow/react";
import type { ArchEdge } from "../toReactFlow.js";
import { dashArrayFor, markerIdFor, midpointOf } from "../edgeMarker.js";

function FloatingEdgeImpl({ id, data, style, markerEnd: markerEndProp, selected }: EdgeProps<ArchEdge>) {
  if (!data) return null;

  const { svgPath, style: kindStyle, label, labelAnchor, points, mergedCount, dimmed, highlighted } = data;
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
        label={label}
        labelX={anchor?.x}
        labelY={anchor?.y}
        labelBgPadding={[EDGE_LABEL_PAD_X, EDGE_LABEL_PAD_Y]}
        labelBgBorderRadius={3}
        style={{
          ...style,
          stroke: kindStyle.color,
          strokeWidth: width,
          strokeDasharray: dashArrayFor(kindStyle.dash),
          opacity,
        }}
      />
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
