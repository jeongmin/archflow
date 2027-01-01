/**
 * LayoutOptions: ELK and manual placement options. Defaults are core DEFAULTS.layout (R6/R36).
 * ELK option constants are defined in this one package only (R36) → hashed via layoutFingerprint.
 */
import { DEFAULTS, hashValue, type Padding } from "@archflow/core";

export type Direction = "RIGHT" | "DOWN" | "LEFT" | "UP";

export interface LayoutOptions {
  /** ELK layered direction (defaults.layout.direction, R6). */
  direction: Direction;
  /** Spacing between nodes in the same layer (elk.spacing.nodeNode). */
  nodeSpacing: number;
  /** Spacing between layers (elk.layered.spacing.nodeNodeBetweenLayers). */
  layerSpacing: number;
  /**
   * Spacing between siblings that nothing in their container connects. No line has to fit between
   * them, so by default they are as close as the children of a row/column (`DEFAULTS.layout.gap`)
   * rather than `nodeSpacing` apart. Not a document setting: an explicit `nodeSpacing` applies here too.
   */
  siblingSpacing: number;
  /** Spacing between children in row/column/grid manual placement. */
  gap: number;
  /**
   * Default padding of a container's content-box (per-container `layout.padding` overrides it).
   * The document's `defaults.layout.padding` may be a per-side object, so `Padding` is accepted as
   * is: narrowing it to number would silently drop an object default.
   */
  padding: Padding;
}

/**
 * Document defaults.layout (core Defaults["layout"]) → Partial<LayoutOptions>.
 * The bridge that lets callers (store/CLI) actually pass the document's direction and spacing
 * settings to layout() (R6/R36).
 */
export function toLayoutOptions(d?: {
  direction?: Direction;
  nodeSpacing?: number;
  layerSpacing?: number;
  gap?: number;
  padding?: Padding;
}): Partial<LayoutOptions> {
  if (!d) return {};
  const out: Partial<LayoutOptions> = {};
  if (d.direction !== undefined) out.direction = d.direction;
  if (d.nodeSpacing !== undefined) out.nodeSpacing = d.nodeSpacing;
  if (d.layerSpacing !== undefined) out.layerSpacing = d.layerSpacing;
  if (d.gap !== undefined) out.gap = d.gap;
  if (d.padding !== undefined) out.padding = d.padding;
  return out;
}

/** Completes partial options with core DEFAULTS.layout. */
export function resolveOptions(p?: Partial<LayoutOptions>): LayoutOptions {
  const d = DEFAULTS.layout;
  const dPadding: Padding = d.padding ?? 16;
  return {
    direction: p?.direction ?? d.direction ?? "RIGHT",
    nodeSpacing: p?.nodeSpacing ?? d.nodeSpacing ?? 48,
    layerSpacing: p?.layerSpacing ?? d.layerSpacing ?? 80,
    siblingSpacing: p?.siblingSpacing ?? p?.nodeSpacing ?? d.gap ?? 24,
    gap: p?.gap ?? d.gap ?? 24,
    padding: p?.padding ?? dPadding,
  };
}

/** [R36] Adopted ELK layered options, applied to unpositioned subgraphs. Strings only (elkjs). */
export function elkGraphOptions(opts: LayoutOptions): Record<string, string> {
  return {
    "elk.algorithm": "layered",
    "elk.direction": opts.direction,
    "elk.layered.spacing.nodeNodeBetweenLayers": String(opts.layerSpacing),
    "elk.spacing.nodeNode": String(opts.nodeSpacing),
    // Spacing between unconnected parts, which ELK lays out separately. Left out, it is 20 whatever
    // the other spacings are: less than the padding between a box and its container.
    "elk.spacing.componentComponent": String(opts.siblingSpacing),
    // Edge-node spacing: keeps edges from running right against nodes (readability)
    "elk.spacing.edgeNode": "24",
    "elk.layered.spacing.edgeNodeBetweenLayers": "24",
    // Respect the array (document) order hint (adopted from spike-elk)
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    // When breaking a cycle (request ↔ response or push), treat the node written first in the document
    // as earlier in the flow. The default strategy picks arbitrarily on ties, which often flipped left
    // and right for groups connected in both directions, such as client ↔ server.
    "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
  };
}

/**
 * [R36] Options of a ghost node (`ElkChild.ghost`). Ghosts are not drawn, so they need no room of their
 * own: at the normal node spacing, a box with eight outside partners kept its neighbor as far away as
 * eight stacked ghosts.
 */
export const GHOST_ELK_OPTIONS: Readonly<Record<string, string>> = {
  "elk.spacing.individual": "elk.spacing.nodeNode:4",
};

/** [R36] Options fingerprint: signals golden and cache invalidation when options change. */
export function layoutFingerprint(opts: LayoutOptions): string {
  return hashValue({
    v: 2,
    direction: opts.direction,
    nodeSpacing: opts.nodeSpacing,
    layerSpacing: opts.layerSpacing,
    siblingSpacing: opts.siblingSpacing,
    gap: opts.gap,
    padding: opts.padding,
    elk: elkGraphOptions(opts),
    ghost: GHOST_ELK_OPTIONS,
  });
}
