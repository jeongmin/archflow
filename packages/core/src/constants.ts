import type { Defaults, KindDef, ResolvedTheme, VariantDef } from "./types.js";
import { LIGHT } from "./tokens.js";

/** [R3] Node/view id pattern */
export const ID_RE = /^[a-z][a-z0-9_-]{0,63}$/;

/**
 * Document theme defaults: values the user can override with `theme:` in YAML. App chrome tokens are
 * a different layer (see the table in the header comment of [[tokens]]). **They reference the
 * literal ramp**, because export SVG cannot resolve CSS variables.
 *
 * Three values were out of step with the chrome and the spec, and the difference was **visible to
 * the user** (design system cleanup, 2026-08-13):
 *
 * | | Before | Now | Rationale |
 * |---|---|---|---|
 * | `background` | `#f8fafc` | `LIGHT.surface.canvas` (`#f7f8fa`) | 03-ux §10 fixes this as the canvas background. The screen used it and only export differed |
 * | `font` | `"Segoe UI", system-ui` | `LIGHT.font.ui` | The screen and export used different typefaces |
 * | `selectionColor` | `#3b82f6` | `LIGHT.accent.base` (`#2563eb`) | 03-ux §3.2 and §10 fix this as the selection/active color |
 *
 * > [!warning] The name `selectionColor` is **wrong**
 * > Export uses this value not for selection but for the **highlight ring** (`focus: highlight`,
 * > §5.1): selection is session state and never appears in an export. Renaming it needs a W305
 * > deprecation cycle because it is a document field (same procedure as #83). This time only the
 * > value was corrected, and the rename went to the backlog.
 */
export const DEFAULT_THEME: ResolvedTheme = {
  mode: "light",
  background: LIGHT.surface.canvas,
  font: LIGHT.font.ui,
  fontSize: 13,
  edgeColor: "#566275",
  dimOpacity: 0.15,
  selectionColor: LIGHT.accent.base,
};

export const DEFAULTS: Required<Defaults> = {
  node: { variant: "default" },
  edge: { kind: "default", routing: "orthogonal" },
  /**
   * Layout defaults.
   *
   * All four values were raised together on 2026-09-17. User report: *"the components are too close
   * together and the rendered result feels unbalanced and cramped overall"*. Measurement pinpointed
   * the source of that feeling: cards were 160×84 while the padding inside containers was **16**.
   * That is less than 1/5 of the card height, so cards looked pressed against the walls.
   *
   * | | Before | Now | Rationale |
   * |---|---|---|---|
   * | `padding` | 16 | **24** | About 1/3.5 of the card height (84). A multiple of 8, so it fits the grid |
   * | `gap` | 24 | **32** | Siblings need more room between them than to the container wall to read as one group |
   * | `nodeSpacing` | 48 | **64** | Neighbors in the same layer. 0.4 times the card width (160) |
   * | `layerSpacing` | 80 | **104** | Edges run through here, so it must be wider than the space between nodes |
   *
   * The point is that they were raised together, keeping the ratios. Raising only one breaks the
   * hierarchy: raise only `padding`, for example, and containers get looser than their children, so
   * groups look scattered.
   */
  layout: {
    direction: "RIGHT",
    nodeSpacing: 64,
    layerSpacing: 104,
    gap: 32,
    padding: 24,
  },
};

/** The 1 built-in kind [R5] */
export const BUILTIN_KINDS: Record<string, Required<KindDef>> = {
  default: {
    label: "default",
    color: DEFAULT_THEME.edgeColor,
    dash: "solid",
    width: 1.75,
    arrowStart: "none",
    arrowEnd: "arrow",
    routing: "orthogonal",
    animated: false,
  },
};

/**
 * The `arrow` marker: a filled triangle with a thin outline of the same color, whose round joins
 * soften the corners. The other marker kinds keep their own shapes.
 */
export const EDGE_ARROW = {
  /** Tip to base, scene units */
  length: 10.5,
  halfWidth: 4.8,
  strokeWidth: 1,
} as const;

/** The edge label tag. The shares are how much of the line color goes into each mix ([[color]]). */
export const EDGE_LABEL_TAG = {
  fill: "#ffffff",
  /** Mixed into `fill` */
  borderShare: 0.3,
  /** Mixed into `ink` */
  textShare: 0.72,
  ink: "#0f172a",
  fontWeight: 500,
} as const;

/**
 * Default outlines. Boxes are the figures of a diagram and groups are its ground, so a leaf gets a
 * dark, thin outline and a container a pale one.
 *
 * A width belongs to its color: an outline color that the document sets is drawn `CUSTOM_OUTLINE_WIDTH`
 * wide, because these widths are tuned to these two colors.
 */
export const LEAF_OUTLINE = { stroke: "#7a8699", strokeWidth: 1.25 } as const;
export const CONTAINER_OUTLINE = { stroke: "#cfd7e3", strokeWidth: 1 } as const;
export const CUSTOM_OUTLINE_WIDTH = 1.5;

/**
 * The 6 built-in variants (can be overridden). A function of the theme because an external system takes
 * the color of the canvas, which the document can set.
 *
 * `shadow: false` on everything that is ground or recedes: it matters when a leaf uses the variant, such
 * as a container that has no children yet.
 */
export function builtinVariants(theme: Pick<ResolvedTheme, "background">): Record<string, VariantDef> {
  return {
    default: {},
    container: { fill: "rgba(255,255,255,0.66)", stroke: CONTAINER_OUTLINE.stroke, shadow: false },
    // Only a tint. It is the fill that is translucent, not the node: `opacity` would fade the title too.
    band: { fill: "rgba(226,232,244,0.42)", stroke: "transparent", textColor: "#55617a", shadow: false },
    external: { fill: theme.background, strokeDash: "dashed", shadow: false },
    storage: { shape: "cylinder" },
    // Larger than a plain box: half of the rect is outside the diamond.
    decision: { shape: "diamond", defaultSize: { w: 196, h: 112 } },
  };
}

/** The built-in variants under the default theme: the source of their names. */
export const BUILTIN_VARIANTS: Record<string, VariantDef> = builtinVariants(DEFAULT_THEME);

/**
 * Shadows of a leaf box: `resting` is the default, `raised` is `shadow: true` in the document.
 * `blur` is a standard deviation, the unit of SVG filters and of CSS `drop-shadow()`. The blur radius of
 * a CSS `box-shadow` is twice that.
 */
export const NODE_SHADOW = {
  resting: { dy: 1, blur: 1.5, rgb: "15,23,42", opacity: 0.1 },
  raised: { dy: 2, blur: 3, rgb: "15,23,42", opacity: 0.2 },
} as const;

const FLOW_GAP = 30;
const FLOW_SPEED = 32;

/**
 * The flow overlay of an edge: dots travelling from `from` to `to`. The exporter writes these into the
 * SVG and the studio stylesheet repeats them as literals, so they are defined once, here.
 */
export const EDGE_FLOW = {
  /** Distance between dot centres in scene units, which is also the length of one animation period */
  gap: FLOW_GAP,
  /** Dot diameter = drawn line width + grow */
  grow: 3,
  /** Scene units per second, so the on-screen speed scales with zoom */
  speed: FLOW_SPEED,
  /** One period as a CSS time */
  duration: `${(FLOW_GAP / FLOW_SPEED).toFixed(3)}s`,
  /** Class of the overlay path, and the name of its @keyframes */
  name: "af-flow",
} as const;

/** [R15] Default size of an auto-sized leaf / a collapsed card */
export const DEFAULT_NODE_SIZE = { w: 160, h: 84 } as const;
