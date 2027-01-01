/**
 * LeafOutline: the outline of a rectangular leaf, drawn in SVG over a transparent CSS border. CSS can
 * draw neither of the two things the exporter does: a dash pattern of a given length, and a fractional
 * width (browsers round border widths down to whole device pixels).
 */
import { normalizeDash } from "@archflow/core";
import type { ArchNodeData } from "../toReactFlow.js";
import { borderWidth } from "../nodeLook.js";

export function LeafOutline({ data }: { data: ArchNodeData }) {
  const { style } = data;
  const border = borderWidth(data);
  // Sized in percent and not from `data.rect`, so that it follows the box while it animates.
  const inner = `calc(100% - ${border}px)`;
  return (
    <svg
      className="af-leaf-outline"
      aria-hidden
      // The containing block is the node wrapper of RF, which has the size of the border box.
      style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", pointerEvents: "none" }}
    >
      <rect
        // Inset by half the border: like a CSS border, all of it stays inside the node rect.
        x={border / 2}
        y={border / 2}
        rx={Math.max(0, style.radius - border / 2)}
        fill="none"
        stroke={style.stroke}
        strokeWidth={border}
        strokeDasharray={normalizeDash(style.strokeDash) || undefined}
        style={{ width: inner, height: inner }}
      />
    </svg>
  );
}
