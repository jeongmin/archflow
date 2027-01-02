/**
 * Finalizing SceneNode: rects(layout) + effectiveStyle(model) + label/sublabel/endpoint/icon/header,
 * collapsed reduction (R15), view flags (dimmed/hidden/highlighted). Parent-first topological order.
 */
import type {
  ResolvedModel,
  LayoutResult,
  SceneNode,
  NodeId,
  Rect,
  HeaderDef,
} from "@archflow/core";
import { HEADER_LINE_H, ICON_SIZE, NODE_PAD, SUBLABEL_EXTRA_H, estimateTextWidth } from "@archflow/core";
import type { LabelScene, Title } from "./labels.js";

export interface NodeFlags {
  collapsed: ReadonlySet<NodeId>;
  hidden: ReadonlySet<NodeId>;
  dimmed: ReadonlySet<NodeId>;
  highlighted: ReadonlySet<NodeId>;
}

const HEADER_DEFAULT: Required<HeaderDef> = { show: true, place: "inside", align: "start" };

export interface CompiledNodes {
  nodes: SceneNode[];
  /** Final scene rects (collapsed reduction applied), reused by edge routing. */
  rectOf: Map<NodeId, Rect>;
}

export function compileNodes(
  model: ResolvedModel,
  layout: LayoutResult,
  flags: NodeFlags,
): CompiledNodes {
  const nodes: SceneNode[] = [];
  const rectOf = new Map<NodeId, Rect>();

  // model.nodes is in DFS (parent-first) order = topological [I10]
  for (const rn of model.nodes.values()) {
    const layoutRect = layout.rects.get(rn.id);
    if (!layoutRect) continue; // Nodes without a position (descendants collapsed in the document etc.) cannot be rendered → omitted

    const collapsed = flags.collapsed.has(rn.id);
    const rect: Rect = collapsed
      ? {
          x: layoutRect.x,
          y: layoutRect.y,
          w: rn.effectiveStyle.defaultSize.w,
          h: rn.effectiveStyle.defaultSize.h,
        }
      : { x: layoutRect.x, y: layoutRect.y, w: layoutRect.w, h: layoutRect.h };
    rectOf.set(rn.id, rect);

    const node: SceneNode = {
      id: rn.id,
      parentId: rn.parentId,
      rect,
      isContainer: rn.isContainer,
      collapsed,
      style: rn.effectiveStyle,
      label: rn.def.label ?? rn.id,
      dimmed: flags.dimmed.has(rn.id),
      hidden: flags.hidden.has(rn.id),
      highlighted: flags.highlighted.has(rn.id),
    };

    if (rn.childIds.length > 0) node.childCount = rn.childIds.length;
    if (rn.def.sublabel != null) node.sublabel = rn.def.sublabel;
    if (rn.def.endpoint != null) node.endpoint = rn.def.endpoint;
    // effectiveStyle.icon is the pack key core.resolve settled by applying alias/autoById.
    const icon = rn.effectiveStyle.icon || undefined;
    if (icon) node.icon = icon;

    // Headers only on expanded containers (collapsed ones shrink to a leaf card without a header).
    if (rn.isContainer && !collapsed) {
      const h = rn.def.header;
      node.header = {
        show: h?.show ?? HEADER_DEFAULT.show,
        place: h?.place ?? HEADER_DEFAULT.place,
        align: h?.align ?? HEADER_DEFAULT.align,
      };
    }

    nodes.push(node);
  }

  return { nodes, rectOf };
}

/**
 * Width (px) that a text has at least, in the usual fonts. `estimateTextWidth` is there to reserve room and
 * counts every Latin letter as 0.55em, so a line well clear of a title like "Billing" would seem to run
 * through it.
 */
function leastTextWidth(s: string, fontSize: number): number {
  let em = 0;
  for (const ch of s) {
    if (estimateTextWidth(ch, 1) === 1) em += 0.85; // Full-width: Hangul, CJK
    else if (/[ijlI.,:;'|!]/.test(ch)) em += 0.22;
    else if (/[frt\s()[\]/\-·]/.test(ch)) em += 0.3;
    else if (/[mwMW]/.test(ch)) em += 0.8;
    else em += /[A-Z]/.test(ch) ? 0.62 : 0.53;
  }
  return em * fontSize;
}
/** Height of a title in font sizes: from the top of the capitals to the bottom of a `g`. */
const TITLE_HEIGHT = 1.1;

/**
 * The title texts of an expanded container: its label, and its sublabel if it is drawn. They follow the
 * header drawing of export `svg.ts`, whose numbers the canvas matches. It is the text itself, not the band,
 * since a label or a line on the empty part of a header hides nothing.
 */
export function titlesOf(n: SceneNode, fontSize: number): Title[] {
  const out: Title[] = [];
  if (!n.isContainer || n.collapsed || !n.header?.show) return out;
  const { x, y, w } = n.rect;
  const { align } = n.header;
  const outside = n.header.place === "outside";
  const start = outside ? x : x + (n.icon ? 6 + ICON_SIZE + 6 : NODE_PAD);
  const line = (text: string, size: number, middle: number): void => {
    const tw = Math.min(estimateTextWidth(text, size), w);
    const left = align === "center" ? x + (w - tw) / 2 : align === "end" ? x + w - NODE_PAD - tw : start;
    const rect = { x: left, y: middle - size / 2, w: tw, h: size * TITLE_HEIGHT };
    const spare = Math.max(0, tw - leastTextWidth(text, size));
    const shift = align === "center" ? spare / 2 : align === "end" ? spare : 0;
    out.push({ rect, core: { ...rect, x: left + shift, w: tw - spare } });
  };
  line(n.label, fontSize, outside ? y - 6 - fontSize / 2 : y + HEADER_LINE_H / 2);
  if (n.sublabel && !outside) line(n.sublabel, fontSize - 2, y + HEADER_LINE_H + SUBLABEL_EXTRA_H / 2);
  return out;
}

/** What an edge label must not cover. */
export function labelObstacles(nodes: readonly SceneNode[], fontSize: number): Omit<LabelScene, "extent"> {
  const boxes: Rect[] = [];
  const titles: Title[] = [];
  const frames: Rect[] = [];
  for (const n of nodes) {
    if (!n.isContainer || n.collapsed) {
      boxes.push(n.rect);
      continue;
    }
    frames.push(n.rect);
    titles.push(...titlesOf(n, fontSize));
  }
  return { boxes, titles, frames };
}
