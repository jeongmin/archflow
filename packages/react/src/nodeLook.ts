/**
 * CSS values for what the two renderers must draw alike on a box: shadows and the highlight ring.
 * Pure functions, because node components are not render tested.
 */
import { NODE_SHADOW, isInvisible, nodeShadow } from "@archflow/core";
import type { SceneNode } from "@archflow/core";

type Box = Pick<SceneNode, "isContainer" | "style" | "highlighted">;

/** Border width. A highlighted box gets a thicker one. */
export function borderWidth(n: Box): number {
  return n.style.strokeWidth + (n.highlighted ? 1.5 : 0);
}

/**
 * Color of the highlight ring. A leaf uses its own outline. Containers use their title color: their
 * default outline is too pale to signal anything, and a band has none.
 */
export function ringColor(n: Box): string {
  return n.isContainer || isInvisible(n.style.stroke) ? n.style.textColor : n.style.stroke;
}

/** Share of the ring color that shows. Applied outside the color, which can be any CSS color. */
export const RING_ALPHA = 0.33;
export const RING_WIDTH = 3;

/** `box-shadow` of a rectangular box: the highlight ring on top of the shadow. */
export function boxShadow(n: Box): string | undefined {
  const level = nodeShadow(n);
  const layers: string[] = [];
  if (n.highlighted) {
    layers.push(`0 0 0 ${RING_WIDTH}px color-mix(in srgb, ${ringColor(n)} ${RING_ALPHA * 100}%, transparent)`);
  }
  if (level) {
    const s = NODE_SHADOW[level];
    // A box-shadow blur radius is twice the standard deviation.
    layers.push(`0 ${s.dy}px ${s.blur * 2}px rgba(${s.rgb},${s.opacity})`);
  }
  return layers.length > 0 ? layers.join(", ") : undefined;
}

/** The same shadow as a `filter`, for a body drawn as an SVG path. */
export function dropShadow(n: Box): string | undefined {
  const level = nodeShadow(n);
  if (!level) return undefined;
  const s = NODE_SHADOW[level];
  return `drop-shadow(0 ${s.dy}px ${s.blur}px rgba(${s.rgb},${s.opacity}))`;
}
