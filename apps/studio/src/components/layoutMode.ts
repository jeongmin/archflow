/**
 * Conversion planner for free ↔ row/column/grid: 03-ux §4.3 (backlog #63).
 *
 * Same layer and same return shape as `alignment.ts`, `grouping.ts` and `deletion.ts`. Following
 * their precedent, coordinate conversion is **injected** (`toRelativeIn`, `contentOffsetOf`): the
 * store owns the #35 contract.
 *
 * ## This item was not a "new feature" but **a fix for a half-built one**
 *
 * The backlog listed a single entry point, a *"toolbar dropdown"*, but the `Layout` mode segment in
 * the inspector **was already writing the mode** (`NodeLayoutSection.pickMode`). And it edited the
 * document while **leaving out three** of the four §4.3 rules. Two defects confirmed by measurement:
 *
 * | Direction | Behavior before the fix | Measured |
 * |---|---|---|
 * | free→row | writes only `layout` and **does not remove** child `position` | on `app-server→row` the dead position of `nginx` remains, giving **W303** (`nodes/2/children/0/children/0/position`) |
 * | row→free | only removes `layout` | on `svcs→free`, **`wishlist` and `clips` move** ((408,1198)→(48,1302), (588,1198)→(228,1302)): the §4.3 requirement to *"freeze the currently rendered positions as free positions"* is not met |
 *
 * The §4.3 **order and gap rules** (row = ascending current x, gap = current average gap) were also
 * missing entirely. So this file owns the policy and both entry points (toolbar, inspector) share it,
 * following the precedent of `planReparent` feeding both canvas drag and outline DnD.
 *
 * ## Taking §4.3's "gap = current **average** gap" literally makes children overlap
 *
 * For every conversion target in the fixtures, the **average** main axis gap is negative. The cause
 * is the premise of the rule: with *"ascending x"*, adjacent pairs are real neighbors only in a
 * **single-line arrangement**. In a 2D arrangement (an ELK grid), nodes from different rows become
 * adjacent pairs and their gap is `-width` (the adjacent gaps of `cloud` are `[-764, 20, 20]`).
 * And `validate` **passes a negative gap with zero diagnostics**, so the drawing overlaps silently.
 *
 * So we collect **only the positive values and take the median** (`medianGap`). Measured in the
 * investigation: in a row-shaped group, the total error against the original is 480 for median 80,
 * 548 for average 46 and 1088 for the engine default 24. **The median is 2.3 times more accurate
 * than the default.** If there is no positive sample, the field is **omitted** and the default 24
 * applies (`options.ts`: `p?.gap ?? d.gap ?? 24`). As a result, an arrangement that is already a
 * single line inherits its own gap, so **the gap is preserved over a reverse-then-convert round
 * trip**.
 *
 * ## cols uses row clustering, but **√N for one-dimensional arrangements**
 *
 * §4.3 only says *"detect the current columns (±32px clustering) or round up √N"*, joining the two
 * with "or". Deciding which applies when is the actual design:
 *
 * | Arrangement | Detected | Used | Why |
 * |---|---|---|---|
 * | 2D (3+3+2) | widest row 3 | **3** (cluster) | reproduces the original drawing |
 * | 2D with partial row (4+1) | widest row 4 | **4** (cluster) | `ceil(5/2)=3` cannot reproduce it |
 * | one row (N items) | cols = N | **√N** (sqrt) | with cols=N it draws exactly like row, so **grid does nothing** |
 * | one column (N items) | cols = 1 | **√N** (sqrt) | cols=1 does nothing for the same reason |
 *
 * The last two are the point of this function: this repo has repeatedly blocked "a button that can
 * be pressed but does nothing". `defaultCols` (√N) in `NodeLayoutSection` does not look at child
 * positions, so it stays as it is.
 *
 * ## The order is not lexicographic but **line clusters + sorting within a line**
 *
 * A lexicographic `(y, x)` implementation flips the x order of two nodes that are visually in the
 * same row but differ by a few px in y (measured in the investigation: `db(y=118)` came before
 * `worker(y=132)` although `worker.x < db.x`). We group the main axis within ±32px into lines and
 * sort each line by the secondary axis, using the **same clusters** as grid column detection.
 *
 * Also, the order is set not by positions but by **the `children` array** (in managed layout the
 * array order is the screen order). So `node.move` ops must be emitted too; the rule text in §4.3
 * does not mention that op (measured: sending only `node.set layout` made `cloud` place `rds` third
 * instead of second).
 *
 * ## grid **must** write `cols`
 *
 * The engine draws with √N even without it (`layout.ts:159`), but **the schema marks it required**.
 * Measured: writing only `{mode: grid}` kills the scene on the next load with
 * `E101 nodes/2/layout/cols` + `E104 nodes/2/layout`.
 *
 * ## We do bake, though for a different reason than #58
 *
 * Alignment (#58) **writes new positions** into a free container, which changes the ELK input graph,
 * so baking was mandatory there. Conversion does not touch the target container's own position, so
 * measured **position drift is 0** (`app-server→row`: position Δ(0,0) outside the selection; the only
 * change is the **size** of `cloud`, 368×-104, which is normal propagation of auto size and is
 * **identical** with baking). We still include it because this repo has a **measured record** of an
 * ancestor size change altering the ELK input of that level and rearranging siblings (the table at
 * the top of `alignment.ts`: with child height 400→1200, a grandparent's sibling went
 * (0,104)→(360,0)). The fixtures just do not trigger that condition. Baking is lossless and
 * idempotent (same table), so the guarantee is cheap. The banner reports `bakedCount`.
 */
import { plural } from "@archflow/core";
import type { DocPatchOp, LayoutDef, LayoutMode, NodeDef, NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { bakeRectOf, bakeTargets } from "./bake.js";
import { inDocOrder, planGroup, type GroupRefusal } from "./grouping.js";
import { mergeInto } from "./inspectorEdits.js";
import { isAutoParent } from "./reparent.js";
import { nodeIdsOf, type SelectionTarget } from "../selectionVisibility.js";

/** Conversion target. `free` is the reverse (§4.3 "freeze rendered positions as free positions"). */
export type LayoutTarget = LayoutMode;

export type LayoutModeRefusalReason =
  | "nomodel"
  | "notcontainer"
  | "few"
  | "nochildren"
  | "collapsed"
  | "hidden"
  | "same"
  | "group";

export interface LayoutModeRefusal {
  ok: false;
  reason: LayoutModeRefusalReason;
  /** The sentence shown to the user as is (shared by tooltip and banner). */
  message: string;
}

export interface LayoutModePlan {
  ok: true;
  /** **One array**: bake, group creation, mode and positions must form a single undo entry (R35). */
  ops: DocPatchOp[];
  /** The converted container id. On the multi-selection path, the id of the **newly created** group. */
  containerId: NodeId;
  target: LayoutTarget;
  /** Whether this conversion created a new container (multi-selection). The UI may move the selection. */
  created: boolean;
  /** Number of rearranged children. */
  childCount: number;
  /** Number of child `position`s removed so they do not stay as dead positions (§4.3 bulk delete). */
  clearedPositions: number;
  /** Number of child positions frozen (> 0 only for the reverse conversion). */
  frozenPositions: number;
  /** Number of ancestor chain positions baked, for the same reason as alignment (#58). */
  bakedCount: number;
  /** The `gap` actually written. `null` = measured value was ≤ 0, so the engine default (24) applies. */
  gap: number | null;
  /** The number of columns used for grid, and its basis. */
  cols: { value: number; from: "cluster" | "sqrt" } | null;
}

const refuse = (reason: LayoutModeRefusalReason, message: string): LayoutModeRefusal => ({ ok: false, reason, message });

const MODE_LABEL: Record<LayoutMode, string> = { free: "free", row: "row", column: "column", grid: "grid" };

const rectOf = (scene: Scene | null, id: NodeId): Rect | undefined =>
  scene?.nodes.find((n) => n.id === id && !n.hidden)?.rect;

/** Is this node collapsed on screen? If so, child rects are not in the scene: no order or gap. */
const isCollapsed = (scene: Scene | null, id: NodeId): boolean =>
  scene?.nodes.find((n) => n.id === id)?.collapsed === true;

/** Effective mode in the document. A missing `layout` equals `mode: free` in the engine (`layout.ts:269`). */
export const modeOf = (def: NodeDef | undefined): LayoutMode => def?.layout?.mode ?? "free";

/**
 * Whether conversion is possible: **the enabled state of the toolbar and inspector buttons is
 * exactly this function**.
 *
 * One function decides both paths (§4.3:570):
 * - **one** node (a container) selected → switch only that container's mode
 * - **two or more** selected → group them with `planGroup` and apply the mode to the group
 */
export function layoutModeScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  target: LayoutTarget;
}): { ok: true; kind: "convert"; containerId: NodeId } | { ok: true; kind: "group" } | LayoutModeRefusal {
  const { model, scene, targets, target } = args;
  if (model === null) return refuse("nomodel", "No document yet");

  const ids = nodeIdsOf(targets);
  if (ids.length === 0) return refuse("few", "Select one container, or two or more items");

  // ── Multi-selection → group and convert. `groupScope` holds all the guards (the five from #59).
  if (ids.length > 1) {
    if (target === "free") {
      // A newly created group is already free. If you only want to group, `Mod+G` does that.
      return refuse("group", "To put several items in a free layout, use Group (Mod+G)");
    }
    return { ok: true, kind: "group" };
  }

  // ── Single selection → that node must be a container.
  const containerId = ids[0]!;
  const node = model.nodes.get(containerId);
  if (node === undefined) return refuse("nomodel", `No such node: ${containerId}`);
  if (!node.isContainer || node.childIds.length === 0) {
    // Writing `layout` on a leaf is W304 (no effect). It does fire when measured (`validate.ts:217`).
    return refuse("nochildren", "Only a container with children can change its layout");
  }
  const current = modeOf(node.def);
  if (current === target) {
    // **No phantom history.** Picking the same value again must emit no op. This session had exactly
    // that defect with `fromSide: auto` (dirty + one undo entry + redo stack lost).
    return refuse("same", `The layout is already ${MODE_LABEL[target]}`);
  }
  // A collapsed container has no child rects in the scene (§5.2 preset card), so order, gap and
  // freeze positions cannot be read. Alignment rejects it for the same reason (`alignment.ts`
  // `USES_EXTENT`).
  if (isCollapsed(scene, containerId)) {
    return refuse("collapsed", "A collapsed container cannot change its layout; expand it and try again");
  }
  // A reason **separate** from collapse: if a child is hidden individually with `H` (§5.6) or left out
  // of the view projection, its position cannot be read. The fix differs (expand vs. unhide), so the
  // reasons are split. With the same reason the two guards would mask each other and the mutant sweep
  // would not detect removal of the first guard (measured m10).
  if (node.childIds.some((id) => rectOf(scene, id) === undefined)) {
    return refuse("hidden", "The layout cannot be changed because the children are not on screen; unhide them first");
  }
  return { ok: true, kind: "convert", containerId };
}

/** Tolerance for "visually the same line". §4.3's value for grid columns is also used for order. */
const CLUSTER_TOLERANCE = 32;

/**
 * Main axis values within ±32px form one bundle: the chain of sorted values is cut into groups.
 *
 * **This compares neighbors, so chaining is allowed**: in `[0, 30, 60]`, both 0-30 and 30-60 are
 * within 32, so they form one bundle. That is intended: to a person it also looks like one
 * continuous line, and what we want here is "row detection", not a cluster diameter guarantee.
 */
function clusterBy(ids: readonly NodeId[], value: (id: NodeId) => number): NodeId[][] {
  const sorted = [...ids].sort((a, b) => value(a) - value(b));
  const out: NodeId[][] = [];
  for (const id of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && Math.abs(value(id) - value(last[last.length - 1]!)) <= CLUSTER_TOLERANCE) last.push(id);
    else out.push([id]);
  }
  return out;
}

/**
 * The §4.3 child **order**: ascending, keyed primarily on x for row and on y for column and grid.
 *
 * **A strict lexicographic sort is wrong.** Implementing the rule as lexicographic `(y, x)` flips the
 * x order of two nodes that are visually in the same row but differ by a few px in y (measured in the
 * investigation: `db(y=118)` came before `worker(y=132)` although `worker.x < db.x`, the opposite of
 * reading order). So we **group the main axis within ±32px into lines and sort each line by the
 * secondary axis**. This is the reading order §4.3 meant by *"y→x order"*, and it uses the **same
 * clusters** as grid column detection, so the two cannot disagree.
 */
function orderChildren(ids: readonly NodeId[], rects: Map<NodeId, Rect>, target: LayoutTarget): NodeId[] {
  const main = (id: NodeId): number => (target === "row" ? rects.get(id)!.x : rects.get(id)!.y);
  const cross = (id: NodeId): number => (target === "row" ? rects.get(id)!.y : rects.get(id)!.x);
  return clusterBy(ids, main).flatMap((line) => [...line].sort((a, b) => cross(a) - cross(b)));
}

/**
 * Adjacent gap on the main axis: **median of the positive values only**. `null` = no usable sample
 * (the engine default 24 applies).
 *
 * Measurement is why it is the median and not the average. In a 2D arrangement some adjacent pairs
 * span different lines, giving `-width` and dragging the average down. Measured in the
 * investigation: in a row-shaped group, the total error against the original was 480 for median 80,
 * 548 for average 46 and 1088 for the engine default 24 (**the median is 2.3 times more accurate
 * than the default**). Using negative values as they are overlaps children, yet `validate` passes
 * them with zero diagnostics, so they are filtered out.
 */
function medianGap(ordered: readonly NodeId[], rects: Map<NodeId, Rect>, horiz: boolean): number | null {
  const gaps: number[] = [];
  for (let i = 1; i < ordered.length; i++) {
    const prev = rects.get(ordered[i - 1]!)!;
    const cur = rects.get(ordered[i]!)!;
    const g = horiz ? cur.x - (prev.x + prev.w) : cur.y - (prev.y + prev.h);
    if (g > 0) gaps.push(g);
  }
  if (gaps.length === 0) return null;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  return Math.round(gaps.length % 2 === 1 ? gaps[mid]! : (gaps[mid - 1]! + gaps[mid]!) / 2);
}

/**
 * Number of grid columns: §4.3 *"detect the current columns (±32px clustering) or round up √N"*.
 *
 * **Count rows to recover columns**: group y within ±32px to get the rows, then
 * `cols = element count of the widest row`. It is the **widest row** and not `ceil(N / rows)` because
 * the two diverge when the last row is partial (with 8 items as 3+3+2, the widest is 3, which is
 * right, and `ceil(8/3)=3` agrees; but with 5 items as 4+1 the widest is 4 while `ceil(5/2)=3`
 * cannot reproduce the original drawing).
 *
 * **A one-dimensional arrangement counts as a detection failure**: with one row, or one column (the
 * widest row has 1 item), the detected value reproduces the current drawing, so choosing `Grid`
 * **does not change the screen**. This repo has repeatedly blocked "a button that can be pressed but
 * does nothing" (the managed guard in `alignScope`, the §8.1 resize handles). The user chose grid on
 * purpose, so in that case √N builds an actual grid.
 */
export function detectCols(ids: readonly NodeId[], rects: Map<NodeId, Rect>): { value: number; from: "cluster" | "sqrt" } {
  const sqrt = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, ids.length))));
  const rows = clusterBy(ids, (id) => rects.get(id)!.y);
  const widest = Math.max(...rows.map((r) => r.length));
  if (ids.length > 1 && (rows.length === 1 || widest === 1)) return { value: sqrt, from: "sqrt" };
  return { value: Math.max(1, widest), from: "cluster" };
}

/**
 * The conversion plan.
 *
 * With two or more `targets`, **group them first** (§4.3:570): the `planGroup` ops go in front and
 * the mode follows.
 *
 * On that path `planGroup` writes `position` for every member (keeping the children's absolute
 * positions is the group invariant). Under managed layout those are dead fields, so they are
 * **removed right away in the same batch**; otherwise W303 fires once per member (measured in the
 * investigation: 8 warnings for 8 children). Not adding a "do not write positions" flag to
 * `planGroup` is intentional: it avoids blurring that function's contract (*keep children's absolute
 * positions*), and the doubled ops cancel out inside one undo entry, leaving no trace in the document.
 */
export function planLayoutMode(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  target: LayoutTarget;
  /** Node ids the source can edit (store `writableNodes`): prevents bake from touching alias items and
   * cancelling the whole batch (#57). See the comment on `bakeTargets`. */
  writable: ReadonlySet<NodeId>;
  /** Label of the new group (passed to `planGroup` on the multi-selection path). */
  label?: string;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
  contentOffsetOf(def: Readonly<NodeDef>): Vec2;
}): LayoutModePlan | LayoutModeRefusal | GroupRefusal {
  const { model, scene, targets, target, label, toRelativeIn, contentOffsetOf, writable } = args;
  const scope = layoutModeScope({ model, scene, targets, target });
  if (!scope.ok) return scope;
  const m = model!;

  // ── Path 2: multi-selection → group and give the group the mode.
  if (scope.kind === "group") {
    const group = planGroup({ model, scene, targets, writable, ...(label === undefined ? {} : { label }), toRelativeIn, contentOffsetOf });
    if (!group.ok) return group;
    const ids = nodeIdsOf(targets).filter((id) => rectOf(scene, id) !== undefined);
    const rects = new Map<NodeId, Rect>(ids.map((id) => [id, rectOf(scene, id)!]));
    const ordered = orderChildren(ids, rects, target);
    const shape = layoutFor(target, ordered, rects);
    return {
      ok: true,
      containerId: group.containerId,
      target,
      created: true,
      childCount: ordered.length,
      // `planGroup` writes `position` for each child. Those are dead fields under managed layout, so
      // remove them again.
      clearedPositions: ordered.length,
      frozenPositions: 0,
      bakedCount: group.bakedCount,
      gap: shape.gap,
      cols: shape.cols,
      ops: [
        ...group.ops,
        { op: "node.set", id: group.containerId, field: "layout", value: shape.layout },
        // **Order matters**: position removal comes **after** writing `layout`. The other way round, the
        // intermediate state is "children without positions in a free container", which makes the document
        // run ELK once more for nothing.
        ...ordered.map((id): DocPatchOp => ({ op: "node.set", id, field: "position", value: undefined })),
        /**
         * **Restores the `planGroup` order to the §4.3 order.** That function inserts with `inDocOrder` to
         * keep round-trip bytes (see its comment), but under managed layout the array order is the screen
         * order, so leaving it **flips left and right**. Measured in a real browser: grouping `rds` (x=295)
         * + `encoder-host` (x=383) as a row placed them in document order (encoder-host, rds), giving
         * `encoder-host` (x=295) and `rds` (x=399). Unit tests passed because they only checked `created`, the
         * child count and W303.
         */
        ...reorderOps(inDocOrder(m, ids), group.containerId, ordered),
      ],
    };
  }

  // ── Path 1: switch the mode of a single container.
  const containerId = scope.containerId;
  const node = m.nodes.get(containerId)!;
  const parentId = node.parentId;
  const rects = new Map<NodeId, Rect>(node.childIds.map((id) => [id, rectOf(scene, id)!]));

  /**
   * Bakes the ancestor chain for the same reason as alignment (last section of the header comment).
   *
   * **The target container itself must not be excluded.** A first version copied `planAlign` with
   * "exclude the selection" and broke the drawing (measured: on `svcs→free`, `svcs` was pushed 240px to
   * the left and `cloud` and `app-server` became 240px narrower). The reason is the opposite of
   * alignment: alignment **immediately writes new positions** to the selection, so excluding it is
   * right, but conversion **does not touch** the target's position. If the target is ELK-placed with no
   * position, baking the siblings changes its input graph and **the target itself moves**. So the
   * target is baked too.
   *
   * `bakeTargets` only walks **upward** from `parentId` (`levelsUpFrom`), so it never returns the
   * target's children: no clash with the positions removed or frozen below.
   */
  const baked = bakeTargets(m, scene, parentId, writable);
  const bakeOps: DocPatchOp[] = baked.map((id) => {
    const r = bakeRectOf(scene, id)!;
    const level = m.nodes.get(id)?.parentId ?? null;
    return { op: "node.set", id, field: "position", value: toRelativeIn(level, { x: r.x, y: r.y }) };
  });

  // ── Reverse conversion (→ free): **freeze** the current rendered positions (§4.3:571).
  if (target === "free") {
    const containerRect = rectOf(scene, containerId);
    const offset = contentOffsetOf(node.def);
    const freeze: DocPatchOp[] = node.childIds.map((id) => {
      const r = rects.get(id)!;
      // Absolute → relative to this container's content box. `toRelativeIn` uses the **model's** parent,
      // which gives the same result here, but using `contentOffsetOf` directly states the intent better
      // (hardcoding the header 44 is off by a measured 44px: the defect #35 fixed).
      const base = containerRect ?? { x: 0, y: 0 };
      return {
        op: "node.set",
        id,
        field: "position",
        value: { x: Math.round(r.x - (base.x + offset.x)), y: Math.round(r.y - (base.y + offset.y)) },
      };
    });
    return {
      ok: true,
      containerId,
      target,
      created: false,
      childCount: node.childIds.length,
      clearedPositions: 0,
      frozenPositions: freeze.length,
      bakedCount: bakeOps.length,
      gap: null,
      cols: null,
      /**
       * **Removes only the `mode` key: `layout` must not be deleted as a whole.**
       *
       * `NodeLayoutSection.pickMode` deleted it as a whole (its comment said "gap and padding would remain
       * meaninglessly"), and that was wrong. `padding` affects the content box regardless of mode, and
       * `gap` is also used as ELK spacing in free. Measured in the investigation
       * (`layout: {mode: row, gap: 20, padding: 40}`, 3 children):
       *
       * | Method | Child movement | Undo bytes |
       * |---|---|---|
       * | delete all of `layout` | **Δ(-24,-24)** each + container Δwh(-48,-48) | mismatch (`layout` moves after `tags`), stays dirty |
       * | **remove only `mode`** | **none** | **identical**, not dirty |
       *
       * `mergeInto` yields `undefined` when no key remains, so for a mode-only case like
       * `layout: {mode: row}` the whole key disappears naturally: one line covers both cases.
       */
      ops: [
        ...bakeOps,
        { op: "node.set", id: containerId, field: "layout", value: mergeInto(node.def.layout, { mode: undefined }) },
        ...freeze,
      ],
    };
  }

  // ── Forward conversion (→ row/column/grid).
  const ordered = orderChildren(node.childIds, rects, target);
  const shape = layoutFor(target, ordered, rects, node.def.layout);
  // Remove only dead positions: a delete op on a missing field is phantom history.
  const clear: DocPatchOp[] = ordered
    .filter((id) => m.nodes.get(id)?.def.position != null)
    .map((id) => ({ op: "node.set", id, field: "position", value: undefined }));

  return {
    ok: true,
    containerId,
    target,
    created: false,
    childCount: ordered.length,
    clearedPositions: clear.length,
    frozenPositions: 0,
    bakedCount: bakeOps.length,
    gap: shape.gap,
    cols: shape.cols,
    ops: [
      ...bakeOps,
      { op: "node.set", id: containerId, field: "layout", value: shape.layout },
      ...clear,
      // **Reflect the child order in the document** (§4.3:571 *"children order follows current ascending
      // x"*). In managed layout the array order is the screen order, so without this op the result would
      // be unrelated to the left/right or top/bottom order the user saw. If the order already matches,
      // no op is emitted (`reorderOps` below).
      ...reorderOps(m.nodes.get(containerId)?.childIds ?? [], containerId, ordered),
    ],
  };
}

/** `layout` value for the target mode and its basis (gap, cols). Other `layout` keys are kept. */
function layoutFor(
  target: LayoutTarget,
  ordered: readonly NodeId[],
  rects: Map<NodeId, Rect>,
  current?: LayoutDef,
): { layout: LayoutDef; gap: number | null; cols: { value: number; from: "cluster" | "sqrt" } | null } {
  const gap = medianGap(ordered, rects, target === "row");
  const cols = target === "grid" ? detectCols(ordered, rects) : null;
  const layout = mergeInto(current, {
    mode: target,
    // Write gap **only when the measured value is usable**. If the document already has a gap, respect
    // it (P6).
    ...(current?.gap === undefined && gap !== null ? { gap } : null),
    // cols left on row/column is a dead field: `undefined` means key deletion in `mergeInto`.
    cols: cols?.value,
  })!;
  return { layout, gap: current?.gap === undefined ? gap : null, cols };
}

/**
 * The `node.move` ops that turn the `current` array into `ordered`; empty if already in that order.
 *
 * The `node.move` ops are **not emitted in reverse document order**. Each op applies to the array as
 * it is at that moment, so filling target positions from the front is safe: even if later elements
 * shift, the next op works with the indices of that moment.
 *
 * `current` is **taken as an argument**: on the group path the container is not in the document yet,
 * so the model cannot be asked, and the order `planGroup` will insert (`inDocOrder`) must be known
 * in advance.
 */
function reorderOps(current: readonly NodeId[], containerId: NodeId, ordered: readonly NodeId[]): DocPatchOp[] {
  if (current.length === ordered.length && current.every((id, i) => id === ordered[i])) return [];
  const ops: DocPatchOp[] = [];
  const working = [...current];
  ordered.forEach((id, want) => {
    const at = working.indexOf(id);
    if (at === want || at < 0) return;
    working.splice(at, 1);
    working.splice(want, 0, id);
    ops.push({ op: "node.move", id, parentId: containerId, index: want });
  });
  return ops;
}

/** One-sentence result for the banner (same convention as `describeAlign` and `describeGroup`). */
export function describeLayoutMode(plan: LayoutModePlan): string {
  const head = plan.created
    ? `Grouped ${plural(plan.childCount, "item")} into a ${MODE_LABEL[plan.target]} layout`
    : `Changed the layout to ${MODE_LABEL[plan.target]} (${plural(plan.childCount, "child", "children")})`;
  const parts: string[] = [];
  if (plan.gap !== null) parts.push(`gap ${plan.gap}`);
  if (plan.cols !== null) parts.push(`${plural(plan.cols.value, "column")}`);
  if (plan.frozenPositions > 0) parts.push(`froze ${plural(plan.frozenPositions, "position")}`);
  if (plan.clearedPositions > 0) parts.push(`removed ${plural(plan.clearedPositions, "unused position")}`);
  if (plan.bakedCount > 0) parts.push(`${plural(plan.bakedCount, "position")} fixed in the document`);
  const tail = parts.length > 0 ? ` · ${parts.join(" · ")}` : "";
  return `${head}${tail} · Mod+Z to undo`;
}
