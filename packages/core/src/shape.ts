/**
 * Node shapes: geometry shared by the canvas (React Flow) and export (SVG), so that both draw the
 * same silhouette. A shape only changes how the box is **drawn**: the rect of the node stays what
 * layout, routing and diagnostics work with.
 */
import type { NODE_SHADOW } from "./constants.js";
import type { Rect, SceneNode } from "./types.js";

/**
 * Vertical radius of a cylinder cap, as a share of the box. The width decides it (an ellipse of
 * constant proportions reads as one viewing angle at every size), the height caps it so that a low
 * box keeps room for its label, and `min` keeps the cap of a narrow box from looking flat.
 * At the default 160×84 this gives 9.24.
 */
export const CYLINDER_CAP = { perWidth: 0.06, perHeight: 0.11, min: 6 } as const;

/** Vertical radius of the cap ellipse for a box of this size. The cap is twice this tall. */
export function cylinderCapRadius(w: number, h: number): number {
  return Math.min(Math.max(w * CYLINDER_CAP.perWidth, CYLINDER_CAP.min), h * CYLINDER_CAP.perHeight);
}

/** Whether this node is drawn as a cylinder. Containers never are, not even when collapsed to a card. */
export function isCylinder(n: Pick<SceneNode, "isContainer" | "style">): boolean {
  return !n.isContainer && n.style.shape === "cylinder";
}

/**
 * Which `NODE_SHADOW` this node is drawn with. Containers never cast one: they are the ground that the
 * boxes stand on.
 */
export function nodeShadow(n: Pick<SceneNode, "isContainer" | "style">): keyof typeof NODE_SHADOW | null {
  if (n.isContainer || n.style.shadow === false) return null;
  return n.style.shadow === true ? "raised" : "resting";
}

/** Whether a style color draws nothing, such as the outline of a band or the header fill of a container. */
export function isInvisible(color: string): boolean {
  return color === "transparent" || color === "none";
}

// Same rounding as the exporter's numbers, so the path bytes are deterministic.
const r2 = (x: number): number => Math.round(x * 100) / 100 + 0;

/**
 * Silhouette of a cylinder that fills `r`: the sides run on the left and right edges of the rect, and
 * the curves touch its top and bottom edges at the center. `outset` grows it evenly on all sides
 * (negative shrinks it), for the highlight and selection rings and for a border drawn inside the box.
 */
export function cylinderOutlinePath(r: Rect, outset = 0): string {
  const [x1, x2] = [r2(r.x - outset), r2(r.x + r.w + outset)];
  const cap = cylinderCapRadius(r.w, r.h);
  const rx = r2(Math.max(0, r.w / 2 + outset));
  const ry = r2(Math.max(0, cap + outset));
  const [top, bottom] = [r2(r.y + cap), r2(r.y + r.h - cap)];
  return `M${x1} ${top}A${rx} ${ry} 0 0 1 ${x2} ${top}V${bottom}A${rx} ${ry} 0 0 1 ${x1} ${bottom}Z`;
}

/**
 * The silhouette plus the front rim of the cap, as one path. The rim is drawn right to left: that
 * winds the same way as the silhouette, so the nonzero fill rule leaves no hole between the two.
 */
export function cylinderPath(r: Rect, outset = 0): string {
  const cap = cylinderCapRadius(r.w, r.h);
  const y = r2(r.y + cap);
  return (
    cylinderOutlinePath(r, outset) +
    `M${r2(r.x + r.w + outset)} ${y}` +
    `A${r2(Math.max(0, r.w / 2 + outset))} ${r2(Math.max(0, cap + outset))} 0 0 1 ${r2(r.x - outset)} ${y}`
  );
}
