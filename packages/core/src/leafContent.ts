/**
 * Where the content of a leaf box goes: the icon in the top left corner and the label, sublabel and
 * endpoint centered. A diamond has its room around the middle, so there the icon is centered above the
 * text, and a label may take two lines. Shared by the canvas (React Flow) and export (SVG), so that a box
 * reads the same in both: each used to lay its text out on its own, and the same document looked different.
 */
import { cylinderCapRadius, isCylinder, isDiamond } from "./shape.js";
import { ICON_SIZE, NODE_PAD, estimateTextWidth } from "./text.js";
import type { SceneNode, Vec2 } from "./types.js";

/** One line of text, centered on `x`, with its baseline on `y` */
export interface LeafTextLine {
  text: string;
  /** The field of the node it comes from. A label in a diamond can be two lines. */
  part: "label" | "sublabel" | "endpoint";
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

/** Baseline distance of the two lines of a label, in label sizes */
const LABEL_LEADING = 1.3;
/** Top of the icon in a diamond, as a share of its height: low enough for the sides to clear the icon */
const DIAMOND_ICON_TOP = 0.11;
const DIAMOND_ICON_GAP = 4;

/** Every way to set a label: on one line, or on two broken at a space. */
function labelBreaks(label: string): string[][] {
  const out = [[label]];
  for (const m of label.matchAll(/\s+/g)) {
    const two = [label.slice(0, m.index), label.slice(m.index + m[0].length)];
    if (two.every((s) => s !== "")) out.push(two);
  }
  return out;
}

/**
 * The content of a diamond: label, sublabel and endpoint in one block around the middle. Each line has
 * the room between the slanted sides at its own height. The label stays on one line if it fits; otherwise
 * it is broken where its widest line fits best. What still overflows is squeezed like in any other box.
 */
function diamondContent(n: LeafInput, fs: number): LeafContent {
  const { rect: r, style: st } = n;
  const icon = nodeIcon(n) ? { x: r.x + (r.w - ICON_SIZE) / 2, y: r.y + r.h * DIAMOND_ICON_TOP } : undefined;
  const cy = r.y + r.h / 2;

  const setIn = (label: readonly string[]): LeafTextLine[] => {
    const lines: LeafTextLine[] = [];
    let y = 0;
    const line = (part: LeafTextLine["part"], text: string, color: string, size: number, weight: 400 | 600): void => {
      const prev = lines[lines.length - 1];
      if (prev) y += part === "label" ? Math.round(fs * LABEL_LEADING) : prev.size * 1.2;
      lines.push({ text, part, x: r.x + r.w / 2, y, color, size, weight, maxWidth: 0 });
    };
    for (const text of label) line("label", text, st.textColor, fs, 600);
    if (n.sublabel) line("sublabel", n.sublabel, st.subColor, fs - 2, 400);
    if (n.endpoint) line("endpoint", n.endpoint, st.subColor, fs - 3, 400);

    // Capitals are about 0.7 high: the block runs from the top of the first line to the last baseline.
    const capitals = fs * 0.7;
    let top = cy - (capitals + y) / 2;
    if (icon) top = Math.max(top, icon.y + ICON_SIZE + DIAMOND_ICON_GAP);
    for (const l of lines) {
      l.y += top + capitals;
      const far = Math.max(cy - (l.y - l.size * 0.7), l.y + l.size * 0.2 - cy);
      // Never 0: that would mean a line without a limit.
      l.maxWidth = Math.max(l.size, r.w * (1 - far / (r.h / 2)) - NODE_PAD * 2);
    }
    return lines;
  };
  /** How full the fullest line of the label is. Above 1 it is squeezed. */
  const fill = (lines: readonly LeafTextLine[]): number =>
    Math.max(...lines.filter((l) => l.part === "label").map((l) => estimateTextWidth(l.text, l.size) / l.maxWidth));

  const [whole, ...broken] = labelBreaks(n.label).map(setIn) as [LeafTextLine[], ...LeafTextLine[][]];
  let lines = whole;
  if (fill(whole) > 1) for (const b of broken) if (fill(b) < fill(lines)) lines = b;
  return { icon, lines };
}

/** The content of a leaf in the coordinates of `n.rect`; `fontSize` is the label size of the theme. */
export function leafContent(n: LeafInput, fontSize: number): LeafContent {
  if (isDiamond(n)) return diamondContent(n, fontSize);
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
  const line = (part: LeafTextLine["part"], text: string, y: number, color: string, size: number, weight: 400 | 600): void => {
    lines.push({ text, part, x: cx, y, color, size, weight, maxWidth });
  };
  if (n.sublabel) {
    line("label", n.label, cy - fontSize * 0.15, st.textColor, fontSize, 600);
    line("sublabel", n.sublabel, cy + fontSize * 1.05, st.subColor, fontSize - 2, 400);
  } else {
    line("label", n.label, cy + fontSize * 0.35, st.textColor, fontSize, 600);
  }
  if (n.endpoint) line("endpoint", n.endpoint, endpointY, st.subColor, fontSize - 3, 400);

  return {
    icon: nodeIcon(n) ? { x: r.x + 8, y: r.y + (cylinder ? cap * 2 + 2 : 8) } : undefined,
    lines,
  };
}
