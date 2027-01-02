/**
 * Dark mode of the drawing (`theme.mode: dark`).
 *
 * A document is written in light-theme colors. In dark mode each of them is converted by **the role it
 * plays** (floor, surface, outline, header band, text, line), in OKLCH: the hue stays, the lightness is
 * remapped and the chroma is capped. So no dark color is picked by hand, and a color the document chose
 * gets its counterpart by the same rule as a default. Rationale: 04-architecture §1.8.
 *
 * `compile` converts the nodes, the edges and the theme of the Scene. Renderers never convert: they draw
 * the Scene, and take what they add themselves (label tags, shadows, placeholders) from [[paletteFor]].
 */
import { LIGHT_EDGE_LABEL, compositeOver, luminance, parseColor, parseColorAlpha, type EdgeLabelTag, type Rgb } from "./color.js";
import { DEFAULT_THEME, NODE_SHADOW } from "./constants.js";
import { isInvisible } from "./shape.js";
import type { ArchDoc, ResolvedStyle, ResolvedTheme, SceneNode, ThemeMode } from "./types.js";

// ── OKLCH ────────────────────────────────────────────────────────

/** Lightness 0–1, chroma, hue in radians. */
interface Lch {
  L: number;
  C: number;
  h: number;
}

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function toLch(rgb: Rgb): Lch {
  const [r, g, b] = rgb.map((c) => toLinear(c / 255)) as unknown as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    C: Math.hypot(A, B),
    h: Math.atan2(B, A),
  };
}

/** Out of gamut, the chroma is lowered until the color fits: the hue and the lightness are what count. */
function fromLch({ L, C, h }: Lch): Rgb {
  for (let i = 0, c = C; i < 40; i++, c *= 0.93) {
    const A = c * Math.cos(h);
    const B = c * Math.sin(h);
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    const rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    if (rgb.every((v) => v >= -0.0005 && v <= 1.0005)) {
      return rgb.map((v) => clamp(toGamma(v), 0, 1) * 255) as unknown as Rgb;
    }
  }
  return [L * 255, L * 255, L * 255];
}

/** Literal color string: hex, or `rgba()` when translucent. */
function css(lch: Lch, alpha = 1): string {
  const rgb = fromLch(lch).map(Math.round);
  if (alpha >= 1) return "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
  return `rgba(${rgb.join(",")},${Math.round(alpha * 1000) / 1000})`;
}

// ── The rule ─────────────────────────────────────────────────────

/** Hue of the neutral grays: the cool gray of the floor. */
const SLATE = 4.5;
/** Below this chroma a color is a gray. */
const CHROMATIC = 0.045;
/** Lightness of a white box, and how far a group sits below it. Depth is lightness: floor, group, box. */
const CARD = 0.295;
const STEP = 0.06;

/** The dark counterpart of a light neutral background: the page color of a dark GitHub README. */
export const DARK_FLOOR = "#0d1117";
/** The dark counterpart of the default `selectionColor`. */
const DARK_ACCENT = "#6cb0ff";

const isGray = (c: Lch): boolean => c.C < CHROMATIC;

/** `null` draws nothing and stays as it is, `undefined` cannot be read. */
function read(color: string): (Lch & { alpha: number }) | null | undefined {
  if (isInvisible(color.trim().toLowerCase())) return null;
  const c = parseColorAlpha(color);
  if (!c) return undefined;
  return c.alpha === 0 ? null : { ...toLch(c.rgb), alpha: c.alpha };
}

/** Whether a color can be converted. `transparent` and `none` need no conversion, so they can. */
export const isReadableColor = (color: string): boolean => read(color) !== undefined;

/** Converts one color and keeps its alpha. What is invisible or cannot be read comes back as written. */
function convert(color: string, rule: (lch: Lch) => Lch): string {
  const c = read(color);
  return c ? css(rule(c), c.alpha) : color;
}

// A floor keeps less chroma than anything else on the canvas, so a much fainter tint than `CHROMATIC`
// already counts as one: paper yellow has 0.025, the default background 0.003.
const TINTED_FLOOR = 0.01;
const FLOOR_L = toLch(parseColor(DARK_FLOOR)!).L;

/**
 * Background of the canvas. Every neutral one, the default included, becomes [[DARK_FLOOR]]. A tinted one
 * keeps its hue at the same lightness, so that whatever is drawn on it has the same contrast.
 * One that cannot be read becomes the default floor: everything on it is drawn for a dark one.
 */
export function darkFloor(color: string): string {
  const c = read(color);
  if (c === null) return color;
  if (c === undefined) return DARK_FLOOR;
  if (c.C < TINTED_FLOOR) return c.alpha === 1 ? DARK_FLOOR : css(toLch(parseColor(DARK_FLOOR)!), c.alpha);
  return css({ L: FLOOR_L, C: clamp(c.C, 0.02, 0.035), h: c.h }, c.alpha);
}

/**
 * Fill of a box. It keeps its place in the order floor, group, box, and a neutral one takes a little of
 * the hue of its outline (`hue`, null for a gray outline).
 */
function surface(c: Lch, group: boolean, hue: number | null): Lch {
  const box = c.L >= 0.9 ? CARD - (1 - c.L) * 0.35 : c.L >= 0.5 ? 0.25 + (0.9 - c.L) * 0.5 : c.L * 0.9;
  const L = Math.max(0, group ? box - STEP : box);
  if (!isGray(c)) return { L, C: Math.min(c.C * 1.2, 0.07), h: c.h };
  return hue === null ? { L, C: 0.018, h: SLATE } : { L, C: group ? 0.032 : 0.024, h: hue };
}

/** A gray outline is lifted until a box keeps 3:1 against what is behind it; a color is softened. */
const outline = (c: Lch): Lch =>
  isGray(c)
    ? { L: clamp(0.975 - 0.69 * c.L, 0.38, 0.6), C: 0.025, h: SLATE }
    : { L: clamp(c.L + 0.04, 0.68, 0.8), C: Math.min(c.C, 0.15), h: c.h };

/** Lines get lighter, not more vivid: a saturated line vibrates on a dark floor. */
const line = (c: Lch): Lch =>
  isGray(c)
    ? { L: clamp(1.18 - c.L, 0.6, 0.7), C: 0.022, h: SLATE }
    : { L: clamp(c.L + 0.2, 0.74, 0.82), C: Math.min(c.C, 0.13), h: c.h };

/** Text keeps its order of emphasis, upside down, and stops short of white. */
const text = (c: Lch): Lch => ({
  L: clamp(1.06 - 0.68 * c.L, 0.62, 0.93),
  C: isGray(c) ? 0.014 : c.C,
  h: isGray(c) ? SLATE : c.h,
});

/**
 * Text that is lighter than what it stands on, such as white on a solid blue. Its fill is dark in both
 * modes, so it stays light instead of turning over. The sublabel is one step lower. That step is smaller
 * than the one of [[text]]: the lightest converted fill is at 0.45, and 4.5:1 on it takes 0.84.
 */
const LIGHT_INK = { label: 0.93, sublabel: 0.85 } as const;

/** The band of a colored group is that color, deep. Without one it is a step above the group. */
function band(c: Lch, hue: number | null): Lch {
  if (hue !== null) return { L: 0.345, C: 0.078, h: hue };
  return isGray(c) ? surface(c, false, null) : { L: 0.36, C: clamp(c.C * 1.6, 0.06, 0.09), h: c.h };
}

/** Color of a line in dark mode. One that cannot be read comes back as written (W411). */
export const darkLine = (color: string): string => convert(color, line);

/** Color of text in dark mode, for text that stands on a box. One that cannot be read comes back as written. */
export const darkText = (color: string): string => convert(color, text);

// ── Theme ────────────────────────────────────────────────────────

/** The theme of a document that sets nothing but its mode. Its colors are light-theme colors. */
export function themeDefaults(mode: ThemeMode = "light"): ResolvedTheme {
  // 15% of a box on a dark floor cannot be seen.
  return mode === "dark" ? { ...DEFAULT_THEME, mode, dimOpacity: 0.3 } : DEFAULT_THEME;
}

/** The theme as the Scene carries it: unchanged in light mode, converted in dark mode. */
export function drawnTheme(theme: ResolvedTheme): ResolvedTheme {
  if (theme.mode !== "dark") return theme;
  return {
    ...theme,
    background: darkFloor(theme.background),
    edgeColor: darkLine(theme.edgeColor),
    // It colors a ring, which is a line. The default has the accent of its own.
    selectionColor: sameColor(theme.selectionColor, DEFAULT_THEME.selectionColor)
      ? DARK_ACCENT
      : darkLine(theme.selectionColor),
  };
}

/** The same document with another `theme.mode`, for rendering it dark or light without editing the file. */
export function withThemeMode(doc: ArchDoc, mode: ThemeMode): ArchDoc {
  return { ...doc, theme: { ...doc.theme, mode } };
}

function sameColor(a: string, b: string): boolean {
  if (a.trim().toLowerCase() === b.trim().toLowerCase()) return true;
  const [x, y] = [parseColorAlpha(a), parseColorAlpha(b)];
  return !!x && !!y && x.alpha === y.alpha && x.rgb.every((v, i) => Math.round(v) === Math.round(y.rgb[i]!));
}

// ── Nodes ────────────────────────────────────────────────────────

const NODE_COLORS = ["fill", "stroke", "textColor", "subColor", "headerFill"] as const;

/** The style fields of a node whose color cannot be read. `transparent` and `none` can. */
export function unreadableColors(style: ResolvedStyle): (typeof NODE_COLORS)[number][] {
  return NODE_COLORS.filter((k) => !isReadableColor(style[k]));
}

/** Whether a fill is the color of the canvas, which makes the box a hole in its group (`external`). */
function isHole(fill: string, background: string): boolean {
  // On a white canvas every box has its color, and is still a box.
  const c = parseColor(background);
  return sameColor(fill, background) && !c?.every((v) => v === 255);
}

/**
 * The colors a node is drawn in. `theme` is the one **as written** (`ResolvedModel.theme`); `group` is
 * whether the node is drawn as a container: a collapsed one is a card.
 *
 * All or nothing: with one color that cannot be read the whole style stays as written. Converting the
 * rest could put light text on a light fill.
 */
export function drawnStyle(style: ResolvedStyle, group: boolean, theme: ResolvedTheme): ResolvedStyle {
  if (theme.mode !== "dark") return style;
  const hole = isHole(style.fill, theme.background);
  // A hole is readable even if the background is not: it takes whatever the floor becomes.
  if (unreadableColors(style).some((k) => !(k === "fill" && hole))) return style;

  const stroke = read(style.stroke);
  const hue = stroke && !isGray(stroke) ? stroke.h : null;
  // What the text stands on, as written. What lies behind the box is not known here, only the canvas.
  const canvas = parseColor(theme.background) ? theme.background : DEFAULT_THEME.background;
  const box = compositeOver(style.fill, canvas);
  const ground = group ? compositeOver(style.headerFill, box) : box;
  const isLight = (color: string): boolean => luminance(compositeOver(color, ground)) > luminance(ground);
  const lightLabel = isLight(style.textColor);
  // The title of a colored group is a pale tint of that color.
  const tint = (L: number, C: number, light: number | null) => (c: Lch): Lch =>
    group && hue !== null ? { L, C, h: hue } : light !== null ? { L: light, C: 0.014, h: SLATE } : text(c);
  return {
    ...style,
    fill: hole ? darkFloor(theme.background) : convert(style.fill, (c) => surface(c, group, hue)),
    stroke: convert(style.stroke, outline),
    headerFill: convert(style.headerFill, (c) => band(c, hue)),
    textColor: convert(style.textColor, tint(0.89, 0.07, lightLabel ? LIGHT_INK.label : null)),
    // With a light label the sublabel is light too, also when the document left it at the dark default.
    subColor: convert(
      style.subColor,
      tint(0.78, 0.05, lightLabel || isLight(style.subColor) ? LIGHT_INK.sublabel : null),
    ),
  };
}

/**
 * The mode one node of a Scene is drawn in: `light` in a dark drawing when its colors could not be
 * converted. Take its icon (`getIconDataUri`) and icon placeholder for this mode, not for the mode of the
 * theme: they stand on its light box.
 */
export function nodeMode(n: Pick<SceneNode, "style">, theme: Pick<ResolvedTheme, "mode">): ThemeMode {
  return theme.mode === "dark" && unreadableColors(n.style).length === 0 ? "dark" : "light";
}

// ── What renderers add ───────────────────────────────────────────

/** A vertical gradient over a box, from `opacity` at its top to nothing at `end` (share of its height). */
export interface Sheen {
  color: string;
  opacity: number;
  end: number;
}

/** The colors a drawing has beside those of its Scene. Both renderers take them from here. */
export interface DiagramPalette {
  /** The tag under an edge label: fill it with `fill`, outline and text come from `edgeLabelColors(line, edgeLabel)` */
  edgeLabel: EdgeLabelTag;
  /** Per level of `nodeShadow()`. `blur` is a standard deviation, as in `NODE_SHADOW` */
  nodeShadow: Record<keyof typeof NODE_SHADOW, { dy: number; blur: number; rgb: string; opacity: number }>;
  /** The two letters drawn for an icon the packs do not have */
  iconPlaceholder: { fill: string; stroke: string; text: string };
  /** Light from above on a box. Ask [[nodeSheen]] which boxes have it */
  sheen: Sheen | null;
  /** A second, wider ring drawn under the highlight ring, in the same color */
  ringHalo: { width: number; opacity: number } | null;
  /** The labels of the legend, which stand on the background */
  legendText: string;
  /** Text of the count badges (`+N`, `×N`) that the exporter fills with `theme.selectionColor` */
  badgeText: string;
  /** The count badges of the canvas, which have their own fill */
  canvasBadge: { fill: string; text: string };
  /** The toolbar of the standalone HTML file */
  viewer: { text: string; background: string; shadow: string };
}

const LIGHT_PALETTE: DiagramPalette = {
  edgeLabel: LIGHT_EDGE_LABEL,
  nodeShadow: NODE_SHADOW,
  iconPlaceholder: { fill: "#e2e8f0", stroke: "#94a3b8", text: "#475569" },
  sheen: null,
  ringHalo: null,
  legendText: "#334155",
  badgeText: "#ffffff",
  canvasBadge: { fill: "rgba(0,0,0,0.55)", text: "#fff" },
  viewer: { text: "#334155", background: "rgba(255,255,255,0.85)", shadow: "0 1px 4px rgba(0,0,0,0.15)" },
};

/** A shadow of slate at 10% cannot be seen on a dark floor: black, wider and more of it. */
const darkShadow = (s: { dy: number; blur: number; opacity: number }) => ({
  dy: s.dy * 2,
  blur: s.blur * 1.8,
  rgb: "0,0,0",
  opacity: Math.min(0.55, s.opacity * 4.5),
});

const DARK_INK = "#e6edf3";

const DARK_PALETTE: DiagramPalette = {
  edgeLabel: {
    fill: css({ L: 0.235, C: 0.018, h: SLATE }),
    borderShare: 0.42,
    textShare: 0.78,
    ink: DARK_INK,
    fallback: darkLine(DEFAULT_THEME.edgeColor),
  },
  nodeShadow: { resting: darkShadow(NODE_SHADOW.resting), raised: darkShadow(NODE_SHADOW.raised) },
  iconPlaceholder: { fill: "#283241", stroke: "#4a566a", text: "#c5cedb" },
  sheen: { color: "#ffffff", opacity: 0.085, end: 0.65 },
  ringHalo: { width: 7, opacity: 0.2 },
  legendText: "#c3cedd",
  // The accent is light in dark mode, so the text on it is dark.
  badgeText: DARK_FLOOR,
  canvasBadge: { fill: "rgba(230,237,243,0.85)", text: DARK_FLOOR },
  viewer: {
    text: darkText(LIGHT_PALETTE.viewer.text),
    background: convert(LIGHT_PALETTE.viewer.background, (c) => surface(c, false, null)),
    shadow: "0 1px 4px rgba(0,0,0,0.5)",
  },
};

export function paletteFor(mode: ThemeMode): DiagramPalette {
  return mode === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
}

/**
 * The sheen of a node of a Scene, null for one without. Only opaque boxes have it: a group is ground, and
 * so is a box in the color of the canvas. `theme` is that of the Scene.
 */
export function nodeSheen(
  n: Pick<SceneNode, "isContainer" | "collapsed" | "style">,
  theme: Pick<ResolvedTheme, "mode" | "background">,
): Sheen | null {
  const group = n.isContainer && !n.collapsed;
  if (group || nodeMode(n, theme) === "light") return null;
  const fill = read(n.style.fill);
  if (!fill || fill.alpha <= 0.9 || sameColor(n.style.fill, theme.background)) return null;
  return paletteFor(theme.mode).sheen;
}
