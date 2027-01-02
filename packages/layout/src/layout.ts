/**
 * layout: ResolvedModel → LayoutResult (IR stage 2, R27).
 *
 * Rules (R10/R11/R17/R36/R37):
 *  - Partial pins: a node with def.position keeps those coordinates as final (ELK does not overwrite
 *    them). Only siblings without a position go to ELK.
 *  - ELK runs scoped to the subgraph of a container's direct children (no global relayout).
 *    autoPositioned = only what ELK placed.
 *  - row/column/grid: manual placement in array order (not ELK), honoring gap/align, ignoring position.
 *  - Child coordinates are relative to the parent content-box (excluding header and padding) →
 *    accumulated into absolute coordinates and stored in rects.
 *  - Container auto: children bbox + padding + header height. Leaf auto: effectiveStyle.defaultSize.
 *  - Collapsed container: size of the collapsed card, contents excluded (LayoutResult.rects contract).
 *  - Coordinates are rounded to integers (R17).
 */
import type {
  ResolvedModel,
  ResolvedNode,
  LayoutResult,
  Rect,
  Vec2,
  Size,
  NodeId,
  NodeDef,
  LayoutMode,
} from "@archflow/core";
import { isDiamond, normalizeVec2, normalizeSize } from "@archflow/core";
import { resolveOptions, type LayoutOptions } from "./options.js";
import { runElk, type ElkChild, type ElkEdgeIn } from "./elk.js";
// The coordinate system (header band height, padding, content-box origin) is owned by `boxmodel.ts`;
// this file no longer looks at 28/16. studio uses the same functions (backlog #35: the defect where
// the mirror hardcoded the default padding and ignored the document's `defaults.layout.padding`).
import { contentOffset, paddingOf } from "./boxmodel.js";
import { readingCost } from "./cost.js";
import { components, stackBlocks, type Block } from "./pack.js";

interface ChildInfo {
  id: NodeId;
  size: Size;
  def: Readonly<NodeDef>;
}
interface Placement {
  /** child id → position relative to the parent content-box. */
  rel: Map<NodeId, Vec2>;
  /** Ids of the children ELK placed (document order). */
  autoIds: NodeId[];
}

function hasPosition(def: Readonly<NodeDef>): boolean {
  return def.position != null;
}
function positionOf(def: Readonly<NodeDef>): Vec2 {
  return normalizeVec2(def.position) ?? { x: 0, y: 0 };
}
function normalizeGap(
  g: number | { x: number; y: number } | undefined,
  fb: number,
): { x: number; y: number } {
  if (g == null) return { x: fb, y: fb };
  if (typeof g === "number") return { x: g, y: g };
  return { x: g.x, y: g.y };
}
function aabbOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
/** What the inside of a container knows about the lines that leave it (`outsideGhosts`). */
interface Outside {
  first: ElkChild[];
  last: ElkChild[];
  edges: ElkEdgeIn[];
  /**
   * Child with a line leading outside → cross-axis centers of its partners, one per line. Empty in the
   * first pass, where the partners have no position yet. An empty map = no line leaves the container.
   */
  partners: Map<NodeId, number[]>;
}
/** Upper bound on repeated relayouts (`outsideGhosts`). */
const MAX_PASSES = 6;

function sameRects(a: ReadonlyMap<NodeId, Rect>, b: ReadonlyMap<NodeId, Rect>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, r] of a) {
    const q = b.get(k);
    if (!q || q.x !== r.x || q.y !== r.y || q.w !== r.w || q.h !== r.h) return false;
  }
  return true;
}
function boundsOf(rects: ReadonlyMap<NodeId, Rect>): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects.values()) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.w > maxX) maxX = r.x + r.w;
    if (r.y + r.h > maxY) maxY = r.y + r.h;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export async function layout(
  model: ResolvedModel,
  optsPartial?: Partial<LayoutOptions>,
): Promise<LayoutResult> {
  const opts = resolveOptions(optsPartial);


  const node = (id: NodeId): ResolvedNode => {
    const n = model.nodes.get(id);
    if (!n) throw new Error(`layout: unknown node ${id}`);
    return n;
  };

  /** `id` itself or whichever of its ancestors is in `idSet`. null if none. */
  const liftInto = (id: NodeId, idSet: ReadonlySet<NodeId>): NodeId | null => {
    let cur: NodeId | null = id;
    while (cur !== null) {
      if (idSet.has(cur)) return cur;
      cur = model.nodes.get(cur)?.parentId ?? null;
    }
    return null;
  };

  /**
   * Edges between a set of siblings: **lifts** both ends to those siblings (ancestors).
   * Without lifting, an edge that crosses containers such as `android → gateway` is reflected in no
   * level's layout, so top-level containers are laid out as a graph with no edges (stacked regardless
   * of the flow). Edges whose two ends are within the same sibling belong to that sibling's internal
   * layout and are left out.
   */
  const edgesAmong = (idSet: ReadonlySet<NodeId>): ElkEdgeIn[] => {
    const out: ElkEdgeIn[] = [];
    for (const e of model.edges) {
      const from = liftInto(e.from, idSet);
      const to = liftInto(e.to, idSet);
      if (from === null || to === null || from === to) continue;
      out.push({ id: e.id, from, to });
    }
    return out;
  };

  /** Whether `id` is `ancestor` itself or one of its descendants. */
  const within = (id: NodeId, ancestor: NodeId): boolean => {
    let cur: NodeId | null = id;
    while (cur !== null) {
      if (cur === ancestor) return true;
      cur = model.nodes.get(cur)?.parentId ?? null;
    }
    return false;
  };

  /**
   * **Placeholders for outside partners** passed to the ELK run inside a container (two-stage layout).
   *
   * The inside is laid out before the outside (post-order), so the first pass does not know where the
   * outer boxes will land. As a result, boxes in a group were placed regardless of their lines leading
   * outside, and crossings remained around there. Guessing from line direction alone actually added
   * crossings on the corpus (the guess is wrong when the upper layout reverses a cycle or puts the
   * partner to the side). So the **actual position** of the outside partner is read from the first
   * pass result (`hints`).
   *
   * - If the partner is ahead of the container in the flow, add a ghost pinned to the first layer; if
   *   behind, to the last layer.
   * - If the partner overlaps the container along the flow axis (side by side), skip it: neither end
   *   fits.
   * - Ghosts are added in order of cross-axis position. The model order strategy uses that order as
   *   the order within a layer.
   *
   * Without `hints` (first pass) none are made; it only reports which children have a line leading
   * outside (`partners`), and if there are any, a second pass is needed.
   */
  const outsideGhosts = (
    containerId: NodeId,
    idSet: ReadonlySet<NodeId>,
    hints: ReadonlyMap<NodeId, Rect> | null,
  ): Outside => {
    const partners = new Map<NodeId, number[]>();
    const none: Outside = { first: [], last: [], edges: [], partners };
    const pairs: { inner: NodeId; outer: NodeId; edgeId: string }[] = [];
    for (const e of model.edges) {
      const fromIn = within(e.from, containerId);
      if (fromIn === within(e.to, containerId)) continue;
      const inner = liftInto(fromIn ? e.from : e.to, idSet);
      if (inner === null) continue; // Edges on the pinned node side are not ELK's job
      pairs.push({ inner, outer: fromIn ? e.to : e.from, edgeId: e.id });
      if (!partners.has(inner)) partners.set(inner, []);
    }
    const box = hints?.get(containerId);
    if (pairs.length === 0 || !hints || !box) return none;

    // Flow coordinates: u = layer axis (the direction of travel is +), v = cross axis.
    const horiz = opts.direction === "RIGHT" || opts.direction === "LEFT";
    const sign = opts.direction === "LEFT" || opts.direction === "UP" ? -1 : 1;
    const span = (r: Rect): [number, number] => {
      const a = sign * (horiz ? r.x : r.y);
      const b = sign * (horiz ? r.x + r.w : r.y + r.h);
      return a < b ? [a, b] : [b, a];
    };
    const vMid = (r: Rect): number => (horiz ? r.y + r.h / 2 : r.x + r.w / 2);
    const [c0, c1] = span(box);

    const ghosts = new Map<string, { layer: "FIRST" | "LAST"; v: number }>();
    const edges: ElkEdgeIn[] = [];
    for (const { inner, outer, edgeId } of pairs) {
      // When there is no rect, as inside a collapsed container, use the nearest ancestor that has one.
      let key: NodeId | null = outer;
      while (key !== null && !hints.has(key)) key = model.nodes.get(key)?.parentId ?? null;
      if (key === null) continue;
      const r = hints.get(key)!;
      partners.get(inner)!.push(vMid(r));
      const [o0, o1] = span(r);
      const mid = (o0 + o1) / 2;
      const layer = mid < c0 ? "FIRST" : mid > c1 ? "LAST" : null;
      if (layer === null) continue;
      const id = `__ghost_${layer}_${key}`;
      ghosts.set(id, { layer, v: vMid(r) });
      edges.push(
        layer === "FIRST"
          ? { id: `__g_${edgeId}`, from: id, to: inner }
          : { id: `__g_${edgeId}`, from: inner, to: id },
      );
    }
    const list = (layer: "FIRST" | "LAST"): ElkChild[] =>
      [...ghosts]
        .filter(([, g]) => g.layer === layer)
        .sort((a, b) => a[1].v - b[1].v)
        .map(([id]) => ({ id, w: 1, h: 1, ghost: true, layer }));
    return { first: list("FIRST"), last: list("LAST"), edges, partners };
  };

  /**
   * Lays out the unpositioned children of a container that has lines leading outside.
   *
   * ELK gets each connected part on its own, with the ghosts of that part, and the parts are stacked
   * (see `pack.ts` for what goes wrong when ELK packs them). The stack follows the order of the
   * outside partners along the cross axis, so the lines leading out cross less. Parts with no line
   * leading outside have no order to follow: ELK packs them among themselves, and they go last.
   */
  const placeWithOutside = async (
    auto: ElkChild[],
    edges: ElkEdgeIn[],
    outside: Outside,
  ): Promise<Map<NodeId, Vec2>> => {
    const run = async (ids: readonly NodeId[]): Promise<Block> => {
      const idSet = new Set(ids);
      const children = auto.filter((c) => idSet.has(c.id));
      const ghostEdges = outside.edges.filter((e) => idSet.has(e.from) || idSet.has(e.to));
      const ends = new Set(ghostEdges.flatMap((e) => [e.from, e.to]));
      const first = outside.first.filter((g) => ends.has(g.id));
      const last = outside.last.filter((g) => ends.has(g.id));
      // A single box has nothing to be laid out against.
      const pos =
        children.length === 1
          ? new Map<NodeId, Vec2>()
          : await runElk(
              [...first, ...children, ...last],
              [...edges.filter((e) => idSet.has(e.from) && idSet.has(e.to)), ...ghostEdges],
              opts,
            );
      return {
        boxes: new Map(
          children.map((c) => [c.id, { ...(pos.get(c.id) ?? { x: 0, y: 0 }), w: c.w, h: c.h }]),
        ),
        trailing: first.length === 0 && last.length > 0,
      };
    };

    const leading: { ids: NodeId[]; v: number }[] = [];
    const loose: NodeId[] = [];
    for (const ids of components(auto.map((c) => c.id), edges)) {
      if (!ids.some((id) => outside.partners.has(id))) {
        loose.push(...ids);
        continue;
      }
      const vs = ids.flatMap((id) => outside.partners.get(id) ?? []);
      // First pass: no positions yet, so every part ties and the document order stays.
      leading.push({ ids, v: vs.reduce((a, b) => a + b, 0) / Math.max(1, vs.length) });
    }
    leading.sort((a, b) => a.v - b.v); // Stable: ties keep the document order.

    const blocks: Block[] = [];
    for (const part of leading) blocks.push(await run(part.ids));
    if (loose.length > 0) blocks.push(await run(loose));
    return stackBlocks(blocks, opts.siblingSpacing, opts.layerSpacing, opts.direction);
  };

  /**
   * One layout pass. `hints` holds the absolute rects of the previous pass; with them, layout inside
   * containers reflects the positions of outside partners (`outsideGhosts`). Pinned coordinates and
   * row/column/grid are the same in both passes.
   */
  const runPass = async (hints: ReadonlyMap<NodeId, Rect> | null) => {
    const sizes = new Map<NodeId, Size>();
    const relByContainer = new Map<NodeId, Map<NodeId, Vec2>>();
    const autoPositioned: NodeId[] = [];
    let crossing = false;

    // ── row/column/grid manual placement (array order, position ignored) ──
    const placeManual = (
      mode: Exclude<LayoutMode, "free">,
      n: ResolvedNode,
      children: ChildInfo[],
      /**
       * Given only when the document fixes `size`: `justify` (main-axis distribution) means something
       * **only when there is free space**, and an auto-sized container wraps its children exactly, so its
       * free space is 0 by definition
       * (01-schema §3.3: *"main-axis distribution, meaningful only when `size` is fixed"*). Under auto this
       * is `undefined`, so distribution is naturally skipped: instead of silently applying a value that
       * has no effect, it is ignored **structurally**.
       */
      fixed: Size | undefined,
    ): Placement => {
      const rel = new Map<NodeId, Vec2>();
      const gap = normalizeGap(n.def.layout?.gap, opts.gap);
      const align = n.def.layout?.align ?? "start";
      const justify = n.def.layout?.justify ?? "start";

      if (mode === "row" || mode === "column") {
        const isRow = mode === "row";
        const crossSize = (c: ChildInfo): number => (isRow ? c.size.h : c.size.w);
        const mainSize = (c: ChildInfo): number => (isRow ? c.size.w : c.size.h);
        const gapMain = isRow ? gap.x : gap.y;
        const maxCross = children.reduce((m, c) => Math.max(m, crossSize(c)), 0);

        // ── justify: main-axis distribution (01-schema §3.3) ──
        // Free space = fixed content-box main-axis length − (sum of children on the main axis + total gap).
        // With no fixed size, or free space of 0 or less, distribution equals `start` (overflowing children
        // behave as before; clamping here would silently overlap them).
        // The available main-axis length is based on the **content-box**: the leading side is
        // `contentOffset` (header + padding), the trailing side is padding. At first only padding was
        // subtracted, so column **counted the header height (28) as extra space** (a test caught it: pushed
        // with `end`, the last child went 28 past the end of the content).
        // Box anatomy is owned by `contentOffset`; reassembling it here would bring that class back.
        const pad = paddingOf(n.def, opts);
        const off = contentOffset(n.def, opts);
        const contentMain =
          fixed === undefined ? undefined : isRow ? fixed.w - off.x - pad.r : fixed.h - off.y - pad.b;
        const usedMain =
          children.reduce((t, c) => t + mainSize(c), 0) + gapMain * Math.max(0, children.length - 1);
        const free = contentMain === undefined ? 0 : Math.max(0, contentMain - usedMain);
        // `space-between` distributes only **between children**: with one child there is nothing to space
        // apart, so it becomes `start`.
        const between = justify === "space-between" && children.length > 1 ? free / (children.length - 1) : 0;
        const lead = justify === "center" ? free / 2 : justify === "end" ? free : 0;

        let pos = lead;
        for (const c of children) {
          let crossOff = 0;
          if (align === "center") crossOff = (maxCross - crossSize(c)) / 2;
          else if (align === "end") crossOff = maxCross - crossSize(c);
          else if (align === "stretch") {
            crossOff = 0;
            const stretched: Size = isRow
              ? { w: c.size.w, h: maxCross }
              : { w: maxCross, h: c.size.h };
            sizes.set(c.id, stretched);
            c.size = stretched;
          }
          rel.set(c.id, isRow ? { x: pos, y: crossOff } : { x: crossOff, y: pos });
          pos += mainSize(c) + gapMain + between;
        }
      } else {
        // grid: row-major, array order = cell order
        const cols = Math.max(1, n.def.layout?.cols ?? Math.max(1, Math.ceil(Math.sqrt(children.length))));
        const rows = Math.max(1, Math.ceil(children.length / cols));
        const colW = new Array<number>(cols).fill(0);
        const rowH = new Array<number>(rows).fill(0);
        children.forEach((c, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          colW[col] = Math.max(colW[col]!, c.size.w);
          rowH[row] = Math.max(rowH[row]!, c.size.h);
        });
        const colX = new Array<number>(cols).fill(0);
        for (let c = 1; c < cols; c++) colX[c] = colX[c - 1]! + colW[c - 1]! + gap.x;
        const rowY = new Array<number>(rows).fill(0);
        for (let r = 1; r < rows; r++) rowY[r] = rowY[r - 1]! + rowH[r - 1]! + gap.y;
        children.forEach((c, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          rel.set(c.id, { x: colX[col]!, y: rowY[row]! });
        });
      }
      return { rel, autoIds: [] };
    };

    /**
     * How far to move the group of unpositioned nodes next to its fixed neighbors in a partially pinned
     * container. ELK lays out only the unpositioned nodes among themselves (pins cannot move), so left
     * alone a new node lands in empty space near the origin, far from the node it connects to. For each
     * node connected to a fixed neighbor, this finds where it should be in the flow (the layer right
     * after the preceding node, or right before the following one, at the cross-axis center of the
     * neighbors), averages the difference from the ELK position, and moves the whole group. The relative
     * layout among the new nodes stays as ELK made it.
     */
    const anchorShift = (
      children: ChildInfo[],
      pinned: ChildInfo[],
      auto: ChildInfo[],
      rel: ReadonlyMap<NodeId, Vec2>,
      elkPos: ReadonlyMap<NodeId, Vec2>,
    ): Vec2 => {
      if (pinned.length === 0 || auto.length === 0) return { x: 0, y: 0 };
      const pinnedSet = new Set(pinned.map((c) => c.id));
      const autoSet = new Set(auto.map((c) => c.id));
      const sizeOf = new Map(children.map((c) => [c.id, c.size] as const));
      const preds = new Map<NodeId, NodeId[]>();
      const succs = new Map<NodeId, NodeId[]>();
      const push = (m: Map<NodeId, NodeId[]>, k: NodeId, v: NodeId): void => {
        const a = m.get(k);
        if (a) a.push(v);
        else m.set(k, [v]);
      };
      for (const e of edgesAmong(new Set(children.map((c) => c.id)))) {
        if (autoSet.has(e.to) && pinnedSet.has(e.from)) push(preds, e.to, e.from);
        if (autoSet.has(e.from) && pinnedSet.has(e.to)) push(succs, e.from, e.to);
      }

      const horizontal = opts.direction === "RIGHT" || opts.direction === "LEFT";
      const forward = opts.direction === "RIGHT" || opts.direction === "DOWN";
      // Flow coordinates: u = layer axis, v = cross axis.
      const flowOf = (id: NodeId): { u: number; len: number; vMid: number } => {
        const p = rel.get(id)!;
        const s = sizeOf.get(id)!;
        return horizontal
          ? { u: p.x, len: s.w, vMid: p.y + s.h / 2 }
          : { u: p.y, len: s.h, vMid: p.x + s.w / 2 };
      };

      let sx = 0;
      let sy = 0;
      let n = 0;
      for (const c of auto) {
        const ps = preds.get(c.id) ?? [];
        const ss = succs.get(c.id) ?? [];
        if (ps.length === 0 && ss.length === 0) continue;
        const myLen = horizontal ? c.size.w : c.size.h;
        const myCross = horizontal ? c.size.h : c.size.w;
        const gap = opts.layerSpacing;
        const cands: number[] = [];
        if (ps.length > 0) {
          const f = ps.map(flowOf);
          cands.push(
            forward
              ? Math.max(...f.map((r) => r.u + r.len)) + gap
              : Math.min(...f.map((r) => r.u)) - gap - myLen,
          );
        }
        if (ss.length > 0) {
          const f = ss.map(flowOf);
          cands.push(
            forward
              ? Math.min(...f.map((r) => r.u)) - gap - myLen
              : Math.max(...f.map((r) => r.u + r.len)) + gap,
          );
        }
        const u = cands.reduce((a, b) => a + b, 0) / cands.length;
        const nb = [...ps, ...ss].map(flowOf);
        const v = nb.reduce((a, r) => a + r.vMid, 0) / nb.length - myCross / 2;
        const target = horizontal ? { x: u, y: v } : { x: v, y: u };
        const elk = elkPos.get(c.id) ?? { x: 0, y: 0 };
        sx += target.x - elk.x;
        sy += target.y - elk.y;
        n++;
      }
      return n === 0 ? { x: 0, y: 0 } : { x: Math.round(sx / n), y: Math.round(sy / n) };
    };

    // ── free placement (partial pins + ELK) ──
    const placeFree = async (children: ChildInfo[], containerId: NodeId | null): Promise<Placement> => {
      const rel = new Map<NodeId, Vec2>();
      const autoIds: NodeId[] = [];
      const pinned = children.filter((c) => hasPosition(c.def));
      const auto = children.filter((c) => !hasPosition(c.def));

      // 1) Pinned nodes: the original coordinates are final as is (R36).
      for (const c of pinned) rel.set(c.id, positionOf(c.def));

      if (auto.length > 0) {
        const autoIdSet = new Set(auto.map((c) => c.id));
        const outside = containerId === null ? null : outsideGhosts(containerId, autoIdSet, hints);
        const elkChildren = auto.map((c): ElkChild => {
          const { isContainer, effectiveStyle: style } = node(c.id);
          return { id: c.id, w: c.size.w, h: c.size.h, ...(isDiamond({ isContainer, style }) ? { corners: true } : {}) };
        });
        const edges = edgesAmong(autoIdSet);
        let elkPos: Map<NodeId, Vec2>;
        if (outside !== null && outside.partners.size > 0) {
          crossing = true;
          elkPos = await placeWithOutside(elkChildren, edges, outside);
        } else {
          elkPos = await runElk(elkChildren, edges, opts);
        }

        // 2) Seed the pinned rects as obstacles → push ELK-placed nodes away by AABB in document order (R36).
        const placed: Rect[] = pinned.map((c) => {
          const p = rel.get(c.id)!;
          return { x: p.x, y: p.y, w: c.size.w, h: c.size.h };
        });
        // Push along the axis perpendicular to the layered direction (preserves the layer structure).
        const axis: "x" | "y" =
          opts.direction === "RIGHT" || opts.direction === "LEFT" ? "y" : "x";
        // If some new node connects to a fixed neighbor, move the whole ELK group next to that neighbor.
        const shift = anchorShift(children, pinned, auto, rel, elkPos);
        for (const c of auto) {
          const elkBase = elkPos.get(c.id) ?? { x: 0, y: 0 };
          // Never move in front of the content-box origin (negative); overlaps are solved by the push below.
          const base = {
            x: Math.max(0, elkBase.x + shift.x),
            y: Math.max(0, elkBase.y + shift.y),
          };
          let r: Rect = { x: base.x, y: base.y, w: c.size.w, h: c.size.h };
          let guard = 0;
          while (guard++ < 4096) {
            const hit = placed.find((p) => aabbOverlap(r, p));
            if (!hit) break;
            r =
              axis === "y"
                ? { ...r, y: hit.y + hit.h + opts.nodeSpacing }
                : { ...r, x: hit.x + hit.w + opts.nodeSpacing };
          }
          rel.set(c.id, { x: r.x, y: r.y });
          placed.push(r);
          autoIds.push(c.id);
        }
      }
      return { rel, autoIds };
    };

    // ── container auto size: children bbox + padding + header ──
    const autoSize = (n: ResolvedNode, children: ChildInfo[], rel: Map<NodeId, Vec2>): Size => {
      const off = contentOffset(n.def, opts);
      const pad = paddingOf(n.def, opts);
      let right = 0;
      let bottom = 0;
      for (const c of children) {
        const p = rel.get(c.id);
        if (!p) continue;
        right = Math.max(right, p.x + c.size.w);
        bottom = Math.max(bottom, p.y + c.size.h);
      }
      return {
        w: Math.max(off.x + right + pad.r, n.effectiveStyle.defaultSize.w),
        h: Math.max(off.y + bottom + pad.b, off.y + pad.b),
      };
    };

    // ── post-order: size computation + relative placement of children ──
    const compute = async (id: NodeId): Promise<Size> => {
      const n = node(id);

      // collapsed container → collapsed card (contents excluded)
      if (n.isContainer && n.def.collapsed === true) {
        const size: Size = { ...n.effectiveStyle.defaultSize };
        sizes.set(id, size);
        return size;
      }
      if (!n.isContainer) {
        const explicit = normalizeSize(n.def.size);
        const size: Size = explicit ? { ...explicit } : { ...n.effectiveStyle.defaultSize };
        sizes.set(id, size);
        return size;
      }

      for (const cid of n.childIds) await compute(cid);
      const children: ChildInfo[] = n.childIds.map((cid) => ({
        id: cid,
        size: sizes.get(cid)!,
        def: node(cid).def,
      }));
      const mode: LayoutMode = n.def.layout?.mode ?? "free";
      // Compute the size **first**: `justify` divides free space, so the final size must be known. An auto
      // size derives from the placement result (`autoSize` below), which would be circular, so under auto
      // distribution is impossible by definition. That is why the spec says "meaningful only when size is
      // fixed".
      const explicit = normalizeSize(n.def.size);
      const placement =
        mode === "free" ? await placeFree(children, id) : placeManual(mode, n, children, explicit);
      relByContainer.set(id, placement.rel);
      for (const aid of placement.autoIds) autoPositioned.push(aid);

      const size: Size = explicit ? { ...explicit } : autoSize(n, children, placement.rel);
      sizes.set(id, size);
      return size;
    };

    for (const rid of model.rootIds) await compute(rid);

    // ── the root level is laid out as a free container (world origin 0,0) ──
    const rootChildren: ChildInfo[] = model.rootIds.map((rid) => ({
      id: rid,
      size: sizes.get(rid)!,
      def: node(rid).def,
    }));
    const rootPlacement = await placeFree(rootChildren, null);
    for (const aid of rootPlacement.autoIds) autoPositioned.push(aid);

    // ── pre-order: absolute coordinate assignment (integer rounding, R17) ──
    const rects = new Map<NodeId, Rect>();
    const assign = (id: NodeId, ax: number, ay: number): void => {
      const n = node(id);
      const size = sizes.get(id)!;
      rects.set(id, {
        x: Math.round(ax),
        y: Math.round(ay),
        w: Math.round(size.w),
        h: Math.round(size.h),
      });
      if (n.isContainer && n.def.collapsed !== true) {
        const off = contentOffset(n.def, opts);
        const rel = relByContainer.get(id);
        if (rel) {
          for (const cid of n.childIds) {
            const p = rel.get(cid);
            if (!p) continue;
            assign(cid, ax + off.x + p.x, ay + off.y + p.y);
          }
        }
      }
    };
    for (const rid of model.rootIds) {
      const p = rootPlacement.rel.get(rid) ?? { x: 0, y: 0 };
      assign(rid, p.x, p.y);
    }

    return { rects, autoPositioned, crossing };
  };

  // The first pass gets the outside partners' positions, and if any auto-placed box connects outside
  // its container, it lays out again using those positions. Laying out again also shifts the outer
  // positions slightly, so this repeats until the result stops changing. Measured: it mostly stops on
  // the 3rd or 4th pass. In a dense diagram two groups can keep reordering each other, and then the
  // pass where the repetition is cut off is arbitrary, so the easiest one to read is taken instead.
  const first = await runPass(null);
  let final = first;
  if (first.crossing) {
    const tried: (typeof first)[] = [];
    let settled = false;
    for (let pass = 2; pass <= MAX_PASSES && !settled; pass++) {
      const next = await runPass(final.rects);
      settled = sameRects(next.rects, final.rects);
      final = next;
      // A pass depends only on the previous rects, so a repeat means the rest would repeat too.
      if (!settled && tried.some((t) => sameRects(t.rects, next.rects))) break;
      tried.push(next);
    }
    if (!settled) {
      let best = Infinity;
      for (const t of tried) {
        const cost = readingCost(model, t.rects);
        if (cost < best) {
          best = cost;
          final = t;
        }
      }
    }
  }
  return { rects: final.rects, contentBounds: boundsOf(final.rects), autoPositioned: final.autoPositioned };
}
