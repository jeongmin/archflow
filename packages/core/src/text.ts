/**
 * Label text width estimate and box padding: automatic label width (`resolve`), export rendering
 * (`svg.ts`) and layout diagnostics (`lintScene`) must use **the same formula**. Of the three,
 * resolve is inside core and the others depend on core, so this is the only shared place (the same
 * reason as `header.ts`).
 */
import type { Rect, SceneEdge, Size, Vec2 } from "./types.js";

/** Left and right padding inside a leaf label. The render uses `availW = w - NODE_PAD * 2`. */
export const NODE_PAD = 10;
/**
 * Cap of the automatic label width (2x the default width of 160). Longer labels are left to the
 * renderer's `textLength` compression and reported by layout diagnostics (W401). A variant default
 * width above this becomes the cap.
 */
export const AUTO_WIDTH_MAX = 320;
/** Side of the icon placeholder. On a leaf it is drawn at `(x + 8, y + 8)`. */
export const ICON_SIZE = 18;

/**
 * **Estimate** of the text width (in em). It does **not** measure real font metrics: it is a constant
 * table, so the same input always gives the same value, which keeps the determinism contract of
 * 06-export ("same input → same SVG bytes").
 *
 * The estimate is used **only to decide whether text overflows**. The actual fitting is done by the
 * renderer with `textLength` (backlog #48, decision (c)). So a slightly wrong estimate only means a
 * borderline label is or is not compressed; text is never clipped and the document never breaks.
 *
 * CJK and Hangul are **full-width**, nearly twice Latin. Without this distinction,
 * Korean, Chinese or Japanese labels that really overflow would be missed (a uniform `0.6` estimate
 * sees `AWS 운영망` ("AWS production") as 40% narrower).
 */
export function estimateTextWidth(s: string, fontSize: number): number {
  let em = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    // CJK unified ideographs, Hangul, kana and full-width symbols: counted as full-width.
    const wide =
      (c >= 0x1100 && c <= 0x115f) ||
      (c >= 0x2e80 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe30 && c <= 0xfe6f) ||
      (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) ||
      c >= 0x20000;
    em += wide ? 1 : 0.55;
  }
  return em * fontSize;
}

/** Edge label anchor: the middle point of the polyline when there is no `labelAnchor`. */
export function edgeLabelAnchor(e: SceneEdge): Vec2 | undefined {
  const pts = e.points;
  return e.labelAnchor ?? (pts.length > 0 ? pts[Math.floor(pts.length / 2)] : undefined);
}

/**
 * Horizontal and vertical padding (px) of the edge label background. This is how wide the background
 * hides the line, so a label on a horizontal line looks this far apart from it. The studio (React
 * Flow `labelBgPadding`) uses the same values.
 */
export const EDGE_LABEL_PAD_X = 8;
export const EDGE_LABEL_PAD_Y = 3;

/** Size of the edge label background: text width estimate + side padding, fontSize + vertical padding. */
export function edgeLabelSize(label: string, fontSize: number): Size {
  return { w: estimateTextWidth(label, fontSize) + EDGE_LABEL_PAD_X * 2, h: fontSize + EDGE_LABEL_PAD_Y * 2 };
}

/**
 * Edge label background rectangle. Export rendering (`svg.ts`) draws this box, label placement in scene
 * looks for room for it and layout diagnostics (W404) measure overlap with it, so they must use the same
 * formula. The text is centered with its baseline at `anchor.y + 0.3em`.
 */
export function edgeLabelRect(e: SceneEdge, fontSize: number): Rect | undefined {
  if (!e.label) return undefined;
  const anchor = edgeLabelAnchor(e);
  if (!anchor) return undefined;
  const { w, h } = edgeLabelSize(e.label, fontSize);
  return { x: anchor.x - w / 2, y: anchor.y - h / 2, w, h };
}

/** `3 nodes` · `1 node`: singular and plural in English messages. Pass `many` if irregular. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
