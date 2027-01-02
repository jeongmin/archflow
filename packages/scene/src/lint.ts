/**
 * Layout quality diagnostics `lintScene` (W401~W412): spec `docs/specs/ai-feedback-loop.md` §3.
 *
 * Looks only at the settled Scene and warns about "ugly pictures". A pure function: the same input
 * gives the same array in the same order (sorted by code → path → message). The judgment must use
 * the **same formulas** as the renderer for warnings to match the actual picture, so label widths use
 * core `estimateTextWidth`/`NODE_PAD`, and the edge label box uses the background rect formula of
 * export `svg.ts` `renderEdge` as is.
 */
import type { Diagnostic, EdgeId, NodeId, Rect, ResolvedModel, Scene, SceneEdge, SceneNode, Vec2 } from "@archflow/core";
import { NODE_PAD, edgeLabelRect, estimateTextWidth, isDiamond, isReadableColor, leafContent, unreadableColors } from "@archflow/core";
import { countCrossings, inset, overlapArea, pathsOverlap, segmentEntersRect, segments } from "./geometry.js";
import { STRIKE_INSET } from "./labels.js";
import { titlesOf } from "./nodes.js";
import { LABEL_APART, distanceTo, enters, readsAsForeign, sayTheSame, touches } from "./ownership.js";
import { sharedTrunk, straighten, withoutTail } from "./trunk.js";

/**
 * Shrinks boxes by this much so lines grazing a border do not count as running through (W402, W409).
 * Label placement uses the same value, or it would be content with places W409 complains about.
 */
export const LINT_RECT_INSET = STRIKE_INSET;
/** Cap on leaf boxes in one picture (W406): visuals.md's "around seven boxes" with some slack. */
export const LINT_MAX_LEAVES = 12;
/**
 * W410 reports only a shared straight stretch longer than this (px). The router rounds bends with a
 * 14px radius (routing `BORDER_RADIUS`), so anything that short is a touch at a corner or a stub at a
 * shared port that is over before the eye has to follow it.
 */
export const LINT_MIN_OVERLAP = 16;
/** Maximum number of items listed in one diagnostic message. */
export const LINT_MAX_LIST = 10;

export interface LintContext {
  /** node id → document JSON pointer path. [] if none */
  nodePath(id: NodeId): (string | number)[];
  /** source edge id → document JSON pointer path. [] if none */
  edgePath(id: EdgeId): (string | number)[];
  fontSize: number;
  /**
   * The resolved model. With it, W408, which looks at the row/column order written in the document, is
   * emitted: the Scene keeps no layout mode. W411 also needs it for the colors of the theme itself, and
   * in dark mode the line diagnostics compare the styles as written, like bundling does.
   */
  model?: ResolvedModel;
}

/** Minimum crossings for W408: fewer crossings on skipping edges means the order is intentional. */
export const LINT_FIXED_ORDER_MIN_CROSSINGS = 2;
/** Upper bound on siblings for which W408 tries every other order (8! = 40320). */
export const LINT_MAX_PERMUTE = 8;

/** Floating point tolerance: coordinates are mostly integers or half-integers, so this is enough. */
const EPS = 1e-9;

export function lintScene(scene: Scene, ctx: LintContext): Diagnostic[] {
  const out: Diagnostic[] = [];
  const fs = ctx.fontSize;

  const parentOf = new Map<NodeId, NodeId | null>();
  for (const n of scene.nodes) parentOf.set(n.id, n.parentId);

  const nodes = scene.nodes.filter((n) => !n.hidden);
  const leaves = nodes.filter(isLeafBox);
  const edges = asWritten(scene.edges.filter((e) => !e.hidden), ctx.model);
  // A merged edge is already one in the Scene: only the path is taken from the first source edge.
  const pathOfEdge = (e: SceneEdge) => ctx.edgePath(e.sources[0] ?? e.id);

  lintLabelFit(leaves, fs, ctx, out);
  lintPierce(edges, leaves, parentOf, pathOfEdge, out);
  const crossed = lintCrossings(edges, out);
  lintEdgeLabels(edges, leaves, fs, pathOfEdge, out);
  lintTitles(edges, nodes, fs, pathOfEdge, out);
  lintLabelOwners(edges, fs, pathOfEdge, out);
  lintLineOverlap(edges, pathOfEdge, out);
  if (scene.theme.mode === "dark") lintDarkColors(nodes, edges, pathOfEdge, ctx, out);
  for (const e of edges) {
    if (!e.label?.trim()) {
      out.push(
        warn(
          "W405",
          `Edge ${edgeName(e)} has no label`,
          pathOfEdge(e),
          "Say what flows along it with a | label",
        ),
      );
    }
  }
  if (leaves.length > LINT_MAX_LEAVES) {
    out.push(
      warn(
        "W406",
        `${leaves.length} leaf boxes are too many for one diagram`,
        ["nodes"],
        "Group them into containers or split the diagram with views",
      ),
    );
  }
  lintNodeOverlap(nodes, parentOf, ctx, out);
  if (ctx.model) lintFixedOrder(ctx.model, edges, crossed, ctx, out);

  return out.sort(compareDiagnostics);
}

// ── W401 label compression ───────────────────────────────────────────────

/**
 * The same judgment as the "leaf (or headerless container)" branch of `renderNode` in svg.ts: labels
 * drawn in header bands have a different available-width formula and are not looked at here. The
 * judgment equals the condition under which `text()` adds `textLength`
 * (`maxWidth > 0 && estimateTextWidth(s, fs) > maxWidth`).
 */
function lintLabelFit(leaves: readonly SceneNode[], fs: number, ctx: LintContext, out: Diagnostic[]): void {
  for (const n of leaves) {
    if (n.isContainer && n.header?.show) continue; // Neither inside nor outside headers take the leaf branch
    const availW = n.rect.w - NODE_PAD * 2;
    if (availW <= 0) continue;
    const fields: [string, string, number][] = [["Label", n.label, fs]];
    if (n.sublabel) fields.push(["Sublabel", n.sublabel, fs - 2]);
    const over = isDiamond(n) ? diamondFit(n, fs) : fields.map(([what, s, size]) => ({ what, s, ratio: estimateTextWidth(s, size) / availW }));
    for (const { what, s, ratio } of over) {
      if (ratio <= 1) continue;
      const pct = Math.ceil((ratio - 1) * 100);
      out.push(
        warn(
          "W401",
          `${what} "${s}" is ${pct}% wider than its box, so the text is squeezed`,
          ctx.nodePath(n.id),
          "Shorten the label or use a variant with a larger defaultSize",
        ),
      );
    }
  }
}

/** The same for the texts of a diamond, each against the room at its own height: the fullest line counts. */
function diamondFit(n: SceneNode, fs: number): { what: string; s: string; ratio: number }[] {
  const { lines } = leafContent(n, fs);
  return (["label", "sublabel", "endpoint"] as const).map((part) => ({
    what: part[0]!.toUpperCase() + part.slice(1),
    s: n[part] ?? "",
    ratio: Math.max(0, ...lines.filter((l) => l.part === part).map((l) => estimateTextWidth(l.text, l.size) / l.maxWidth)),
  }));
}

// ── W402 running through nodes ───────────────────────────────────────────────

function lintPierce(
  edges: readonly SceneEdge[],
  leaves: readonly SceneNode[],
  parentOf: ReadonlyMap<NodeId, NodeId | null>,
  pathOfEdge: (e: SceneEdge) => (string | number)[],
  out: Diagnostic[],
): void {
  const inner = leaves.map((n) => ({ id: n.id, r: inset(n.rect, LINT_RECT_INSET) }));
  for (const e of edges) {
    // The nodes the ends attach to and their ancestors are naturally passed through by the line.
    const skip = new Set<NodeId>([...selfAndAncestors(e.from, parentOf), ...selfAndAncestors(e.to, parentOf)]);
    const segs = segments(e.points);
    const hit: NodeId[] = [];
    for (const { id, r } of inner) {
      if (skip.has(id) || !r) continue;
      if (segs.some(([a, b]) => segmentEntersRect(a, b, r))) hit.push(id);
    }
    if (hit.length === 0) continue;
    out.push(
      warn(
        "W402",
        `Edge ${edgeName(e)} runs through node ${list(hit)}`,
        pathOfEdge(e),
        "Set fromSide/toSide, or change the node order or grouping",
      ),
    );
  }
}

function selfAndAncestors(id: NodeId, parentOf: ReadonlyMap<NodeId, NodeId | null>): NodeId[] {
  const chain: NodeId[] = [];
  const seen = new Set<NodeId>();
  let cur: NodeId | null | undefined = id;
  while (cur != null && !seen.has(cur)) {
    seen.add(cur);
    chain.push(cur);
    cur = parentOf.get(cur);
  }
  return chain;
}

// ── W403 edge crossings ───────────────────────────────────────────────

/**
 * Counts only places where two polylines **cross over**.
 *
 * - One if two segments strictly cross each other's interiors (the direction signs are opposite on
 *   both sides).
 * - One if a bend point of one (excluding the first and last points) lies inside a segment of the
 *   other and the points before and after it are on opposite sides of that segment: this avoids
 *   missing orthogonal paths whose bend point happens to fall on the other line.
 * - Collinear overlap (direction sign 0) and endpoint-to-endpoint contact are not counted. Edges from
 *   the same node sharing a line near it or starting from the same point do not cross.
 */
/** Emits W403 and returns the crossing count per edge (W408 uses it as evidence). */
function lintCrossings(edges: readonly SceneEdge[], out: Diagnostic[]): Map<EdgeId, number> {
  const crossed = new Map<EdgeId, number>();
  const boxes = edges.map((e) => bbox(e.points));
  let total = 0;
  const pairs: string[] = [];
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const bi = boxes[i];
      const bj = boxes[j];
      if (!bi || !bj || !boxesTouch(bi, bj)) continue;
      const a = edges[i]!;
      const b = edges[j]!;
      const n = countCrossings(a.points, b.points);
      if (n === 0) continue;
      crossed.set(a.id, (crossed.get(a.id) ?? 0) + n);
      crossed.set(b.id, (crossed.get(b.id) ?? 0) + n);
      total += n;
      pairs.push(`${edgeName(a)} × ${edgeName(b)}`);
    }
  }
  if (total === 0) return crossed;
  out.push(
    warn(
      "W403",
      `${total} edge crossing${total === 1 ? "" : "s"}: ${list(pairs)}`,
      ["edges"],
      "Put the endpoints of the crossing edges in the same container (reordering top-level nodes usually has no effect because the layers stay the same)",
    ),
  );  return crossed;
}

function bbox(pts: readonly Vec2[]): Rect | undefined {
  if (pts.length === 0) return undefined;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function boxesTouch(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

// ── W404 edge label overlap ──────────────────────────────────────────

function lintEdgeLabels(
  edges: readonly SceneEdge[],
  leaves: readonly SceneNode[],
  fs: number,
  pathOfEdge: (e: SceneEdge) => (string | number)[],
  out: Diagnostic[],
): void {
  const labelRects = edges.map((e) => edgeLabelRect(e, fs));
  const hint = "Shorten the label or increase layerSpacing";
  for (let i = 0; i < edges.length; i++) {
    const r = labelRects[i];
    if (!r) continue;
    const e = edges[i]!;
    // The from/to boxes of the edge itself count too: a label covering an endpoint box is a case that
    // really does look bad.
    const hitNodes = leaves.filter((n) => overlapArea(r, n.rect) > 0).map((n) => n.id);
    if (hitNodes.length > 0) {
      const message = `Edge label "${e.label}" overlaps node ${list(hitNodes)}`;
      out.push(warn("W404", message, pathOfEdge(e), hint));
    }
    // Label against label: each pair once, reported on the later edge.
    const hitLabels: string[] = [];
    for (let j = 0; j < i; j++) {
      const o = labelRects[j];
      if (o && overlapArea(r, o) > 0) hitLabels.push(`"${edges[j]!.label}"(${edgeName(edges[j]!)})`);
    }
    if (hitLabels.length > 0) {
      const message = `Edge label "${e.label}" overlaps edge label ${list(hitLabels)}`;
      out.push(warn("W404", message, pathOfEdge(e), hint));
    }
  }
}

/**
 * The one lever the YAML has on where a single line goes. Measured on the comparison scenarios: for all
 * but one of 27 W409/W410 reports some side of some named edge removed it, but not every side does, and
 * the string shorthand cannot carry a side. W412 is the same: some side solved all of 12, half the label 7.
 */
const TRY_SIDES =
  "Give one of these edges another fromSide or toSide (object form: {from, to, fromSide: top}) and check again, trying other sides until the line moves away";
const ROOM_FOR_LABEL = `${TRY_SIDES}; a shorter label also leaves more room`;

/**
 * A title can move to another corner without moving anything else: of 26 lines through a
 * title that had no other way, `align: end` solved 24 and some other side of the line 21. More spacing
 * solved 3.
 */
const OFF_TITLE =
  "Write header: {align: end} (or center) on that container, so that its title is elsewhere, or give the edge another fromSide or toSide (object form: {from, to, fromSide: top})";

// ── W404, W409 labels and lines on container titles ──────────────────────

/**
 * Only the part of a title that has text in any font counts, and a line may graze it like a label (W409).
 * Each code has one diagnostic per edge.
 */
function lintTitles(
  edges: readonly SceneEdge[],
  nodes: readonly SceneNode[],
  fs: number,
  pathOfEdge: (e: SceneEdge) => (string | number)[],
  out: Diagnostic[],
): void {
  const titled = nodes.map((n) => ({ id: n.id, texts: titlesOf(n, fs).map((t) => t.core) })).filter((n) => n.texts.length > 0);
  for (const e of edges) {
    const r = edgeLabelRect(e, fs);
    const under = titled.filter((n) => r && n.texts.some((t) => overlapArea(r, t) > 0)).map((n) => n.id);
    if (under.length > 0) {
      const message = `Edge label "${e.label}"(${edgeName(e)}) covers the title of container ${list(under)}`;
      out.push(warn("W404", message, pathOfEdge(e), OFF_TITLE));
    }
    const segs = segments(e.points);
    const struck = titled
      .filter((n) => n.texts.some((t) => enters(segs, inset(t, LINT_RECT_INSET) ?? t)))
      .map((n) => n.id);
    if (struck.length > 0) {
      const message = `Edge ${edgeName(e)} runs through the title of container ${list(struck)}`;
      out.push(warn("W409", message, pathOfEdge(e), OFF_TITLE));
    }
  }
}

// ── W409 a line through another line's label, W412 a label that could be another line's ──

/**
 * An edge's own label sits on its own line by design, so only other lines count. The box is inset like
 * in W402: a line running along the padding of the label background does not touch the text.
 *
 * W412 judges by `ownership.ts`, like label placement does. What W404 or W409 already say about the same two
 * edges is not repeated, and of two labels that touch, the later edge is reported.
 */
function lintLabelOwners(
  edges: readonly SceneEdge[],
  fs: number,
  pathOfEdge: (e: SceneEdge) => (string | number)[],
  out: Diagnostic[],
): void {
  const rects = edges.map((e) => edgeLabelRect(e, fs));
  for (const [i, e] of edges.entries()) {
    const rect = rects[i];
    const r = rect && inset(rect, LINT_RECT_INSET);
    if (!r) continue;
    const around = inset(rect, -LABEL_APART)!;
    const hit: string[] = [];
    const onTrunk: string[] = [];
    const nearer: string[] = [];
    const touching: string[] = [];
    const stacked: string[] = [];
    const rivals: { o: SceneEdge; segs: [Vec2, Vec2][] }[] = [];
    let ambiguous = 0;
    for (const [k, o] of edges.entries()) {
      if (o === e) continue;
      // A trunk shared with this edge is this edge's own line as far as the picture goes.
      const shared = sharedTrunk(e, o);
      const segs = segments(withoutTail(o.points, shared));
      if (enters(segs, r)) {
        hit.push(edgeName(o));
        continue;
      }
      if (sayTheSame(e.label, o.label)) continue;
      if (shared > 0) {
        const trunk = segments(withoutTail([...e.points].reverse(), pathLength(e.points) - shared));
        const away = distanceTo(segments(withoutTail(e.points, shared)), rect);
        ambiguous = Math.max(ambiguous, shared);
        if (enters(trunk, r) || readsAsForeign(away, distanceTo(trunk, rect))) {
          onTrunk.push(edgeName(o));
          continue;
        }
      }
      rivals.push({ o, segs });
      const other = rects[k];
      if (k < i && other && overlapArea(around, other) > 0 && overlapArea(rect, other) === 0) {
        stacked.push(`"${o.label}"(${edgeName(o)})`);
      }
    }
    const away = distanceTo(segments(withoutTail(e.points, ambiguous)), rect);
    for (const { o, segs } of rivals) {
      if (readsAsForeign(away, distanceTo(segs, rect, away + 1))) nearer.push(edgeName(o));
      else if (touches(segs, rect, o.style.width)) touching.push(edgeName(o));
    }
    const why = [
      onTrunk.length > 0 && `it lies on the trunk shared with edge ${list(onTrunk)}`,
      nearer.length > 0 && `it is as near to edge ${list(nearer)} as to its own line`,
      touching.length > 0 && `it touches edge ${list(touching)}`,
      stacked.length > 0 && `it touches edge label ${list(stacked)}`,
    ].filter((s) => s !== false);
    if (why.length > 0) {
      const message = `Edge label "${e.label}"(${edgeName(e)}) can be read as the label of another edge: ${why.join(", and ")}`;
      out.push(warn("W412", message, pathOfEdge(e), ROOM_FOR_LABEL));
    }
    if (hit.length === 0) continue;
    out.push(
      warn(
        "W409",
        `Edge label "${e.label}"(${edgeName(e)}) is struck through by edge ${list(hit)}`,
        pathOfEdge(e),
        ROOM_FOR_LABEL,
      ),
    );
  }
}

function pathLength(pts: readonly Vec2[]): number {
  return segments(pts).reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0);
}

// ── W410 lines on top of each other ──────────────────────────────────────

/** Each pair once, reported on the later edge. */
function lintLineOverlap(
  edges: readonly SceneEdge[],
  pathOfEdge: (e: SceneEdge) => (string | number)[],
  out: Diagnostic[],
): void {
  // Bend points on a straight run are dropped so the threshold applies to the whole stretch.
  const paths = edges.map((e) => straighten(e.points));
  for (let i = 1; i < edges.length; i++) {
    const e = edges[i]!;
    const hit: string[] = [];
    for (let j = 0; j < i; j++) {
      const o = edges[j]!;
      const trunk = sharedTrunk(e, o);
      const a = paths[i]!;
      const b = paths[j]!;
      // Everything but trunk against trunk: a branch running over a third part of the other line counts.
      // Centers closer than half the two widths: the strokes touch and no background shows between them.
      const gap = (e.style.width + o.style.width) / 2;
      if (
        pathsOverlap(withoutTail(a, trunk), b, LINT_MIN_OVERLAP, gap) ||
        pathsOverlap(a, withoutTail(b, trunk), LINT_MIN_OVERLAP, gap)
      ) {
        hit.push(edgeName(o));
      }
    }
    if (hit.length === 0) continue;
    out.push(
      warn(
        "W410",
        `Edge ${edgeName(e)} runs on top of edge ${list(hit)}, so the lines cannot be told apart`,
        pathOfEdge(e),
        TRY_SIDES,
      ),
    );
  }
}

// ── W411 colors dark mode cannot convert ─────────────────────────────────

/** The edges in the styles of the document. Two line colors can have the same dark counterpart. */
function asWritten(edges: readonly SceneEdge[], model: ResolvedModel | undefined): readonly SceneEdge[] {
  if (model?.theme.mode !== "dark") return edges;
  const styles = new Map(model.edges.map((e) => [e.id, e.style]));
  return edges.map((e) => ({ ...e, style: styles.get(e.id) ?? e.style }));
}

/**
 * What `compile` left as written in dark mode, because the color is a name, `hsl()`, `var()` or the like.
 * A color that was converted can be read, so the Scene shows which ones were not.
 */
function lintDarkColors(
  nodes: readonly SceneNode[],
  edges: readonly SceneEdge[],
  pathOfEdge: (e: SceneEdge) => (string | number)[],
  ctx: LintContext,
  out: Diagnostic[],
): void {
  const hint = "Write the color as #rrggbb or rgb()";
  for (const n of nodes) {
    const bad = unreadableColors(n.style);
    if (bad.length === 0) continue;
    const colors = bad.map((k) => `${k} "${n.style[k]}"`).join(", ");
    const message = `Dark mode cannot convert ${colors} of node ${n.id}, so the whole node keeps its light colors`;
    out.push(warn("W411", message, ctx.nodePath(n.id), hint));
  }
  const theme = ctx.model?.theme;
  for (const e of edges) {
    const { color } = e.style;
    // Reported once, on the theme.
    if (isReadableColor(color) || color === theme?.edgeColor) continue;
    const message = `Dark mode cannot convert the color "${color}" of edge ${edgeName(e)}, so the line keeps it`;
    out.push(warn("W411", message, pathOfEdge(e), hint));
  }
  if (!theme) return;
  for (const k of ["background", "edgeColor", "selectionColor"] as const) {
    if (isReadableColor(theme[k])) continue;
    const effect = k === "background" ? "the default dark background is used" : "it stays as written";
    out.push(warn("W411", `Dark mode cannot convert theme.${k} "${theme[k]}", so ${effect}`, ["theme", k], hint));
  }
}

// ── W407 node overlap ───────────────────────────────────────────────

function lintNodeOverlap(
  nodes: readonly SceneNode[],
  parentOf: ReadonlyMap<NodeId, NodeId | null>,
  ctx: LintContext,
  out: Diagnostic[],
): void {
  const ancestors = new Map<NodeId, Set<NodeId>>();
  for (const n of nodes) ancestors.set(n.id, new Set(selfAndAncestors(n.id, parentOf).slice(1)));
  const related = (a: NodeId, b: NodeId) => ancestors.get(a)!.has(b) || ancestors.get(b)!.has(a);

  for (let j = 1; j < nodes.length; j++) {
    const b = nodes[j]!;
    const hit: NodeId[] = [];
    for (let i = 0; i < j; i++) {
      const a = nodes[i]!;
      if (related(a.id, b.id)) continue;
      if (overlapArea(a.rect, b.rect) > 0) hit.push(a.id);
    }
    if (hit.length === 0) continue;
    out.push(
      warn(
        "W407",
        `Node ${b.id} overlaps node ${list(hit)}`,
        ctx.nodePath(b.id),
        "Reposition it in the editor (coordinates belong to people, not agents)",
      ),
    );
  }
}

// ── Shared ─────────────────────────────────────────────────────────

// ── W408 a fixed order makes lines go around ─────────────────────────────

/**
 * In row/column the array order is the on-screen order. When a sibling sits between two siblings
 * that are not adjacent, their line has to go around it, causing crossings and long detours (W403
 * only counts them and cannot point at the cause).
 *
 * Emitted only when skipping edges are involved in 2 or more crossings (measured on the corpus:
 * emitted unconditionally, many of 20 cases were pictures where the order is the meaning, such as
 * layer diagrams). There are only two hints.
 *
 * - If some order leaves **0** skipping edges, that order (the one with the fewest edges against the
 *   flow). Orders that merely reduce the number of skips are not suggested: in a test scenario the
 *   order that cut 4→2 made edges go against the flow and crossings rose 9→11.
 * - If there is no such order, row is told to drop the fixed order (applied to 4 documents, all 4
 *   improved). column is not reported: see the comment in the body of lintFixedOrder below.
 */
function lintFixedOrder(
  model: ResolvedModel,
  edges: readonly SceneEdge[],
  crossed: ReadonlyMap<EdgeId, number>,
  ctx: LintContext,
  out: Diagnostic[],
): void {
  for (const n of model.nodes.values()) {
    const mode = n.def.layout?.mode;
    if ((mode !== "row" && mode !== "column") || n.def.collapsed === true) continue;
    const kids = n.childIds;
    if (kids.length < 3) continue;
    const kidSet = new Set(kids);
    const lift = (id: NodeId): NodeId | null => {
      let cur: NodeId | null = id;
      while (cur !== null) {
        if (kidSet.has(cur)) return cur;
        cur = model.nodes.get(cur)?.parentId ?? null;
      }
      return null;
    };
    // Edges lifted to siblings (direction kept). A merged edge counts as many as its sources: several
    // lines mean several detours.
    const links: { from: NodeId; to: NodeId; count: number; crossings: number }[] = [];
    for (const e of edges) {
      const from = lift(e.from);
      const to = lift(e.to);
      if (from === null || to === null || from === to) continue;
      links.push({ from, to, count: Math.max(1, e.mergedCount), crossings: crossed.get(e.id) ?? 0 });
    }
    const cost = (order: readonly NodeId[]): { skips: number; backward: number } => {
      const at = new Map(order.map((id, i) => [id, i]));
      let skips = 0;
      let backward = 0;
      for (const l of links) {
        const d = at.get(l.to)! - at.get(l.from)!;
        if (Math.abs(d) >= 2) skips += l.count;
        if (d < 0) backward += l.count;
      }
      return { skips, backward };
    };
    const now = cost(kids);
    if (now.skips === 0) continue;
    // Emitted only when skipping edges are involved in LINT_FIXED_ORDER_MIN_CROSSINGS or more crossings.
    // In pictures where the order itself is the meaning, such as layer or step diagrams, edges skipping
    // layers is normal, and with only one crossing, dropping the order made things worse (measured on the
    // corpus: 1→14, 1→5). All 6 cases with two or more went down.
    const atNow = new Map(kids.map((id, i) => [id, i]));
    const skipCrossings = links
      .filter((l) => Math.abs(atNow.get(l.to)! - atNow.get(l.from)!) >= 2)
      .reduce((sum, l) => sum + l.crossings, 0);
    if (skipCrossings < LINT_FIXED_ORDER_MIN_CROSSINGS) continue;

    let chain: { order: readonly NodeId[]; backward: number } | null = null;
    if (kids.length <= LINT_MAX_PERMUTE) {
      for (const order of permutations(kids)) {
        const c = cost(order);
        if (c.skips === 0 && (chain === null || c.backward < chain.backward)) chain = { order, backward: c.backward };
      }
    }

    // Shown grouped by pair: "server ↔ ext ×4 (skips data)".
    // column pictures are mostly read top to bottom as steps. With no chain order, dropping mode reduced
    // crossings but scattered the step order and read worse (all 3 measured cases: the LLM processing
    // flow went 14→10 but 1.5 times wider with steps mixed up, the report template 2→2, the fsd layer
    // diagram 1→14). Giving fromSide/toSide to the skipping edges had no effect either (14→14, 2→2).
    // There is no prescription to offer, so it is not reported: W403 gives the crossing count.
    if (chain === null && mode === "column") continue;

    const at = new Map(kids.map((id, i) => [id, i]));
    const pairs = new Map<string, { a: NodeId; b: NodeId; count: number }>();
    for (const l of links) {
      const [a, b] = at.get(l.from)! < at.get(l.to)! ? [l.from, l.to] : [l.to, l.from];
      if (at.get(b)! - at.get(a)! < 2) continue;
      const key = `${a}\u0000${b}`;
      const p = pairs.get(key) ?? { a, b, count: 0 };
      p.count += l.count;
      pairs.set(key, p);
    }
    const skipped = [...pairs.values()].map((p) => {
      const between = kids.slice(at.get(p.a)! + 1, at.get(p.b)!).join(", ");
      return `${p.a} ↔ ${p.b}${p.count > 1 ? ` ×${p.count}` : ""} (skips ${between})`;
    });
    const hint =
      chain !== null
        ? `Reorder children to [${chain.order.join(", ")}] and no edge skips a sibling`
        : `No order avoids the skipping edges. Remove mode: ${mode} from layout so auto layout places the siblings along their edges`;
    const caveat = " (leave it as is if the order stands for tiers or steps)";
    out.push(
      warn(
        "W408",
        `The ${mode} order of ${n.id} makes ${now.skips} edge${now.skips === 1 ? "" : "s"} skip over siblings: ${list(skipped)}`,
        [...ctx.nodePath(n.id), "layout"],
        hint + caveat,
      ),
    );
  }
}

/** Yields every order with the original first (at equal cost the original order stays). */
function* permutations<T>(items: readonly T[]): Generator<T[]> {
  if (items.length <= 1) {
    yield [...items];
    return;
  }
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const p of permutations(rest)) yield [items[i]!, ...p];
  }
}

function isLeafBox(n: SceneNode): boolean {
  return !n.isContainer || n.collapsed;
}

function edgeName(e: SceneEdge): string {
  return `${e.from} -> ${e.to}`;
}

/** Lists up to `LINT_MAX_LIST` items and appends just a count for the rest. */
function list(items: readonly string[]): string {
  const shown = items.slice(0, LINT_MAX_LIST).join(", ");
  const rest = items.length - LINT_MAX_LIST;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

function warn(code: string, message: string, path: (string | number)[], hint: string): Diagnostic {
  return { code, severity: "warning", message, path, hint };
}

/** Compares paths segment by segment, array indices as numbers, so `edges.2` precedes `edges.10`. */
export function comparePaths(a: readonly (string | number)[], b: readonly (string | number)[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x === y) continue;
    if (typeof x === "number" && typeof y === "number") return x - y;
    return String(x) < String(y) ? -1 : 1;
  }
  return a.length - b.length;
}

function compareDiagnostics(a: Diagnostic, b: Diagnostic): number {
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  const byPath = comparePaths(a.path, b.path);
  if (byPath !== 0) return byPath;
  if (a.message !== b.message) return a.message < b.message ? -1 : 1;
  return 0;
}
