/**
 * Edge label colors, derived from the line's own color so that a label reads as part of its line.
 *
 * Renderers need **literal** colors: an exported SVG goes to rasterizers and viewers that cannot
 * resolve `color-mix()`. So the mix is computed here, and the exporter and the canvas share it.
 */
import { DEFAULT_THEME, EDGE_LABEL_TAG } from "./constants.js";

type Rgb = readonly [number, number, number];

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

/** `share` of `a` and the rest of `b`, channel by channel in sRGB: CSS `color-mix(in srgb, …)`. */
function mix(a: Rgb, b: Rgb, share: number): string {
  return "#" + a.map((v, i) => Math.round(v * share + b[i]! * (1 - share)).toString(16).padStart(2, "0")).join("");
}

/**
 * Outline and text color of the label tag of a line drawn in `lineColor`.
 *
 * A color that cannot be parsed takes the tag of the default line color. Using the string itself
 * would not be safe: `yellow` text on a white tag cannot be read. The neutral tag can, on any line.
 */
export function edgeLabelColors(lineColor: string): { border: string; text: string } {
  const c = parseColor(lineColor) ?? parseColor(DEFAULT_THEME.edgeColor)!;
  return {
    border: mix(c, parseColor(EDGE_LABEL_TAG.fill)!, EDGE_LABEL_TAG.borderShare),
    text: mix(c, parseColor(EDGE_LABEL_TAG.ink)!, EDGE_LABEL_TAG.textShare),
  };
}
