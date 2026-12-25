/**
 * Wheel zoom: 03-ux §9.1 camera row *"wheel / Mod+wheel → zoom / **precise zoom**"*.
 *
 * ## Why we handle it ourselves
 *
 * RF v12 has **no zoom speed prop**: it uses d3-zoom's default `wheelDelta` as is. Measured:
 *
 * | Input | Factor per tick (deltaY 100) |
 * |---|---|
 * | wheel | **×1.149** (15%). User feedback: *"sensitivity is too strong to zoom to the level I want"* |
 * | `Mod`+wheel | ×1.149, **the same as a plain wheel**. The "precise zoom" of §9.1 was unimplemented |
 * | trackpad pinch | ×1.516 (52%): d3's `wheelDelta` multiplies `ctrlKey` by **10** |
 *
 * There is no knob to change the speed, so `zoomOnScroll` is turned off and we take the wheel.
 *
 * ## Exponential curve
 *
 * `factor = exp(-deltaY × k)`. Being multiplicative, it moves by the **same ratio at any zoom level**
 * (linear add/subtract makes 10%p at 100% and 10%p at 20% feel completely different), and it is
 * **symmetric**: zooming in and out by the same amount lands exactly where it started
 * (`exp(a)·exp(−a) = 1`). With the d3 default that round trip was slightly off at 1.0007.
 *
 * ## Holds the point under the cursor
 *
 * Zoom has to be anchored at the **pointer**, not the screen center: you move toward what you are
 * looking at. `anchoredViewport` does the correction: it adjusts translate so the flow position under
 * the cursor is the same before and after.
 */
import type { Vec2 } from "@archflow/core";

/**
 * Sensitivity (`k`) per input type. The factor per deltaY 100 is `exp(100k)`.
 *
 * - `normal` 5%: 1/3 of the earlier 15%. One tick is visible, and two or three ticks reach the zoom
 *   you want.
 * - `precise` 1.5%: while holding `Mod`. For nudging one step at a time during finishing work.
 * - `pinch` 10%: two fingers on a trackpad. The gesture is continuous, so the per-tick value must be
 *   small, and the deltaY size from the browser already carries the sense of being proportional to
 *   finger travel.
 */
export const ZOOM_K = {
  normal: Math.log(1.05) / 100,
  precise: Math.log(1.015) / 100,
  pinch: Math.log(1.1) / 100,
} as const;

export type ZoomMode = keyof typeof ZOOM_K;

/**
 * Which mode this wheel event is in.
 *
 * **`Mod` and trackpad pinch collide on Windows**: both are `ctrlKey` (on macOS Mod is `metaKey`, so
 * they are distinct). On a collision, choose `precise`: a modifier the user pressed deliberately
 * outranks an accidental gesture, and a pinch becoming more precise is not a change for the worse.
 */
export function zoomModeOf(e: { ctrlKey: boolean; metaKey: boolean }): ZoomMode {
  if (e.metaKey) return "precise"; // Mod on macOS
  if (e.ctrlKey) return "precise"; // Mod on Windows: overlaps pinch, see the comment above
  return "normal";
}

/** Factor for one wheel event. `deltaY < 0` zooms in (scrolling up gets closer). */
export function zoomFactor(deltaY: number, mode: ZoomMode = "normal"): number {
  return Math.exp(-deltaY * ZOOM_K[mode]);
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/**
 * The viewport that applies the new zoom while **holding the point under the pointer in place**.
 *
 * `pointer` is in screen coordinates relative to the canvas container (origin at its top left). The
 * flow position under the cursor, `f = (p − t) / z`, must be the same after zooming, so `t' = p − f·z'`.
 *
 * The zoom is clamped with `min`/`max` **first, then** corrected: computing translate with the
 * unclamped zoom pushes the screen sideways at the limit.
 */
export function anchoredViewport(
  vp: Viewport,
  factor: number,
  pointer: Vec2,
  min: number,
  max: number,
): Viewport {
  const zoom = Math.min(max, Math.max(min, vp.zoom * factor));
  if (zoom === vp.zoom) return vp; // Do nothing when stuck at a limit (so the pan does not leak)
  const fx = (pointer.x - vp.x) / vp.zoom;
  const fy = (pointer.y - vp.y) / vp.zoom;
  return { x: pointer.x - fx * zoom, y: pointer.y - fy * zoom, zoom };
}
