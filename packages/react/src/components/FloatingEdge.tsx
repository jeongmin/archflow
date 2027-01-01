/**
 * FloatingEdge: the RF custom edge. Scene (the routing package) has already settled svgPath, so it
 * is not recomputed (R29: guaranteeing a path literally identical to RF's is the routing package's
 * job). Only the visible stroke is shortened, to end inside its arrowheads. A pure render wrapper.
 */
import { memo } from "react";
import {
  ACCENT,
  DEFAULT_THEME,
  EDGE_FLOW,
  EDGE_LABEL_PAD_X,
  EDGE_LABEL_PAD_Y,
  EDGE_LABEL_TAG,
  edgeLabelColors,
  trimEdgePath,
  type ArrowMarker,
} from "@archflow/core";
import { BaseEdge, EdgeLabelRenderer, EdgeText, type EdgeProps } from "@xyflow/react";
import type { ArchEdge } from "../toReactFlow.js";
import { dashArrayFor, markerIdFor, markerShape, midpointOf } from "../edgeMarker.js";

/** Half the height of the exported tag. SVG clamps it on a shorter rectangle, so the ends stay round. */
const LABEL_RADIUS = (DEFAULT_THEME.fontSize + EDGE_LABEL_PAD_Y * 2) / 2;

/** One `<marker>` def. `auto-start-reverse` lets the same def serve either end of the line. */
function Marker({ id, kind, color }: { id: string; kind: Exclude<ArrowMarker, "none">; color: string }) {
  const { length, halfWidth, strokeWidth, d } = markerShape(kind);
  // Room for the outline around the shape, or the marker viewport clips it.
  const pad = 1;
  const width = length + pad * 2;
  const height = (halfWidth + pad) * 2;
  return (
    <marker
      id={id}
      viewBox={`${-length - pad} ${-halfWidth - pad} ${width} ${height}`}
      refX="0"
      refY="0"
      markerWidth={width}
      markerHeight={height}
      // Fixed size, as in the export: by default a marker grows with the stroke width.
      markerUnits="userSpaceOnUse"
      orient="auto-start-reverse"
    >
      {d === undefined ? (
        <circle cx={-length / 2} cy="0" r={length / 2} fill={color} />
      ) : (
        <path d={d} fill={color} stroke={color} strokeWidth={strokeWidth} strokeLinejoin="round" />
      )}
    </marker>
  );
}

function FloatingEdgeImpl({ id, data, style, markerEnd: markerEndProp, selected }: EdgeProps<ArchEdge>) {
  if (!data) return null;

  const { svgPath, style: kindStyle, label, labelAnchor, points, mergedCount, dimmed, highlighted, flows } = data;
  const opacity = dimmed && !selected ? 0.35 : 1;
  const width = highlighted || selected ? kindStyle.width + 1 : kindStyle.width;
  const { arrowStart, arrowEnd, color } = kindStyle;
  const startId = arrowStart === "none" ? undefined : markerIdFor(id, arrowStart);
  const endId = arrowEnd === "none" ? undefined : markerIdFor(id, arrowEnd);
  const tag = edgeLabelColors(color);
  const line = trimEdgePath(svgPath, kindStyle, width);
  const anchor = labelAnchor ?? midpointOf(points);

  return (
    <>
      {(startId || endId) && (
        <defs>
          {arrowStart !== "none" && <Marker id={startId!} kind={arrowStart} color={color} />}
          {/* Both ends of one shape share a def: a second one would repeat the id. */}
          {arrowEnd !== "none" && endId !== startId && <Marker id={endId!} kind={arrowEnd} color={color} />}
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
          strokeLinejoin="round"
        />
      )}
      {/* The line, its heads and its label dim as one: dimmed apart, the overlap of line and head would
          show darker and the line would show through the label. */}
      <g opacity={opacity}>
        {/* Drawn first, so that the heads sit on top of it. */}
        <path
          className="af-edge-line"
          d={line.d}
          fill="none"
          style={{
            ...style,
            stroke: color,
            strokeWidth: width,
            strokeDasharray: dashArrayFor(kindStyle.dash),
            strokeDashoffset: line.dashOffset || undefined,
            strokeLinecap: "round",
            strokeLinejoin: "round",
          }}
        />
        {/* The full path: the heads sit on its ends, and it is what the pointer hits. */}
        <BaseEdge
          id={id}
          path={svgPath}
          markerStart={startId && `url(#${startId})`}
          markerEnd={endId ? `url(#${endId})` : markerEndProp}
          style={{ stroke: "none" }}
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
            // The size the exporter draws and label placement reserves: the default of RF is 10px.
            labelStyle={{ fill: tag.text, fontWeight: EDGE_LABEL_TAG.fontWeight, fontSize: DEFAULT_THEME.fontSize }}
            labelBgStyle={{ fill: EDGE_LABEL_TAG.fill, stroke: tag.border, strokeWidth: 1 }}
            labelBgPadding={[EDGE_LABEL_PAD_X, EDGE_LABEL_PAD_Y]}
            labelBgBorderRadius={LABEL_RADIUS}
          />
        )}
      </g>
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
