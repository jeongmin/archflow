/**
 * Node shapes: geometry shared by the canvas (React Flow) and export (SVG), so that both draw the
 * same silhouette. A shape only changes how the box is **drawn**: the rect of the node stays what
 * layout, routing and diagnostics work with.
 */
import type { NODE_SHADOW } from "./constants.js";
import type { NodeShape, Rect, SceneNode } from "./types.js";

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

/** The shape this node is drawn in. Containers are always rectangles, also when collapsed to a card. */
export function drawnShape(n: Pick<SceneNode, "isContainer" | "style">): NodeShape {
  return n.isContainer ? "rect" : n.style.shape;
}

export function isCylinder(n: Pick<SceneNode, "isContainer" | "style">): boolean {
  return drawnShape(n) === "cylinder";
}

/** Lines meet such a node only at its four corners, which are the middles of the sides of its rect. */
export function isDiamond(n: Pick<SceneNode, "isContainer" | "style">): boolean {
  return drawnShape(n) === "diamond";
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

/** How far from a corner of a diamond its rounding starts, along the side. */
export const DIAMOND_CUT = 7;

/**
 * Silhouette of a diamond that fills `r`: its four rounded corners touch the middles of the sides of the
 * rect, so an arrowhead that ends there touches the line and not the point that the rounding cut off.
 * `outset` moves the sides outwards (negative inwards) and keeps them parallel, as for the cylinder.
 */
export function diamondPath(r: Rect, outset = 0): string {
  const [a, b] = [Math.max(r.w / 2, 1), Math.max(r.h / 2, 1)];
  const side = Math.hypot(a, b);
  const cut = Math.min(DIAMOND_CUT, side / 4);
  // A corner rounded by a quadratic curve ends halfway between its point and the chord. Growing both half
  // axes by the same share puts all four of them back on the rect.
  const grown = 1 + cut / (2 * side);
  const toSide = (a * b * grown) / side;
  const k = (grown * Math.max(0, toSide + outset)) / toSide;
  const [cx, cy] = [r.x + r.w / 2, r.y + r.h / 2];
  const [dx, dy] = [a / side, b / side];
  // Corners keep the same center of curvature, so the blunt ones at top and bottom grow less.
  const flat = Math.max(0, cut + (outset * b) / a);
  const sharp = Math.max(0, cut + (outset * a) / b);
  const at = (x: number, y: number): string => `${r2(cx + x)} ${r2(cy + y)}`;
  const [A, B] = [a * k, b * k];
  return (
    `M${at(-flat * dx, -B + flat * dy)}Q${at(0, -B)} ${at(flat * dx, -B + flat * dy)}` +
    `L${at(A - sharp * dx, -sharp * dy)}Q${at(A, 0)} ${at(A - sharp * dx, sharp * dy)}` +
    `L${at(flat * dx, B - flat * dy)}Q${at(0, B)} ${at(-flat * dx, B - flat * dy)}` +
    `L${at(-A + sharp * dx, sharp * dy)}Q${at(-A, 0)} ${at(-A + sharp * dx, -sharp * dy)}Z`
  );
}

/** The body of a node in `r`, or null for a rectangle, which the renderers draw with their own means. */
export function bodyPath(shape: NodeShape, r: Rect, outset = 0): string | null {
  return shape === "cylinder" ? cylinderPath(r, outset) : outlinePath(shape, r, outset);
}

/** The silhouette alone, for rings: what [[bodyPath]] draws without the lines inside it. */
export function outlinePath(shape: NodeShape, r: Rect, outset = 0): string | null {
  if (shape === "cylinder") return cylinderOutlinePath(r, outset);
  return shape === "diamond" ? diamondPath(r, outset) : null;
}
