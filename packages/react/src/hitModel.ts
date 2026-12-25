/**
 * Container hit model: the option adopted in docs/design/spike-rf-hit.md (a combination of wrapper
 * pointer-events) turned into pure logic. Inner fill=none (pass-through), header/border=auto (grip).
 * ContainerNode exists only as a thin wrapper that applies these functions' results to styles.
 */
import type { Rect, Vec2 } from "@archflow/core";

export type ContainerPart = "fill" | "border" | "header";
export type ContainerHitZone = ContainerPart | "outside";

/** Exactly as the spike adopted: only fill passes through (none), header/border are grips (auto). */
export function pointerEventsFor(part: ContainerPart): "none" | "auto" {
  return part === "fill" ? "none" : "auto";
}

export interface ContainerHitTestInput {
  /** The container's render rectangle (x/y must share point's coordinate origin, usually 0,0). */
  rect: Rect;
  /** Hit point in coordinates relative to the rect origin. */
  point: Vec2;
  /** Border frame ring thickness (px). The spike recommends ≈8px. */
  borderWidth: number;
  /**
   * Header strip height (px). 0 or unset = no header (e.g. a collapsed card).
   *
   * > [!note] If a production caller appears, the value to pass is the **render band height**
   * > (`HEADER_HEIGHT` in `ContainerNode`), **not** `contentOffset(def).y` from `@archflow/layout`:
   * > the latter includes `padding.t`, so the header hit area would be oversized by that much (the
   * > grip area would reach over the first child).
   */
  headerHeight?: number;
}

/**
 * Decides which region of the container a point is in: fill (pass-through) / border (grip) /
 * header (grip) / outside (outside the rectangle). ContainerNode applies the value from
 * pointerEventsFor for this decision to each DOM region.
 */
export function hitTestContainer(input: ContainerHitTestInput): ContainerHitZone {
  const { rect, point, borderWidth, headerHeight = 0 } = input;
  const { x, y } = point;

  if (x < 0 || y < 0 || x > rect.w || y > rect.h) return "outside";
  if (headerHeight > 0 && y <= headerHeight) return "header";

  const nearLeft = x <= borderWidth;
  const nearRight = x >= rect.w - borderWidth;
  const nearTop = y <= borderWidth;
  const nearBottom = y >= rect.h - borderWidth;
  if (nearLeft || nearRight || nearTop || nearBottom) return "border";

  return "fill";
}
