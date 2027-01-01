/**
 * Where the content of a leaf box goes: the icon in the top left corner and the label, sublabel and
 * endpoint centered. Shared by the canvas (React Flow) and export (SVG), so that a box reads the same
 * in both: each used to lay its text out on its own, and the same document looked different.
 */
import { cylinderCapRadius, isCylinder } from "./shape.js";
import { NODE_PAD, estimateTextWidth } from "./text.js";
import type { SceneNode, Vec2 } from "./types.js";

/** One line of text, centered on `x`, with its baseline on `y` */
export interface LeafTextLine {
  text: string;
  x: number;
  y: number;
  color: string;
  size: number;
  weight: 400 | 600;
  /** The line is squeezed to this width when it overflows ([[textOverflows]]) */
  maxWidth: number;
}

export interface LeafContent {
  /** Top left corner of the icon, when the box has one */
  icon?: Vec2;
  lines: LeafTextLine[];
}

type LeafInput = Pick<SceneNode, "rect" | "isContainer" | "style" | "label" | "sublabel" | "endpoint" | "icon">;

/**
 * Whether text is wider than its room, by the estimate. Both renderers then squeeze it with
 * `textLength` instead of clipping it, so a long label stays readable in full.
 */
export function textOverflows(s: string, fontSize: number, maxWidth: number): boolean {
  return maxWidth > 0 && estimateTextWidth(s, fontSize) > maxWidth;
}

/** The icon of a node: its own, else the one of its style */
export function nodeIcon(n: Pick<SceneNode, "icon" | "style">): string | undefined {
  return n.icon ?? (n.style.icon || undefined);
}

/**
 * How far the label block of a cylinder moves down. The body under the cap is centered one cap radius
 * below the center of the box; an endpoint line at the bottom takes that room back when it is scarce.
 */
function cylinderTextShift(n: LeafInput, cap: number, fs: number, endpointY: number): number {
  if (!n.endpoint) return cap;
  const lastBaseline = n.rect.y + n.rect.h / 2 + fs * (n.sublabel ? 1.05 : 0.35);
  const endpointTop = endpointY - (fs - 3) * 0.75;
  return Math.min(cap, endpointTop - 5 - lastBaseline);
}

/** The content of a leaf in the coordinates of `n.rect`; `fontSize` is the label size of the theme. */
export function leafContent(n: LeafInput, fontSize: number): LeafContent {
  const { rect: r, style: st } = n;
  const cylinder = isCylinder(n);
  const cx = r.x + r.w / 2;
  // On a cylinder the content belongs to the body, so everything moves below the cap.
  const cap = cylinder ? cylinderCapRadius(r.w, r.h) : 0;
  // The bottom edge curves up towards the sides, where the ends of a long endpoint are.
  const endpointY = r.y + r.h - 6 - cap / 3;
  const cy = r.y + r.h / 2 + (cylinder ? cylinderTextShift(n, cap, fontSize, endpointY) : 0);
  // The box width is the constant `defaultSize` and knows nothing of the label length (layout does not
  // measure text), so a leaf label can overflow just as a header can.
  const maxWidth = r.w - NODE_PAD * 2;
  const lines: LeafTextLine[] = [];
  const line = (text: string, y: number, color: string, size: number, weight: 400 | 600): void => {
    lines.push({ text, x: cx, y, color, size, weight, maxWidth });
  };
  if (n.sublabel) {
    line(n.label, cy - fontSize * 0.15, st.textColor, fontSize, 600);
    line(n.sublabel, cy + fontSize * 1.05, st.subColor, fontSize - 2, 400);
  } else {
    line(n.label, cy + fontSize * 0.35, st.textColor, fontSize, 600);
  }
  if (n.endpoint) line(n.endpoint, endpointY, st.subColor, fontSize - 3, 400);

  return {
    icon: nodeIcon(n) ? { x: r.x + 8, y: r.y + (cylinder ? cap * 2 + 2 : 8) } : undefined,
    lines,
  };
}
