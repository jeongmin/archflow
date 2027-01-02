/** The legend of a Scene as SVG. It computes nothing: compile placed every entry. */
import type { ArrowMarker, DiagramPalette, SceneLegend, Vec2 } from "@archflow/core";
import { trimEdgePath } from "@archflow/core";
import { dashArray, escAttr, escText, num } from "./util.js";

/** The arrowhead shapes of the edges, handed in by the renderer that draws them. */
type Marker = (kind: ArrowMarker, p: Vec2, angle: number, color: string) => string;

export function renderLegend(legend: SceneLegend, palette: DiagramPalette, marker: Marker): string {
  const entries = legend.entries.map((e) => {
    const { color, width } = e.style;
    const dash = dashArray(e.style.dash);
    const line = trimEdgePath(`M${num(e.x1)} ${num(e.y)}L${num(e.x2)} ${num(e.y)}`, e.style, width);
    return (
      `<g class="af-legend-entry" data-kind="${escAttr(e.kind)}">` +
      `<path d="${line.d}" fill="none" stroke="${escAttr(color)}" stroke-width="${num(width)}" ` +
      `stroke-linecap="round"` +
      (dash ? ` stroke-dasharray="${dash}"` : "") +
      (dash && line.dashOffset ? ` stroke-dashoffset="${num(line.dashOffset)}"` : "") +
      `/>` +
      marker(e.style.arrowEnd, { x: e.x2, y: e.y }, 0, color) +
      marker(e.style.arrowStart, { x: e.x1, y: e.y }, Math.PI, color) +
      `<text x="${num(e.textX)}" y="${num(e.textY)}" fill="${palette.legendText}" ` +
      `font-size="${num(legend.fontSize)}">${escText(e.label)}</text>` +
      `</g>`
    );
  });
  return `<g class="af-legend">${entries.join("")}</g>`;
}
