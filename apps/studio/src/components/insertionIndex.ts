/**
 * **Drop geometry**: everything about "where does this drop land". 02-boxmodel §39, §132, 03-ux §1.3.
 *
 * It owns three things together: the drop target container (`containerAt`), the insertion index
 * (`autoInsertionIndex`) and the insertion line geometry (the `line` of `dropPreviewAt`). At first only
 * `containerAt` was in the palette module, but #37 showed that consumers **always need all three
 * together** (rendering must know both the highlight target and the line position). Splitting them would
 * be a half separation where consumers import two files.
 *
 * §39 fixes that `a drop into an auto container = interpreted as an insertion index, not a position`,
 * and delegates the details to §6. §6 says `order = the children[] array index itself`, the decision is
 * a `comparison of sibling midpoints along the main axis` (§132), and the commit is `children.splice`,
 * **1 command**.
 *
 * Why it is separate from the palette policy (`nodeCreation.ts`): four unimplemented consumers (canvas
 * drag reparent §36-40, outline row DnD reparenting 03-ux §1.3 tab B, duplicate `Mod+D`, group `Mod+G`)
 * have nothing to do with the palette. Kept inside the palette module, those four would drag the
 * palette catalogue into their import graph.
 *
 * **Computed by observation, not by definition.** It does not recompute layout's placement constants
 * (gap, padding, header) but only looks at the midpoints of the already placed sibling rects. So it
 * does not depend on the `contentOffset` mirror (backlog #35), and follows in principle when layout
 * changes placement (only the numeric goldens need updating).
 */
import type { NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { ignoresChildPosition } from "@archflow/core";

/** One comparable sibling: `index` is its document position in the parent's `childIds`. */
interface Slot {
  index: number;
  rect: Rect;
}

/**
 * One row in which comparison happens: the main axis and the slots competing on it.
 *
 * For row/column all siblings form one row; for grid only **the row containing the drop point** does.
 * The index decision and the insertion line geometry must look at **the same row** to agree, so the row
 * is chosen once and both are computed from it.
 */
interface Lane {
  axis: "x" | "y";
  slots: readonly Slot[];
}

/**
 * Insertion line: a **segment** (no thickness). Thickness and colour are rendering concerns, not decided
 * here (#37).
 *
 * `axis: "x"` means the main axis is x, so it is drawn on screen as a **vertical bar** (stood at `pos`,
 * drawn down from `from` to `to`). `axis: "y"` is the opposite. All coordinates are flow absolute.
 */
export interface InsertionLine {
  axis: "x" | "y";
  /** Main axis position: the line stands here. */
  pos: number;
  /** Cross axis extent = bbox of the siblings in that row, so the line follows them under `align`. */
  from: number;
  to: number;
}

/**
 * Is the point **outside** the rectangle? The border counts as inside (`<`/`>`, so a point exactly on
 * an edge is inside).
 *
 * Two places use the same comparison: the candidate filter of `containerAt` (flow coordinates) and the
 * **dragleave guard** of Canvas (screen coordinates). The latter is needed because `dragleave` also
 * fires when entering a child element, so trusting it as is would make the preview flicker every time
 * you pass over a node card. The coordinate systems differ but the computation is the same, so it lives
 * in one place.
 */
export function isOutside(rect: Rect, point: Vec2): boolean {
  return point.x < rect.x || point.x > rect.x + rect.w || point.y < rect.y || point.y > rect.y + rect.h;
}

/**
 * The **innermost container** containing the drop point. `null` if none (create at top level).
 *
 * Among overlapping candidates, picks the one with the smallest area: in nested containers a descendant
 * is always smaller, so that is the "innermost".
 *
 * **Do not decide by `scene.isContainer`.** `resolve` sets that flag only when `children.length > 0`
 * (measured), so **an empty container just created from the palette looks like a leaf** → nothing can
 * be put into the container you made. Rendering an empty container as a card is right (with no children
 * there is nothing to wrap), but **the drop target test must be "did it declare a container"**. So it
 * looks for the `children` key in the document: once the first child goes in, it is a real container.
 *
 * **Collapsed containers are excluded.** Their children are not on screen, so a node created inside
 * would be invisible: creating in a visible ancestor (or at top level) is more predictable than
 * vanishing with no feedback. Hidden nodes (view projection) are excluded for the same reason.
 */
export function containerAt(
  scene: Scene | null,
  model: ResolvedModel | null,
  point: Vec2 | null,
  /**
   * Excludes this node and **all its descendants** from the candidates: 02-boxmodel §1 *"candidate search
   * excludes one's own subtree (blocks cycles at the root)"*. This is the only thing that stops canvas
   * reparenting from dropping into its own descendant. Palette creation (a new node) has no descendants,
   * so it does not pass this.
   */
  excludeSubtree?: NodeId,
): NodeId | null {
  if (scene === null || point === null) return null;
  // NaN guard: the boundary comparisons below are **all false** for NaN, so nothing `continue`s, every
  // container passes as a candidate and the smallest is picked (= a parent with no basis). The insertion
  // index would be laid on that parent, so cut it off here.
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const excluded = excludeSubtree === undefined ? null : subtreeOf(model, excludeSubtree);
  let best: NodeId | null = null;
  let bestArea = Infinity;
  for (const n of scene.nodes) {
    if (n.collapsed || n.hidden) continue;
    if (excluded?.has(n.id) === true) continue;
    if (!declaresChildren(model, n.id)) continue;
    if (isOutside(n.rect, point)) continue;
    const area = n.rect.w * n.rect.h;
    if (area < bestArea) {
      best = n.id;
      bestArea = area;
    }
  }
  return best;
}

/**
 * That node plus all descendants. `model.nodes` is in parents-first (topological) order [I10], so one
 * pass completes it: the same property `previewNodeDrag` uses to move descendants along.
 *
 * **Why exported**: cycle blocking is this function, but a consumer that uses no geometry (outline row
 * DnD) is outside the file. The other exports here all carry `Rect`/`point` in their contract and cannot
 * be used in a tree: this frees reusable pure logic that was trapped as private.
 */
export function subtreeOf(model: ResolvedModel | null, root: NodeId): ReadonlySet<NodeId> {
  const out = new Set<NodeId>([root]);
  if (model === null) return out;
  for (const rn of model.nodes.values()) {
    if (rn.parentId !== null && out.has(rn.parentId)) out.add(rn.id);
  }
  return out;
}

/**
 * Did the document **declare** this node as a container (true even with 0 children)?
 *
 * The only test of whether it can receive a drop: `scene.isContainer` is set only when there are
 * children, so judging by it would let nothing into a freshly made empty container (see the
 * `containerAt` comment above). Exported because outline rows must use the same test so results do not
 * differ from the canvas.
 */
export function declaresChildren(model: ResolvedModel | null, id: NodeId): boolean {
  return Array.isArray(model?.nodes.get(id)?.def.children);
}

/**
 * Everything needed for one drop preview: the **single entry point** of the rendering layer (#37).
 *
 * `parentId` is the inset highlight target (03-ux §1.3, "the drop target container gets a blue inset
 * highlight"), and `index`/`line` preview the insertion position under an auto parent (02-boxmodel
 * §132).
 *
 * - `index === null` = coordinate drop (top level or free parent) → no line, highlight only.
 * - `line === null` = no line to draw: an empty auto container (no sibling to compete with, so there is
 *   no "between") or unknown sibling geometry. `index` is still valid then, so the highlight gives the
 *   feedback.
 */
export interface DropPreview {
  parentId: NodeId | null;
  index: number | null;
  line: InsertionLine | null;
}

/**
 * Insertion index and line when the parent is **already decided** (#42 reorder mode).
 *
 * Unlike `dropPreviewAt`, it does not call `containerAt`: when reordering children within one parent,
 * the parent is fixed to the dragged node's current one, so **there is no risk at all of creating a
 * cycle by dropping into its own subtree** (that problem of 02-boxmodel §36 only arises in reparenting,
 * where the parent changes).
 *
 * Pass the dragged node as `exclude`. The returned `index` can go straight into `node.move`.
 */
export function insertionAt(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  parentId: NodeId | null;
  point: Vec2 | null;
  exclude?: NodeId;
}): { index: number; line: InsertionLine | null } | null {
  const r = resolveLane(args);
  if (r === null) return null;
  return { index: r.index, line: r.lane === null ? null : lineOf(r.lane, r.index) };
}

/** Escape threshold of §3.4: the centre must be this far past the current parent to count as "out". */
export const ESCAPE_MARGIN = 24;

/**
 * The drop target container: all the rules of 02-boxmodel §1 (#47).
 *
 * - **Excluding the own subtree** blocks cycles at the root (§1, "drop decision").
 * - **A parent lock (`lockParent`) suppresses reparenting** (§1): returns the current parent as is.
 *   The key is holding `Mod` (R25 reassignment): the decision is in one place, [[Canvas]]
 *   `noAssistFrom`.
 * - **Escape threshold** (§3.4): only when leaving for an ancestor (or the top level), the centre must
 *   be at least `ESCAPE_MARGIN` past the current parent boundary. Changing parents on a slight overflow
 *   is unpredictable. **No threshold applies to moves into a neighbouring container**: boundaries can
 *   touch, and a threshold would then make moving between adjacent containers impossible.
 *
 * The reference point is the `center` the caller gives: §1 specifies the **node centre**, not the cursor
 * ("where the box will go is visually obvious").
 */
export function dropTargetAt(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  /** The node being dragged. */
  nodeId: NodeId;
  /** Centre of that node (flow absolute). */
  center: Vec2;
  /**
   * **Locks the parent**: stays in the current parent wherever the cursor is (§1, "parent lock").
   *
   * It was once named `altKey` (R25 reassignment): the key moved to `Mod`, and a policy name pointing to
   * the old key would have to be changed here again at the next move. **A policy must not know keys.**
   */
  lockParent?: boolean;
}): NodeId | null {
  const { model, scene, nodeId, center, lockParent } = args;
  const cur = model?.nodes.get(nodeId)?.parentId ?? null;
  if (lockParent === true) return cur;
  const hit = containerAt(scene, model, center, nodeId);
  if (hit === cur || cur === null) return hit;
  if (!isAncestorOrRoot(model, cur, hit)) return hit; // A move into a neighbouring container: no threshold
  const r = scene?.nodes.find((n) => n.id === cur)?.rect;
  if (r === undefined) return hit;
  const out = Math.max(r.x - center.x, center.x - (r.x + r.w), r.y - center.y, center.y - (r.y + r.h));
  return out >= ESCAPE_MARGIN ? hit : cur;
}

/** Is `to` an ancestor of `from` or the top level (`null`)? Tells an escape from a sideways move. */
function isAncestorOrRoot(model: ResolvedModel | null, from: NodeId, to: NodeId | null): boolean {
  if (to === null) return true;
  for (let p = model?.nodes.get(from)?.parentId ?? null; p !== null; p = model?.nodes.get(p)?.parentId ?? null) {
    if (p === to) return true;
  }
  return false;
}

export function dropPreviewAt(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  point: Vec2 | null;
}): DropPreview {
  const { model, scene, point } = args;
  const parentId = containerAt(scene, model, point);
  const r = resolveLane({ model, scene, parentId, point });
  if (r === null) return { parentId, index: null, line: null };
  if (r.lane === null) return { parentId, index: r.index, line: null };
  return { parentId, index: r.index, line: lineOf(r.lane, r.index) };
}

/**
 * The insertion index into the parent's `children` that the drop point indicates.
 *
 * - `null` = **not interpreted as an index** → the caller uses the coordinate path (§1).
 *   Top level (`parentId === null`), `layout.mode` is `free` or unset, or the parent is not in the model.
 * - `number` = always an **integer** in `0 … childIds.length`. It is made by **counting** siblings, not
 *   by coordinate arithmetic, so negatives, fractions and NaN cannot arise structurally.
 *
 * Why this domain is a contract: the `index` of `node.add` agrees between core (memory) and io (source
 * text) only for `0 … len` and above `len`. **Negatives diverge**: measured, core inserts one before the
 * end with `splice(-1)` semantics while io appends, so doc↔source are saved out of step with 0
 * diagnostics (backlog #11).
 *
 * `point` and `SceneNode.rect` are both flow (world) absolute coordinates, so there is no conversion.
 *
 * > Note for future consumers: the `index` of `node.move` is relative to the list **after removal**
 * > (`packages/core/src/patch.ts` does remove → insert). Passing this function's return value as is when
 * > moving a child back within the same parent inserts it one position early. Either count without the
 * > dragged node or correct the return value. #34 (new creation) has no such problem, so there is no
 * > parameter: design it when a caller appears.
 */
export function autoInsertionIndex(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  /** The drop target container: the result of `containerAt`. */
  parentId: NodeId | null;
  /** Drop point (flow absolute). `null` if click creation could not get the viewport centre. */
  point: Vec2 | null;
}): number | null {
  return resolveLane(args)?.index ?? null;
}

/**
 * Shared computation returning the index together with **the row that produced it** (#34 + #37).
 *
 * Why both at once: the insertion line must look at **the same row** the index decision used. With slot
 * computation and row selection in two places, the same computation exists twice and one can be wrong:
 * backlog #35 was exactly that failure (`contentOffset` was in two places and one hard-coded the padding
 * default).
 *
 * `null` = not an index interpretation (coordinate drop). `lane === null` = the index is valid but there
 * is no sibling to compete with (empty container, unknown geometry) → no line to draw.
 */
function resolveLane(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  parentId: NodeId | null;
  point: Vec2 | null;
  exclude?: NodeId;
}): { index: number; lane: Lane | null } | null {
  const { model, scene, parentId, point, exclude } = args;
  if (parentId === null || model === null) return null;
  const parent = model.nodes.get(parentId);
  if (parent === undefined) return null;
  // `ignoresChildPosition` is used only here: the exclusive coordinate/index decision (§6 solution 4) must
  // use **the same predicate** as the planners and validate (W303). The axis is chosen by an explicit
  // branch on mode below.
  if (!ignoresChildPosition(parent.def.layout?.mode)) return null;

  // The SSOT for document order is `childIds`. Enumerating with `scene.nodes.filter(parentId)` silently
  // drops children without a rect and **shifts the document index**.
  // `exclude` is **removed** from the sibling list before counting. The result then matches the coordinate
  // system of the `node.move` index (= the post-removal list, confirmed by measurement), so no off-by-one
  // correction is needed: leaving the correction to callers gives a silent bug of "inserted one early only
  // when moving back within the same parent".
  const siblings = exclude === undefined ? parent.childIds : parent.childIds.filter((c) => c !== exclude);
  const n = siblings.length;
  if (n === 0) return { index: 0, lane: null }; // Empty auto container: the first child, with no "between" to draw
  if (point === null || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return { index: n, lane: null };
  if (scene === null) return { index: n, lane: null };

  const rectOf = new Map<NodeId, Rect>(scene.nodes.map((s) => [s.id, s.rect]));
  const slots: Slot[] = [];
  siblings.forEach((id, index) => {
    const rect = rectOf.get(id);
    // Hidden siblings are **included, not removed**. layout does not know ViewState, so a sibling hidden by
    // a view still occupies its slot and consumes a document index: counting only visible children would
    // shift the index. Only siblings with no rect at all (inside a document `collapsed` subtree) are skipped,
    // and the others keep their original document position in `index`: monotonicity holds even with partial
    // data.
    if (rect !== undefined && isFiniteRect(rect)) slots.push({ index, rect });
  });
  if (slots.length === 0) return { index: n, lane: null }; // No geometry to compare → append at the end (current behaviour)

  // The branch structure **mirrors** `placeManual`: it also filters row/column first and places all the
  // rest in `else` (grid). The schema limits mode to 4 values, so the difference is unreachable today, but
  // using another fallback such as append here would give a silent mismatch: "the engine lays out a grid
  // while the index points to the end". **If a mode is added, fix layout's else and this branch together.**
  const mode = parent.def.layout?.mode;
  const lane: Lane =
    mode === "row"
      ? { axis: "x", slots }
      : mode === "column"
        ? { axis: "y", slots }
        : { axis: "x", slots: gridRowAt(slots, point.y) };
  return { index: firstAfter(lane.slots, lane.axis === "x" ? point.x : point.y, lane.axis), lane };
}

/**
 * Index → insertion line segment (#37). It receives **the same row** as the index decision, so the two
 * cannot disagree.
 *
 * Main axis position: the leading edge of the first sibling if at the front, the trailing edge of the
 * last if at the back, and otherwise **the middle of the gap between those two siblings** (with gap 0 the
 * two edges touch and it is that very point).
 *
 * The cross axis extent is **the bbox of the siblings in that row**, not the parent content box. When
 * `align` moves the cross axis to center/end/stretch the line must follow the siblings, and in a grid it
 * must cover only that **row**, so it does not look like it goes into another.
 */
function lineOf(lane: Lane, index: number): InsertionLine {
  const { axis, slots } = lane;
  const lead = (r: Rect): number => (axis === "x" ? r.x : r.y);
  const trail = (r: Rect): number => (axis === "x" ? r.x + r.w : r.y + r.h);
  const crossLead = (r: Rect): number => (axis === "x" ? r.y : r.x);
  const crossTrail = (r: Rect): number => (axis === "x" ? r.y + r.h : r.x + r.w);

  const first = slots[0]!;
  const last = slots[slots.length - 1]!;
  let pos: number;
  if (index <= first.index) pos = lead(first.rect);
  else if (index > last.index) pos = trail(last.rect);
  else {
    // `index` is a **document** index, so it is not 1:1 with the slot index (siblings without a rect were
    // skipped). So the pair is found by value: the adjacent pair with `a.index < index <= b.index`.
    let a = first;
    let b = last;
    for (let i = 0; i < slots.length - 1; i++) {
      if (slots[i]!.index < index && index <= slots[i + 1]!.index) {
        a = slots[i]!;
        b = slots[i + 1]!;
        break;
      }
    }
    pos = (trail(a.rect) + lead(b.rect)) / 2;
  }

  let from = Infinity;
  let to = -Infinity;
  for (const s of slots) {
    from = Math.min(from, crossLead(s.rect));
    to = Math.max(to, crossTrail(s.rect));
  }
  return { axis, pos, from, to };
}

/**
 * Main axis midpoint comparison (§132): the document index of **the first sibling whose midpoint is
 * after** the drop point.
 *
 * Why a simple scan is enough: `placeManual` accumulates the main axis position only as `pos = 0` then
 * `pos += mainSize + gap`, so even with different child sizes **the midpoint sequence increases
 * monotonically with document order**. So the reverse direction (position → index) holds exactly by
 * counting, and `gap` need not be known (even at gap 0, each rect's midpoint is a boundary).
 *
 * Boundary rule: a drop point **exactly equal** to a midpoint goes **after that sibling** (`<` is false).
 * The cross axis is not looked at: `align: center/end/stretch` moves cross-axis centres, and a drop on
 * the header strip or padding must also be read from the main axis alone.
 */
function firstAfter(slots: readonly Slot[], p: number, axis: "x" | "y"): number {
  for (const s of slots) {
    const mid = axis === "x" ? s.rect.x + s.rect.w / 2 : s.rect.y + s.rect.h / 2;
    if (p < mid) return s.index;
  }
  return slots[slots.length - 1]!.index + 1;
}

/**
 * A grid is row-major, so **pick the row first, then compare x midpoints within it**.
 *
 * Children in one row have **exactly the same** absolute y: `placeManual` computes one `rowY` per row and
 * gives it to every cell in the row (cells are top-aligned), and grid does not read `align` at all.
 * So rows can be recovered by identical `rect.y`, with no need to recompute `cols` (unset, `cols` is
 * `ceil(sqrt(childCount))`, so it differs before and after insertion: observing is safer).
 * Document order is row-major, so a row is a **contiguous range** of `slots`.
 *
 * Row selection applies the main axis midpoint rule to rows: inside a row band it is that row, and **the
 * gap between rows splits at the midpoint** (`sep = (bottom of upper row + top of lower row) / 2`). The
 * band bottom follows the tallest cell in the row (cells are top-aligned, so a short cell's rect bottom
 * is above the band). Above the first row falls into the first row, below the last into the last.
 */
function gridRowAt(slots: readonly Slot[], y: number): readonly Slot[] {
  const rows: Slot[][] = [];
  for (const s of slots) {
    const last = rows[rows.length - 1];
    if (last !== undefined && last[0]!.rect.y === s.rect.y) last.push(s);
    else rows.push([s]);
  }
  for (let i = 0; i < rows.length - 1; i++) {
    const bottom = Math.max(...rows[i]!.map((s) => s.rect.y + s.rect.h));
    const sep = (bottom + rows[i + 1]![0]!.rect.y) / 2;
    if (y < sep) return rows[i]!;
  }
  return rows[rows.length - 1]!;
}

const isFiniteRect = (r: Rect): boolean =>
  Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h);
