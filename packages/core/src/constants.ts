import type { Defaults, KindDef, VariantDef, ThemeDef } from "./types.js";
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
export const DEFAULT_THEME: Required<ThemeDef> = {
  background: LIGHT.surface.canvas,
  font: LIGHT.font.ui,
  fontSize: 13,
  edgeColor: "#6b7280",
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
    color: "#6b7280",
    dash: "solid",
    width: 1.5,
    arrowStart: "none",
    arrowEnd: "arrow",
    routing: "orthogonal",
    animated: false,
  },
};

/** The 4 built-in variants (can be overridden) */
export const BUILTIN_VARIANTS: Record<string, VariantDef> = {
  default: {},
  container: { fill: "rgba(255,255,255,0.55)", stroke: "#b9c6da", headerFill: "#eef2ff" },
  band: { fill: "#eef2ff", opacity: 0.5 },
  external: { strokeDash: "dashed" },
};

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
