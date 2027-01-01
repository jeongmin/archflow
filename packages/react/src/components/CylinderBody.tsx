/**
 * CylinderBody: what replaces the CSS box (border, background, shadow, rings) of a leaf drawn as a
 * cylinder. Like [[LeafNode]] it is a pure render wrapper: the geometry comes from core, which the
 * SVG exporter uses too.
 */
import type { CSSProperties } from "react";
import { ACCENT, cylinderOutlinePath, cylinderPath, normalizeDash } from "@archflow/core";
import type { ArchNodeData } from "../toReactFlow.js";
import { RING_ALPHA, RING_WIDTH, borderWidth, dropShadow, ringColor } from "../nodeLook.js";

/** Overrides for the leaf root: the CSS box goes away and the content moves below the cap. */
export function cylinderRootStyle(): CSSProperties {
  return {
    background: undefined,
    border: undefined,
    borderRadius: undefined,
    boxShadow: undefined,
    outline: undefined,
    outlineOffset: undefined,
  };
}

export function CylinderBody({ data, selected }: { data: ArchNodeData; selected: boolean }) {
  const { style, highlighted } = data;
  const box = { x: 0, y: 0, w: data.rect.w, h: data.rect.h };
  const border = borderWidth(data);
  // Ring widths and offsets repeat the boxShadow and the outline (1px away) of a rectangular leaf.
  const ring = data.multi === true ? 1 : 2;

  return (
    <svg
      className="af-leaf-cylinder"
      width={box.w}
      height={box.h}
      aria-hidden
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        // Behind the text, which is not positioned. RF gives every node its own stacking context.
        zIndex: -1,
        // The rings are outside the box.
        overflow: "visible",
        pointerEvents: "none",
      }}
    >
      {highlighted && (
        <path
          d={cylinderOutlinePath(box, RING_WIDTH / 2)}
          fill="none"
          stroke={ringColor(data)}
          strokeOpacity={RING_ALPHA}
          strokeWidth={RING_WIDTH}
        />
      )}
      <path
        // Inset by half the border: like a CSS border, all of it stays inside the node rect.
        d={cylinderPath(box, -border / 2)}
        fill={style.fill}
        stroke={style.stroke}
        strokeWidth={border}
        strokeDasharray={normalizeDash(style.strokeDash) || undefined}
        style={{ filter: dropShadow(data) }}
      />
      {selected && (
        <path d={cylinderOutlinePath(box, 1 + ring / 2)} fill="none" stroke={ACCENT.base} strokeWidth={ring} />
      )}
    </svg>
  );
}
