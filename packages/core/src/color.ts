/**
 * Edge label colors, derived from the line's own color so that a label reads as part of its line.
 *
 * Renderers need **literal** colors: an exported SVG goes to rasterizers and viewers that cannot
 * resolve `color-mix()`. So the mix is computed here, and the exporter and the canvas share it.
 */
import { DEFAULT_THEME, EDGE_LABEL_TAG } from "./constants.js";

/** Channels 0–255, not necessarily whole. */
export type Rgb = readonly [number, number, number];

/**
 * Reads `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()` and `rgba()`. Alpha is dropped: a label has
 * to stay readable however faint its line is. Anything else (named colors, `hsl()`, `var()`) returns
 * undefined, because the document may hold any string as a color.
 */
export function parseColor(color: string): Rgb | undefined {
  const s = color.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as unknown as Rgb;
  }
  const body = /^rgba?\(([^()]*)\)$/.exec(s)?.[1];
  if (body === undefined) return undefined;
  const parts = body.split(/[\s,/]+/).filter(Boolean);
  if (parts.length !== 3 && parts.length !== 4) return undefined;
  const channels = parts.slice(0, 3).map((p) => {
    if (!/^(\d+|\d*\.\d+)%?$/.test(p)) return NaN;
    const v = p.endsWith("%") ? (parseFloat(p) * 255) / 100 : parseFloat(p);
    return Math.min(255, v);
  });
  return channels.some(Number.isNaN) ? undefined : (channels as unknown as Rgb);
}

/** Like [[parseColor]], with the alpha (0–1). An alpha that cannot be read fails the whole color. */
export function parseColorAlpha(color: string): { rgb: Rgb; alpha: number } | undefined {
  const rgb = parseColor(color);
  if (!rgb) return undefined;
  const s = color.trim().toLowerCase();
  if (s.startsWith("#")) {
    const digits = s.length === 5 ? s[4]! + s[4]! : s.slice(7);
    return { rgb, alpha: s.length === 5 || s.length === 9 ? parseInt(digits, 16) / 255 : 1 };
  }
  const a = s.slice(s.indexOf("(") + 1, -1).split(/[\s,/]+/).filter(Boolean)[3];
  if (a === undefined) return { rgb, alpha: 1 };
  if (!/^(\d+|\d*\.\d+)%?$/.test(a)) return undefined;
  return { rgb, alpha: Math.min(1, a.endsWith("%") ? parseFloat(a) / 100 : parseFloat(a)) };
}

/** `share` of `a` and the rest of `b`, channel by channel in sRGB: CSS `color-mix(in srgb, …)`. */
function mix(a: Rgb, b: Rgb, share: number): string {
  return "#" + a.map((v, i) => Math.round(v * share + b[i]! * (1 - share)).toString(16).padStart(2, "0")).join("");
}

/** What the colors of a label tag are mixed from. There is one per color mode (`DiagramPalette.edgeLabel`). */
export interface EdgeLabelTag {
  fill: string;
  /** Share of the line color in the outline; the rest is `fill` */
  borderShare: number;
  /** Share of the line color in the text; the rest is `ink` */
  textShare: number;
  ink: string;
  /** The line color to use for a line whose color cannot be parsed */
  fallback: string;
}

export const LIGHT_EDGE_LABEL: EdgeLabelTag = { ...EDGE_LABEL_TAG, fallback: DEFAULT_THEME.edgeColor };

/**
 * Outline and text color of the label tag of a line drawn in `lineColor`. `tag` is the one of the color
 * mode; `lineColor` is the color as drawn, so in dark mode the converted one.
 *
 * A color that cannot be parsed takes the tag of the default line color. Using the string itself
 * would not be safe: `yellow` text on a white tag cannot be read. The neutral tag can, on any line.
 */
export function edgeLabelColors(lineColor: string, tag: EdgeLabelTag = LIGHT_EDGE_LABEL): { border: string; text: string } {
  const c = parseColor(lineColor) ?? parseColor(tag.fallback)!;
  return {
    border: mix(c, parseColor(tag.fill)!, tag.borderShare),
    text: mix(c, parseColor(tag.ink)!, tag.textShare),
  };
}

/** WCAG relative luminance, 0 (black) to 1 (white). Alpha is ignored, NaN when the color cannot be parsed. */
export function luminance(color: string): number {
  const [r, g, b] = (parseColor(color) ?? [NaN, NaN, NaN]).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG contrast ratio of two colors, 1 to 21. Alpha is ignored: put a translucent color over what is
 * behind it first ([[compositeOver]]). NaN when a color cannot be parsed.
 */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The opaque color that shows when `color` lies on the opaque `behind`. One that draws nothing shows `behind`. */
export function compositeOver(color: string, behind: string): string {
  const c = parseColorAlpha(color);
  const b = parseColor(behind);
  return c && b ? mix(c.rgb, b, c.alpha) : behind;
}
