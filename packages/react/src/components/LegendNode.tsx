/**
 * LegendNode: the legend on the canvas, the same drawing as the exported one from the same numbers of
 * `Scene.legend`.
 */
import { memo } from "react";
import { paletteFor, trimEdgePath, type ArrowMarker, type ResolvedTheme, type SceneLegend } from "@archflow/core";
import type { Node as RFNode, NodeProps } from "@xyflow/react";
import { dashArrayFor, markerShape } from "../edgeMarker.js";

/** An arrowhead with its tip at (x, y), pointing along `angle` degrees. */
function Head({ kind, x, y, angle, color }: { kind: ArrowMarker; x: number; y: number; angle: number; color: string }) {
  if (kind === "none") return null;
  const { length, strokeWidth, d } = markerShape(kind);
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`} fill={color}>
      {d === undefined ? (
        <circle cx={-length / 2} cy="0" r={length / 2} />
      ) : (
        <path d={d} stroke={color} strokeWidth={strokeWidth} strokeLinejoin="round" />
      )}
    </g>
  );
}

type LegendData = { legend: SceneLegend; theme: ResolvedTheme };

function LegendNodeImpl({ data }: NodeProps<RFNode<LegendData, "legend">>) {
  const { legend, theme } = data;
  const { x, y, w, h } = legend.rect;
  const palette = paletteFor(theme.mode);
  return (
    // The view box is the rectangle of the node, so the entries keep their coordinates of the Scene.
    <svg
      width={w}
      height={h}
      viewBox={`${x} ${y} ${w} ${h}`}
      overflow="visible"
      style={{ display: "block", userSelect: "none" }}
    >
      <g className="af-legend">
        {legend.entries.map((e) => {
          const { color, width, arrowStart, arrowEnd } = e.style;
          const line = trimEdgePath(`M${e.x1} ${e.y}L${e.x2} ${e.y}`, e.style, width);
          return (
            <g key={e.kind} className="af-legend-entry" data-kind={e.kind}>
              <path
                d={line.d}
                fill="none"
                stroke={color}
                strokeWidth={width}
                strokeLinecap="round"
                strokeDasharray={dashArrayFor(e.style.dash)}
                strokeDashoffset={line.dashOffset || undefined}
              />
              <Head kind={arrowEnd} x={e.x2} y={e.y} angle={0} color={color} />
              <Head kind={arrowStart} x={e.x1} y={e.y} angle={180} color={color} />
              <text x={e.textX} y={e.textY} fill={palette.legendText} fontSize={legend.fontSize} fontFamily={theme.font}>
                {e.label}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

export const LegendNode = memo(LegendNodeImpl);
