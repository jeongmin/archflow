/**
 * The highlight ring of a view, drawn around the box as the exporter draws it. The selection ring is a
 * CSS outline in the chrome accent and is separate from this.
 */
import { drawnShape, outlinePath } from "@archflow/core";
import type { ArchNodeData } from "../toReactFlow.js";
import { HIGHLIGHT_RING, ringStrokes } from "../nodeLook.js";

export function HighlightRing({ data }: { data: ArchNodeData }) {
  if (!data.highlighted) return null;
  const { offset } = HIGHLIGHT_RING;
  const path = outlinePath(drawnShape(data), { x: 0, y: 0, w: data.rect.w, h: data.rect.h }, offset);
  // Sized in percent and not from `data.rect`, so that it follows the box while it animates.
  const outer = `calc(100% + ${offset * 2}px)`;
  return (
    <svg
      className="af-ring"
      aria-hidden
      // The containing block is the node wrapper of RF. Behind the body: RF gives every node its own
      // stacking context.
      style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", zIndex: -1, overflow: "visible", pointerEvents: "none" }}
    >
      {ringStrokes(data.theme).map((s) => {
        const paint = { fill: "none", stroke: s.color, strokeWidth: s.width, strokeOpacity: s.opacity };
        return path !== null ? (
          <path key={s.width} d={path} {...paint} />
        ) : (
          <rect key={s.width} x={-offset} y={-offset} rx={data.style.radius + offset} style={{ width: outer, height: outer }} {...paint} />
        );
      })}
    </svg>
  );
}
