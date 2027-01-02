/**
 * compile(ResolvedModel + LayoutResult + ViewState) → Scene  [R27 IR stage 3].
 * Settled geometry consumed by both the editor (RF) and export. Pure TS, no DOM dependency.
 */
import type {
  ResolvedModel,
  LayoutResult,
  ViewState,
  ViewDef,
  Scene,
  ResolvedTheme,
  SceneEdge,
  SceneNode,
  RouteFn,
  NodeId,
  Vec2,
  Rect,
} from "@archflow/core";
// Outside header band height: coordinates, render and bounds use the same function (#40).
import { darkLine, drawnStyle, drawnTheme, edgeLabelRect, headerHeight } from "@archflow/core";
import { straightRouter } from "./router.js";
import { computeCollapsed, computeCollapseHidden, computeManualHidden } from "./collapse.js";
import { computeProjection } from "./projection.js";
import { compileNodes, labelObstacles } from "./nodes.js";
import { compileEdges } from "./edges.js";
import { buildLegend } from "./legend.js";
import { unionRect } from "./geometry.js";

export interface CompileOptions {
  /** Edge routing function (@archflow/routing injected). Without one, the internal straight fallback. */
  router: RouteFn;
  /** Incremental recompute hint (changed subtrees). v1 ignores it (full = incremental, DoD). */
  dirty?: Set<NodeId>;
}

export function compile(
  model: ResolvedModel,
  layout: LayoutResult,
  view: ViewState,
  opts: CompileOptions,
): Scene {
  const router: RouteFn = opts.router ?? straightRouter;

  const viewDef = resolveActiveView(model, view.activeViewId);
  const collapsed = computeCollapsed(model, viewDef, view);
  const collapseHidden = computeCollapseHidden(model, collapsed);
  // Manual hiding (§5.6): the named nodes **and all their descendants**. Roots are treated the
  // opposite way from collapse (collapse.ts).
  const manualHidden = computeManualHidden(model, view.hidden);
  const projection = computeProjection(model, viewDef);
  // What the document's structure hides, kept apart from what the view filter hides: edge geometry
  // depends on this set only, so switching `others` between dim and hide cannot move a line.
  const structureHidden = new Set<NodeId>([...collapseHidden, ...manualHidden]);

  // dim/hide priority (R22): session othersOverride > view others > default "dim".
  const othersEff = view.othersOverride ?? viewDef?.others ?? "dim";
  const othersHide = othersEff === "hide";
  // `focus` is canonical, `highlight` a deprecated alias (#83 · W305). If either highlights, it
  // highlights: keeping the behavior of reading old documents is the deprecation contract (§8.4).
  const highlightOn = viewDef?.focus === "highlight" || viewDef?.highlight === true;

  // ── Computing node flags ──
  const hidden = new Set<NodeId>();
  const dimmed = new Set<NodeId>();
  const highlighted = new Set<NodeId>();
  for (const node of model.nodes.values()) {
    const id = node.id;
    // Manual hiding (§5.6) is **independent** of views and collapse: a node the view keeps is still
    // hidden if the user names it. So it is OR'ed in before the projection decision (placed after, the
    // `keptNodes` branch would overwrite it). Edges need nothing extra: `compileEdges` lifts them to the
    // **nearest visible ancestor** via `isHidden` (excluded when lifting fails), and that function looks
    // at `structureHidden`, which contains this set.
    let nodeHidden = structureHidden.has(id);
    if (projection && !projection.keptNodes.has(id)) {
      if (othersHide) nodeHidden = true;
      else dimmed.add(id);
    }
    if (nodeHidden) {
      hidden.add(id);
      dimmed.delete(id); // hidden makes dim meaningless
    }
    if (highlightOn && projection?.coreNodes.has(id) && !nodeHidden) highlighted.add(id);
  }

  const { nodes, rectOf } = compileNodes(model, layout, { collapsed, hidden, dimmed, highlighted });

  // Avoidance obstacle candidates, filter-hidden nodes included (they keep their place, as under dim).
  // compileEdges excludes per edge (EdgeContext).
  const obstacleRects: { id: NodeId; rect: Rect }[] = [];
  for (const n of nodes) if (!structureHidden.has(n.id)) obstacleRects.push({ id: n.id, rect: n.rect });

  const labelScene = labelObstacles(nodes.filter((n) => !structureHidden.has(n.id)), model.fontSize);

  const edges = compileEdges(model, {
    isHidden: (id) => structureHidden.has(id),
    rectOf,
    obstacleRects,
    labelScene,
    focusEdges: projection ? projection.focusEdges : null,
    othersHide,
    highlightOn,
    viewFlow: viewDef?.flow === true,
    router,
  });

  // ── bounds: visible node rects + visible edge points and labels + outside header bands ──
  //
  // 02-boxmodel §8 (S8-C) states: *"`outside` has content offset 0, but **the export bounds must be
  // computed as border-box ∪ the outside label rect**"*. Taking only the union of border-boxes leaves
  // the label drawn **above** the box outside the bounds, so it gets cut off. Measured: the default
  // margin (24) hides it, but exporting with `padding: 0` cuts it (ink top ≈ −16 vs viewBox y = 0).
  // It was a coincidence that depended on the margin.
  //
  // The label rect's **vertical share is known exactly without measuring**: an outside header goes up
  // one band above the box (the value canvas rendering draws as `top: -headerHeight`), and core owns
  // that function (#40). **Horizontal overflow is left out because it needs measuring** (backlog #48):
  // a label wider than its box sticks out left and right, and this repo has no way to measure text
  // width. Vertical overflow always happens; horizontal only with long labels.
  const visRects: Rect[] = [];
  for (const n of nodes) {
    if (n.hidden) continue;
    visRects.push(n.rect);
    // Match the condition with the export render **to the letter**: if they diverge, bounds and picture
    // split.
    if (n.isContainer && n.header !== undefined && n.header.show && n.header.place === "outside") {
      const band = headerHeight(n);
      if (band > 0) visRects.push({ x: n.rect.x, y: n.rect.y - band, w: n.rect.w, h: band });
    }
  }
  const edgePoints: Vec2[] = [];
  for (const e of edges) {
    for (const p of e.points) edgePoints.push(p);
    // A label beside the outermost line, or wider than what is around it, sticks out. Its width is an
    // estimate with decimals, so the picture is enlarged to whole px.
    const label = edgeLabelRect(e, model.fontSize);
    if (label) {
      const x = Math.floor(label.x);
      const y = Math.floor(label.y);
      visRects.push({ x, y, w: Math.ceil(label.x + label.w) - x, h: Math.ceil(label.y + label.h) - y });
    }
  }
  const picture = unionRect(visRects, edgePoints);
  // Last, under everything else: nothing moves for it, and the bounds grow to hold it.
  const legend = buildLegend(model, edges, picture);

  return {
    ...inMode(model, nodes, edges),
    ...(legend ? { legend } : {}),
    bounds: legend ? unionRect([picture, legend.rect], []) : picture,
    revision: 0,
    theme: drawnTheme(themeIn(model, viewDef)),
  };
}

/** The theme of the document, with what the selected view sets on top (01-schema §5.1). */
function themeIn({ theme }: ResolvedModel, view: ViewDef | null): ResolvedTheme {
  return view?.dimOpacity === undefined ? theme : { ...theme, dimOpacity: view.dimOpacity };
}

/**
 * The colors of the document's color mode. This is the last step because nothing before it may depend on
 * it: bundling compares edge styles, and two colors can have the same dark counterpart. It belongs here
 * because only compile knows which containers are drawn as groups and which as cards.
 */
function inMode(model: ResolvedModel, nodes: SceneNode[], edges: SceneEdge[]): Pick<Scene, "nodes" | "edges"> {
  const { theme } = model;
  if (theme.mode !== "dark") return { nodes, edges };
  return {
    nodes: nodes.map((n) => ({ ...n, style: drawnStyle(n.style, n.isContainer && !n.collapsed, theme) })),
    edges: edges.map((e) => ({ ...e, style: { ...e.style, color: darkLine(e.style.color) } })),
  };
}

function resolveActiveView(model: ResolvedModel, activeViewId: string | null): ViewDef | null {
  if (!activeViewId || activeViewId === "all") return null; // R21: all = the implicit full view
  return model.views.find((v) => v.id === activeViewId) ?? null;
}
