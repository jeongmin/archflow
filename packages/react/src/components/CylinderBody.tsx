/**
 * CylinderBody: what replaces the CSS box (border, background, shadow, rings) of a leaf drawn as a
 * cylinder. Like [[LeafNode]] it is a pure render wrapper: the geometry comes from core, which the
 * SVG exporter uses too.
 */
import { useId, type CSSProperties } from "react";
import { ACCENT, cylinderOutlinePath, cylinderPath, nodeSheen, normalizeDash } from "@archflow/core";
import type { ArchNodeData } from "../toReactFlow.js";
import { borderWidth, dropShadow } from "../nodeLook.js";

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
  const { style, theme } = data;
  const sheen = nodeSheen(data, theme);
  // The id goes into `url(#…)`, where the punctuation of `useId` does not belong.
  const sheenId = `af-sheen-${useId().replace(/\W/g, "")}`;
  const box = { x: 0, y: 0, w: data.rect.w, h: data.rect.h };
  const border = borderWidth(data);
  // The selection ring repeats the outline (1px away) of a rectangular leaf.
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
      <path
        // Inset by half the border: like a CSS border, all of it stays inside the node rect.
        d={cylinderPath(box, -border / 2)}
        fill={style.fill}
        stroke={style.stroke}
        strokeWidth={border}
        strokeDasharray={normalizeDash(style.strokeDash) || undefined}
        style={{ filter: dropShadow(data, theme.mode) }}
      />
      {sheen && (
        <>
          <linearGradient id={sheenId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={sheen.color} stopOpacity={sheen.opacity} />
            <stop offset={sheen.end} stopColor={sheen.color} stopOpacity={0} />
          </linearGradient>
          <path className="af-sheen" d={cylinderPath(box)} fill={`url(#${sheenId})`} />
        </>
      )}
      {selected && (
        <path d={cylinderOutlinePath(box, 1 + ring / 2)} fill="none" stroke={ACCENT.base} strokeWidth={ring} />
      )}
    </svg>
  );
}
