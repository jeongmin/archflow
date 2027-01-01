/**
 * CSS values for what the two renderers must draw alike on a box: shadows, sheen and the highlight ring.
 * Pure functions, because node components are not render tested.
 */
import { nodeShadow, paletteFor } from "@archflow/core";
import type { ResolvedTheme, SceneNode, Sheen, ThemeMode } from "@archflow/core";

type Box = Pick<SceneNode, "isContainer" | "style" | "highlighted">;

/** Border width. A highlighted box gets a thicker one. */
export function borderWidth(n: Box): number {
  return n.style.strokeWidth + (n.highlighted ? 1.5 : 0);
}

/** The highlight ring of the exporter: its line runs `offset` outside the box. */
export const HIGHLIGHT_RING = { offset: 3, width: 2 } as const;

/** One stroke along the ring. */
export interface RingStroke {
  color: string;
  width: number;
  opacity: number;
}

/** The strokes of the highlight ring, the one underneath first: a mode with a halo has two. */
export function ringStrokes(theme: Pick<ResolvedTheme, "mode" | "selectionColor">): RingStroke[] {
  const { ringHalo } = paletteFor(theme.mode);
  const color = theme.selectionColor;
  const ring = { color, width: HIGHLIGHT_RING.width, opacity: 1 };
  return ringHalo ? [{ color, ...ringHalo }, ring] : [ring];
}

/** `box-shadow` of a rectangular box. */
export function boxShadow(n: Box, mode: ThemeMode): string | undefined {
  const level = nodeShadow(n);
  if (!level) return undefined;
  const s = paletteFor(mode).nodeShadow[level];
  // A box-shadow blur radius is twice the standard deviation.
  return `0 ${s.dy}px ${s.blur * 2}px rgba(${s.rgb},${s.opacity})`;
}

/** The same shadow as a `filter`, for a body drawn as an SVG path. */
export function dropShadow(n: Box, mode: ThemeMode): string | undefined {
  const level = nodeShadow(n);
  if (!level) return undefined;
  const s = paletteFor(mode).nodeShadow[level];
  return `drop-shadow(0 ${s.dy}px ${s.blur}px rgba(${s.rgb},${s.opacity}))`;
}

/**
 * `background` of a rectangular box: its fill, under the sheen if it has one. The gradient is measured on
 * the border box, which is the box of the node, and clipped to its corners.
 */
export function boxBackground(fill: string, sheen: Sheen | null): string {
  if (!sheen) return fill;
  const from = `color-mix(in srgb, ${sheen.color} ${Math.round(sheen.opacity * 1000) / 10}%, transparent)`;
  return `linear-gradient(to bottom, ${from}, transparent ${sheen.end * 100}%) border-box, ${fill}`;
}
