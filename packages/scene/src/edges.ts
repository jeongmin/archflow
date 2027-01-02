/**
 * Finalizing SceneEdge: §4.4 lift/merge + routing.
 * 1) Lifts structure-hidden endpoints (collapsed descendants, manual hide) to the nearest visible
 *    ancestor.
 * 2) After lifting, merges edges with identical (from,to,kind) → mergedCount + sources[].
 * 3) Self-loops (from==to), **ancestor↔descendant** and unliftable edges are hidden (excluded from
 *    the scene).
 * 4) Fills points/svgPath/sides of each edge with the router, after choosing the corners for lines on
 *    diamonds (`assignCorners`).
 * 5) Bundles lines of the same kind coming into the same destination onto one trunk (`bundleFanIn`,
 *    unless the document turned it off).
 * 6) Moves lines that run on top of each other apart, and lines off container titles (`separateLines`).
 * 7) Moves labels off boxes, titles, other labels and other lines (`placeLabels`), and then lines off the
 *    labels that found no free place (`makeRoom`).
 * 8) Under `others: hide`, removes the unfocused edges.
 *
 * Steps 1–7 compute the geometry as if `others` were `dim`: `others` decides what is drawn, never
 * where. So the view filter is applied last, after bundling and separation have seen every path.
 */
import { edgeLabelSize, isLayoutPlaced, polylineMidpoint, roundedOrthogonalPath } from "@archflow/core";
import { bundleFanIn, type BundleCandidate, type BundledRoute, type BundleLabels } from "./bundle.js";
import { assignCorners, endShape, type CornerLine, type EndShape } from "./corners.js";
import { unionRect } from "./geometry.js";
import { hasOwnPlace, placeLabels, type LabelLine, type LabelScene, type Title } from "./labels.js";
import { makeRoom } from "./room.js";
import { carryPoint, separateLines, type Line, type LineContext } from "./separate.js";
import type {
  ResolvedModel,
  ResolvedEdge,
  SceneEdge,
  NodeId,
  EdgeId,
  Vec2,
  Rect,
  RouteFn,
  RouteOutput,
  SideHint,
} from "@archflow/core";

export interface EdgeContext {
  /** Whether the structure hides a node (collapsed descendant OR manual hide). Not the view filter. */
  isHidden: (id: NodeId) => boolean;
  rectOf: ReadonlyMap<NodeId, Rect>;
  /** The set of focused edges. null = no projection (all focused). */
  focusEdges: ReadonlySet<EdgeId> | null;
  othersHide: boolean;
  highlightOn: boolean;
  /** The active view has `flow: true`: every focused edge flows. */
  viewFlow: boolean;
  router: RouteFn;
  /**
   * Avoidance obstacle candidates: (id, rect) of **all nodes the structure does not hide**, those the
   * view filter hides included. Per-edge exclusion (both ends
   * themselves, ancestors, descendants) happens here: exclusion needs the model (parent chain), while
   * the router should know only geometry (the obstacles comment in route-contract records this
   * division of labor as a contract).
   */
  obstacleRects: ReadonlyArray<{ id: NodeId; rect: Rect }>;
  /** What labels keep clear of, for the same nodes. */
  labelScene: Omit<LabelScene, "extent">;
}

/** Whether `a` is an ancestor of `b`. Only walks up the parent chain. */
function isAncestorOf(model: ResolvedModel, a: NodeId, b: NodeId): boolean {
  for (let p = model.nodes.get(b)?.parentId ?? null; p !== null; p = model.nodes.get(p)?.parentId ?? null) {
    if (p === a) return true;
  }
  return false;
}

/** The first node the structure does not hide, going from itself up through ancestors, or null. */
function nearestVisible(
  id: NodeId,
  model: ResolvedModel,
  isHidden: (n: NodeId) => boolean,
): NodeId | null {
  let cur: NodeId | null = id;
  while (cur !== null) {
    if (!isHidden(cur)) return cur;
    cur = model.nodes.get(cur)?.parentId ?? null;
  }
  return null;
}

interface Pending {
  edge: ResolvedEdge;
  visFrom: NodeId;
  visTo: NodeId;
  /** Outside the view's focus. Under `others: hide` such an edge is routed but not drawn. */
  dimmed: boolean;
  highlighted: boolean;
}

/** One merge group with its geometry, before it is known which of its edges are drawn. */
interface Routed {
  group: Pending[];
  from: NodeId;
  to: NodeId;
  route: RouteOutput;
  /** What routing actually used (empty when ignored). */
  waypoints: ResolvedEdge["waypoints"];
  /** Set for a line of a bundle. */
  bundle?: Pick<BundledRoute, "trunk" | "branchRadius">;
  /** What the line must respect if it is moved off another line. */
  limits: Omit<LineContext, "sourceSide" | "targetSide">;
}

/** A merge group ready for the router. */
interface Ready extends CornerLine {
  group: Pending[];
  /** The side the document asks for, before a corner or a side is chosen for the line. */
  sourceSideHint: SideHint;
  obstacles: Rect[];
  frames: Rect[];
}

export function compileEdges(model: ResolvedModel, ctx: EdgeContext): SceneEdge[] {
  // Merge groups preserving insertion order (document order).
  const groups = new Map<string, Pending[]>();

  for (const e of model.edges) {
    const focused = ctx.focusEdges === null ? true : ctx.focusEdges.has(e.id);

    const visFrom = nearestVisible(e.from, model, ctx.isHidden);
    const visTo = nearestVisible(e.to, model, ctx.isHidden);
    if (visFrom === null || visTo === null) continue; // Lifting failed → hidden
    if (visFrom === visTo) continue; // Self-loop after lifting → hidden
    // **A containment relationship after lifting** is hidden too: R12/E211 forbids exactly this
    // ("routing undefined for containment"). While there was only collapse it was unreachable: a
    // collapsed container is **visible itself**, so inner endpoints were lifted to it, became a
    // self-loop and were caught by the line above. Manual hiding (§5.6) **removes the named container
    // itself**, so lifting goes up to the grandparent, and if the other end is inside that grandparent
    // it becomes an ancestor↔descendant edge. The router would then draw a line from inside the
    // container outward that **runs through the start node's box** (measured: hiding `svcs` →
    // `nginx -> app-server` passed through nginx).
    if (isAncestorOf(model, visFrom, visTo) || isAncestorOf(model, visTo, visFrom)) continue;

    const dimmed = !focused; // Also under hide: bundling has to see the same state as under dim
    const highlighted = ctx.highlightOn && ctx.focusEdges !== null && focused;

    // \u0000 separator: a character that cannot appear in an id (R3) or kind, so composite collisions
    // like "a b"+"c" are ruled out. Why it is written as an escape: a literal NUL makes git and grep
    // treat the file as binary, and diffs disappear (measured).
    const key = `${visFrom}\u0000${visTo}\u0000${e.kind}`;
    const pending: Pending = { edge: e, visFrom, visTo, dimmed, highlighted };
    const arr = groups.get(key);
    if (arr) arr.push(pending);
    else groups.set(key, [pending]);
  }

  const shapeOf = (id: NodeId): EndShape => {
    const { isContainer, effectiveStyle: style } = model.nodes.get(id)!;
    return endShape({ isContainer, style });
  };
  const ready: Ready[] = [];
  for (const group of groups.values()) {
    const rep = group[0];
    if (!rep) continue; // Theoretically impossible (a group always has ≥1)
    const src = ctx.rectOf.get(rep.visFrom);
    const tgt = ctx.rectOf.get(rep.visTo);
    if (!src || !tgt) continue; // Defense: a visible node without a rect

    // Side hints are honored only when attaching to the original endpoints without lifting: applying the
    // original edge's side hint to a rect lifted to an ancestor attaches somewhere unintended.
    const unpromoted = rep.visFrom === rep.edge.from && rep.visTo === rep.edge.to;
    /**
     * **When are waypoints ignored?** They are absolute coordinates, so it depends on where the endpoints
     * are (§4.1).
     *
     * They are ignored in both of these cases (01-schema §450 `"waypoints ignored"`):
     * 1. **Lifting**: when collapse or manual hide changes an endpoint to an ancestor, the original
     *    coordinates point at a different shape.
     * 2. **Auto layout**: if ELK decides where an endpoint goes, waypoints go off on every relayout. This
     *    is the case the spec named W308, and it **was not implemented** (measured: lines detoured along
     *    stale absolute coordinates). `validate` emits W308 with the same predicate (`isLayoutPlaced`),
     *    so warning and behavior agree.
     *
     * Case 1 is session and view state, so it is ignored silently without a document diagnostic (a
     * warning on every open would not fit).
     */
    const autoPlaced = (id: NodeId): boolean => {
      const n = model.nodes.get(id);
      if (n === undefined) return false;
      const parentMode = n.parentId === null ? undefined : model.nodes.get(n.parentId)?.def.layout?.mode;
      return isLayoutPlaced(n.def.position != null, parentMode);
    };
    const pinned = !autoPlaced(rep.edge.from) && !autoPlaced(rep.edge.to);
    const waypoints = unpromoted && pinned ? rep.edge.waypoints : [];
    /**
     * Avoidance obstacles: four things are removed from the candidate rects: **the ends themselves** (the
     * attachment targets), **ancestors** of the ends (the way from inside out, the same geometric reason
     * R12 forbids ancestor↔descendant edges), and **descendants** of the ends (the endpoint rect already
     * covers that area; keeping children near a container attach point as obstacles blocks the exit).
     * What remains: other nodes and other containers. Keeping containers stops lines from running through
     * unrelated bands.
     */
    const related = (id: NodeId): boolean =>
      id === rep.visFrom ||
      id === rep.visTo ||
      isAncestorOf(model, id, rep.visFrom) ||
      isAncestorOf(model, id, rep.visTo) ||
      isAncestorOf(model, rep.visFrom, id) ||
      isAncestorOf(model, rep.visTo, id);
    const obstacles: Rect[] = [];
    const frames: Rect[] = [];
    for (const v of ctx.obstacleRects) {
      if (!related(v.id)) obstacles.push(v.rect);
      else if (isAncestorOf(model, v.id, rep.visFrom) || isAncestorOf(model, v.id, rep.visTo)) frames.push(v.rect);
    }
    const sourceSideHint = rep.visFrom === rep.edge.from ? rep.edge.fromSide : "auto";
    const [source, target] = [shapeOf(rep.visFrom), shapeOf(rep.visTo)];
    ready.push({
      group,
      from: rep.visFrom,
      to: rep.visTo,
      source,
      target,
      look: JSON.stringify(rep.edge.style),
      sourceSideHint,
      obstacles,
      frames,
      input: {
        source: src,
        target: tgt,
        sourceSideHint,
        targetSideHint: rep.visTo === rep.edge.to ? rep.edge.toSide : "auto",
        routing: rep.edge.style.routing,
        waypoints,
        obstacles,
        ...(source === "diamond" || target === "diamond" ? { aroundEnds: true } : {}),
      },
    });
  }

  const routed: Routed[] = [];
  // Bundling candidates: redrawn all at once after routing finishes.
  const cands: BundleCandidate[] = [];
  for (const [i, input] of assignCorners(ready, ctx.router).entries()) {
    const { group, from, to, source, target, sourceSideHint, obstacles, frames } = ready[i]!;
    const rep = group[0]!;
    const { source: src, target: tgt, waypoints = [] } = input;
    const [sourceFixed, targetFixed] = [source === "diamond", target === "diamond"];
    const route = ctx.router(input);

    // A line with an arrowhead at its start also leads away from the destination (see `bundle.ts`).
    const incoming = rep.edge.style.arrowStart === "none";
    if (model.edgeBundle && incoming && rep.edge.style.routing === "orthogonal" && waypoints.length === 0) {
      cands.push({
        edge: routed.length,
        // The trunk is drawn as one line, so only lines that look the same are bundled (kind, style,
        // dim/highlight).
        groupKey: [to, targetFixed ? route.targetSide : "", isDimmed(group), isHighlighted(group), JSON.stringify(rep.edge.style)].join("\u0000"),
        source: src,
        target: tgt,
        sourceSideHint: sourceFixed ? input.sourceSideHint : sourceSideHint,
        ...(targetFixed ? { targetSide: route.targetSide } : {}),
        aroundEnds: input.aroundEnds,
        route,
        obstacles,
      });
    }
    routed.push({
      group,
      from,
      to,
      route,
      waypoints,
      limits: { source: src, target: tgt, obstacles, frames, sourceFixed, targetFixed },
    });
  }

  const paths = routed.map((r) => r.route.points);
  const labels: BundleLabels = {
    text: (i) => labelText(routed[i]!.group),
    hasPlace: (i, drawn) => {
      // The routes accepted so far are in `out`, not yet in `routed`.
      const lines = routed.map((r, k) => labelLine(r, model.fontSize, drawn.get(k) ?? { ...r.route, points: paths[k]! }));
      return hasOwnPlace(lines, i, ctx.labelScene);
    },
  };
  for (const [i, { trunk, branchRadius, ...route }] of bundleFanIn(cands, ctx.router, paths, labels)) {
    Object.assign(routed[i]!, { route, bundle: { trunk, branchRadius } });
  }
  separate(routed, ctx.labelScene.titles);
  label(routed, model.fontSize, ctx.labelScene);

  // Only now drop what `hide` hides: `cands` and `paths` refer to positions in `routed`. A group that
  // keeps some edges keeps the geometry of the whole group and takes everything else from those.
  const out: SceneEdge[] = [];
  for (const { group, from, to, route, waypoints } of routed) {
    const drawn = ctx.othersHide ? group.filter((g) => !g.dimmed) : group;
    const rep = drawn[0];
    if (!rep) continue;

    const mergedCount = drawn.length;
    const dimmed = isDimmed(drawn);
    const edge: SceneEdge = {
      id: rep.edge.id,
      from,
      to,
      kind: rep.edge.kind,
      style: rep.edge.style,
      points: route.points,
      svgPath: route.svgPath,
      sourceSide: route.sourceSide,
      targetSide: route.targetSide,
      mergedCount,
      sources: drawn.map((g) => g.edge.id),
      waypoints,
      flows: !dimmed && (rep.edge.style.animated || ctx.viewFlow),
      dimmed,
      hidden: false,
      highlighted: isHighlighted(drawn),
    };
    if (route.labelAnchor) edge.labelAnchor = route.labelAnchor;
    if (mergedCount === 1 && rep.edge.label != null) edge.label = rep.edge.label;
    out.push(edge);
  }

  return out;
}

/**
 * What a line respects when it moves. Lines without a radius stay: the user chose their shape. A line of a
 * bundle is not `free`, its trunk is shared on purpose, but its own part may slide off a text.
 */
function lineContext({ route, limits, bundle }: Routed): Omit<Line, "points"> {
  const ctx = { ...limits, sourceSide: route.sourceSide, targetSide: route.targetSide };
  return {
    free: route.cornerRadius === undefined ? null : ctx,
    branch: bundle?.branchRadius === undefined ? null : { ...ctx, trunk: bundle.trunk },
  };
}

/** The line redrawn along other points, with its label at `anchor`. */
function redrawn({ route, bundle }: Routed, points: Vec2[], anchor: Vec2 | undefined): RouteOutput {
  const svgPath = roundedOrthogonalPath(points, route.cornerRadius ?? bundle?.branchRadius ?? 0);
  return { ...route, points, svgPath, ...(anchor && { labelAnchor: anchor }) };
}

/** Moves lines off each other and off container titles ([[separate]]), and redraws the ones that moved. */
function separate(routed: readonly Routed[], titles: readonly Title[]): void {
  const lines = routed.map((r) => ({ points: r.route.points, ...lineContext(r) }));
  for (const [i, points] of separateLines(lines, titles)) {
    const r = routed[i]!;
    const { labelAnchor, points: before } = r.route;
    r.route = redrawn(r, points, (labelAnchor && carryPoint(labelAnchor, before, points)) ?? polylineMidpoint(points));
  }
}

/**
 * Moves the labels that are in the way ([[labels]]), then lines that are in the way of a label ([[room]]).
 * Runs last: it needs the final lines.
 */
function label(routed: readonly Routed[], fontSize: number, obstacles: EdgeContext["labelScene"]): void {
  const { boxes, titles, frames } = obstacles;
  const extent = unionRect([...boxes, ...titles.map((t) => t.rect), ...frames], routed.flatMap((r) => r.route.points));
  const lines = routed.map((r) => labelLine(r, fontSize, r.route));
  const scene = { ...obstacles, extent };
  const moved = placeLabels(lines, scene);
  for (const [i, at] of moved) routed[i]!.route = { ...routed[i]!.route, labelAnchor: at };

  const movable = lines.map((l, i) => {
    const { free, branch } = lineContext(routed[i]!);
    return { ...l, at: moved.get(i) ?? l.anchor, limits: free ?? branch ?? null };
  });
  for (const [i, { points, at }] of makeRoom(movable, scene)) routed[i]!.route = redrawn(routed[i]!, [...points], at);
}

/** One line with its label, if it is drawn along `route`. */
function labelLine({ group, to }: Routed, fontSize: number, route: RouteOutput): LabelLine {
  const text = labelText(group);
  return {
    to,
    dimmed: isDimmed(group),
    highlighted: isHighlighted(group),
    style: group[0]!.edge.style,
    points: route.points,
    anchor: route.labelAnchor,
    label: text === null ? null : edgeLabelSize(text, fontSize),
    text,
    fixed: group[0]!.edge.style.routing === "bezier" || isBadge(group),
  };
}

/**
 * Edges of the group that `others: hide` leaves. One alone is drawn with its own label there, while `dim`
 * draws the merge badge. Both must use the same place, so the label decides.
 */
const focusedOf = (group: readonly Pending[]): readonly Pending[] => group.filter((g) => !g.dimmed);

function isBadge(group: readonly Pending[]): boolean {
  return group.length > 1 && focusedOf(group).length !== 1;
}

function labelText(group: readonly Pending[]): string | null {
  if (isBadge(group)) return `×${group.length}`;
  const e = group.length === 1 ? group[0]! : focusedOf(group)[0]!;
  return e.edge.label || null;
}

/** Not dim if any one is focused. */
function isDimmed(group: readonly Pending[]): boolean {
  return group.every((g) => g.dimmed);
}

function isHighlighted(group: readonly Pending[]): boolean {
  return group.some((g) => g.highlighted);
}
