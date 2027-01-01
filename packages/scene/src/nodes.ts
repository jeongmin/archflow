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
import type { LabelScene } from "./labels.js";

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
 * What an edge label must not cover. Title rects follow the header drawing of export `svg.ts`, whose
 * numbers the canvas matches: the text itself, not the band, since a label on the empty part of a header
 * hides nothing.
 */
export function labelObstacles(nodes: readonly SceneNode[], fontSize: number): Omit<LabelScene, "extent"> {
  const boxes: Rect[] = [];
  const titles: Rect[] = [];
  const frames: Rect[] = [];
  for (const n of nodes) {
    if (!n.isContainer || n.collapsed) {
      boxes.push(n.rect);
      continue;
    }
    frames.push(n.rect);
    if (!n.header?.show) continue;
    const { x, y, w } = n.rect;
    const outside = n.header.place === "outside";
    const start = outside ? x : x + (n.icon ? 6 + ICON_SIZE + 6 : NODE_PAD);
    const line = (text: string, size: number, middle: number): void => {
      const tw = Math.min(estimateTextWidth(text, size), w);
      const left =
        n.header!.align === "center" ? x + (w - tw) / 2 : n.header!.align === "end" ? x + w - NODE_PAD - tw : start;
      titles.push({ x: left, y: middle - size / 2, w: tw, h: size });
    };
    line(n.label, fontSize, outside ? y - 6 - fontSize / 2 : y + HEADER_LINE_H / 2);
    if (n.sublabel && !outside) line(n.sublabel, fontSize - 2, y + HEADER_LINE_H + SUBLABEL_EXTRA_H / 2);
  }
  return { boxes, titles, frames };
}
