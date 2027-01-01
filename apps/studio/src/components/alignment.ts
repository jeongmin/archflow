/**
 * Align and distribute planner: 03-ux §4.2 (backlog #58).
 *
 * Same layer and same return shape as `planNodeDeletion`, `planReparent` and `planEdgeCreation`.
 * Coordinate conversion is **injected**, following `planReparent` (`toRelativeIn`): the store owns
 * the #35 contract.
 *
 * ## Half of this file is not alignment but **bake**
 *
 * Alignment means writing `position` to the selection, but in this document model **writing a position
 * is itself dangerous**: a free container passes only its **unpositioned** children to ELK
 * (`layout.ts` `placeFree`) and seeds positioned siblings as obstacles. So pinning one sibling
 * changes the ELK input graph and **rearranges all the rest**. Measured: baking one of the four
 * siblings in `cloud` **exactly where it already is** moves the unselected `live-captions` by
 * `(-392, +792)px`. Even an alignment that changes no coordinate by 1px breaks the picture.
 *
 * The fix is to **bake all related nodes before aligning**, and the scope of that is the easiest part
 * of this file to get wrong. One parent level is not enough: auto size propagates upward and changes
 * the ELK input of ancestor levels (measured: raising a child height 400→1200 moves a grandparent's
 * sibling `(0,104)`→`(360,0)`). Measured per scope:
 *
 * | Bake scope | Displacement outside the selection |
 * |---|---|
 * | none | `app-server (604,-388)` + all its descendants |
 * | only the parent's free siblings | **still** `app-server (604,-388)` |
 * | + the parent itself | `live-captions (0, 2808)` |
 * | **+ all free siblings at every ancestor level** | **(none)** |
 *
 * Bake itself is lossless and idempotent (0 moves · 0 diagnostics · 0 source round-trip changes · 0
 * over 3 repeats).
 *
 * ## One cost, stated honestly
 *
 * Alignment turns that group and its ancestor chain into **permanent pins**, losing the AABB
 * auto-avoidance of `placeFree`. It has the same nature as §4.3 *"reverse conversion (row→free):
 * freeze the currently rendered positions as free positions"*, and the only alternative is not
 * shipping alignment, so it is accepted. The UI announces it in a banner instead.
 */
import { plural } from "@archflow/core";
import type { DocPatchOp, NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { bakeRectOf, bakeTargets } from "./bake.js";
import { isAutoParent } from "./reparent.js";
import { nodeIdsOf, type SelectionTarget } from "../selectionVisibility.js";

export type AlignOp =
  | "left" | "hcenter" | "right"
  | "top" | "vcenter" | "bottom"
  | "distributeH" | "distributeV";

/** Does the axis use right/bottom/center? A collapsed node's `w`/`h` is preset, so it matters then. */
const USES_EXTENT: Record<AlignOp, boolean> = {
  left: false, top: false,
  hcenter: true, right: true, vcenter: true, bottom: true,
  distributeH: true, distributeV: true,
};

export type AlignRefusalReason = "few" | "mixed-parent" | "managed" | "collapsed" | "degenerate" | "nomodel";

export interface AlignRefusal {
  ok: false;
  reason: AlignRefusalReason;
  /** The sentence shown to the user as is (shared by tooltip and banner). */
  message: string;
}

export interface AlignPlan {
  ok: true;
  /** **One array**: bake and align must be grouped into one undo entry. */
  ops: DocPatchOp[];
  /** Nodes newly fixed by position in the document due to alignment (excl. selection). If not 0, the UI says so. */
  bakedCount: number;
  /** Number of selected nodes actually moved. */
  movedCount: number;
  /** Pairs of **fully overlapping** nodes after alignment: it matches only one axis, so this happens. */
  overlapPairs: number;
  /** Axis that resolves the overlap (#64), perpendicular to the alignment axis. `null` if no overlap. */
  remedy: SpacingAxis | null;
}

const refuse = (reason: AlignRefusalReason, message: string): AlignRefusal => ({ ok: false, reason, message });

/** Only the alignable nodes from the selection; edges are ignored (same rule as `MultiSelectFrame`). */
export function alignTargets(targets: readonly SelectionTarget[]): NodeId[] {
  return nodeIdsOf(targets);
}

const rectOf = (scene: Scene | null, id: NodeId): Rect | undefined =>
  scene?.nodes.find((n) => n.id === id && !n.hidden)?.rect;

const isCollapsed = (scene: Scene | null, id: NodeId): boolean =>
  scene?.nodes.find((n) => n.id === id)?.collapsed === true;

/**
 * Can this action be applied to this selection? This function is the toolbar button's enabled check.
 *
 * The rejection message uses **the spec's wording** (§4.2:520 *"Only items in the same container can
 * be aligned"*).
 */
/**
 * Guard shared by **all** placement tools that write positions: align/distribute (#58) and even
 * spacing (#62).
 *
 * Extracted from `alignScope`. All three are the same kind of thing, writing `position` into a free
 * container, so their rejection conditions must match: with two copies only one gets fixed and
 * "buttons that do nothing" come back.
 */
function coordScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  /** Does the action use `w`/`h`? That decides whether collapsed is rejected. */
  usesExtent: boolean;
  /** Action name in the rejection message (uses the spec's wording). */
  verb: string;
}): { ok: true; ids: NodeId[]; parentId: NodeId | null } | AlignRefusal {
  const { model, scene, targets, usesExtent, verb } = args;
  if (model === null) return refuse("nomodel", "No document yet");

  const ids = alignTargets(targets).filter((id) => rectOf(scene, id) !== undefined);
  if (ids.length < 2) return refuse("few", "Select two or more");

  const parents = new Set(ids.map((id) => model.nodes.get(id)?.parentId ?? null));
  if (parents.size > 1) return refuse("mixed-parent", `Only items in the same container can be ${verb}`);
  const parentId = [...parents][0] ?? null;

  // A row/column/grid parent **ignores** child positions (W303). Without blocking, dispatch succeeds
  // and `position` is written to the source while the screen stays the same: only dirty and an undo
  // entry remain, a "button that does nothing", and dead fields pile up in the document (measured).
  if (isAutoParent(model, parentId)) {
    const mode = model.nodes.get(parentId)?.def.layout?.mode ?? "auto";
    return refuse("managed", `In a ${mode} layout the array order decides placement; positions are ignored`);
  }

  // A collapsed container's rect is accurate only in x and y; **w and h are the preset shrunken card**
  // (R15/§5.2). Actions that use them (right, bottom, center, distribute, spacing) go off the moment it
  // is expanded (measured: right edge 32px). Left and top align look only at x and y.
  if (usesExtent && ids.some((id) => isCollapsed(scene, id))) {
    return refuse("collapsed", `Items cannot be ${verb} while a container is collapsed; its card is smaller, so they would be off once expanded`);
  }

  return { ok: true, ids, parentId };
}

export function alignScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  op: AlignOp;
}): { ok: true; ids: NodeId[]; parentId: NodeId | null } | AlignRefusal {
  const { model, scene, targets, op } = args;
  const common = coordScope({ model, scene, targets, usesExtent: USES_EXTENT[op], verb: "aligned" });
  if (!common.ok) return common;
  const { ids } = common;

  if (op === "distributeH" || op === "distributeV") {
    if (ids.length < 3) return refuse("few", "Select three or more to distribute");
    const rects = ids.map((id) => rectOf(scene, id)!);
    const horiz = op === "distributeH";
    const span = horiz
      ? Math.max(...rects.map((r) => r.x + r.w)) - Math.min(...rects.map((r) => r.x))
      : Math.max(...rects.map((r) => r.y + r.h)) - Math.min(...rects.map((r) => r.y));
    const total = rects.reduce((s, r) => s + (horiz ? r.w : r.h), 0);
    if ((span - total) / (rects.length - 1) < 0) {
      // Pushing items into overlap **reverses the order** (measured). `Even spacing` (§4.2), which the spec
      // designates as the remedy for this case, was implemented by #62, so send users there: it enlarges
      // the bbox to avoid overlap.
      return refuse("degenerate", "The items are wider in total than the selected range, so they cannot be distributed evenly. Use `Spacing ▾` in the toolbar");
    }
  }

  return common;
}

/** Target absolute position (top left) after alignment. Changes one axis and leaves the other. */
function targetOrigin(op: AlignOp, r: Rect, box: { l: number; t: number; rgt: number; btm: number }): Vec2 {
  switch (op) {
    case "left": return { x: box.l, y: r.y };
    case "right": return { x: box.rgt - r.w, y: r.y };
    case "hcenter": return { x: (box.l + box.rgt) / 2 - r.w / 2, y: r.y };
    case "top": return { x: r.x, y: box.t };
    case "bottom": return { x: r.x, y: box.btm - r.h };
    case "vcenter": return { x: r.x, y: (box.t + box.btm) / 2 - r.h / 2 };
    default: return { x: r.x, y: r.y }; // Distribution is handled separately below
  }
}

/**
 * Distribution targets: both ends fixed, the middle evenly spaced (§4.2).
 *
 * **No cumulative rounding.** Accumulate exactly and round each item independently: accumulating the
 * rounded values pushes the right end by 2px with 7 elements (measured: independent 1000 / cumulative
 * 998). Both ends are exactly in place by definition.
 */
function distributeOrigins(ids: readonly NodeId[], rects: ReadonlyMap<NodeId, Rect>, horiz: boolean): Map<NodeId, Vec2> {
  const sorted = [...ids].sort((a, b) => (horiz ? rects.get(a)!.x - rects.get(b)!.x : rects.get(a)!.y - rects.get(b)!.y));
  const list = sorted.map((id) => rects.get(id)!);
  const start = horiz ? Math.min(...list.map((r) => r.x)) : Math.min(...list.map((r) => r.y));
  const end = horiz ? Math.max(...list.map((r) => r.x + r.w)) : Math.max(...list.map((r) => r.y + r.h));
  const total = list.reduce((s, r) => s + (horiz ? r.w : r.h), 0);
  const gap = (end - start - total) / (list.length - 1);

  const out = new Map<NodeId, Vec2>();
  let cursor = start;
  for (const id of sorted) {
    const r = rects.get(id)!;
    out.set(id, horiz ? { x: cursor, y: r.y } : { x: r.x, y: cursor });
    cursor += (horiz ? r.w : r.h) + gap;
  }
  return out;
}

/** Do two rectangles overlap (touching boundaries excluded)? */
const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export interface OverlapForecast {
  /** Number of pairs that will overlap after this alignment. */
  pairs: number;
  /** Total number of pairs, for stating scale as in "21/28". */
  total: number;
  /** Axis that resolves the overlap (**perpendicular** to the alignment axis). `null` if no overlap. */
  remedy: SpacingAxis | null;
}

/**
 * How many pairs this alignment will overlap, **before the press** (backlog #64).
 *
 * Overlap is a **normal result** of alignment: it matches only one axis, so if the other stays, the
 * elements pile up in a line. #58 went only as far as counting it in an after-the-fact banner, so the
 * user learned what had happened **only after pressing**.
 *
 * Measurements decided the design (8 top-level nodes of the minimal fixture, 240px apart in x, nearly
 * equal in y):
 * - `left align` → **21/28 pairs** overlap (the spread axis was collapsed)
 * - `top align` → **1/28 pairs** (an already-equal axis was collapsed, costing nothing)
 *
 * So disaster and harmless **split within the same button group**, and the split can be computed
 * before pressing. That is why it is a **tooltip forecast**, not a diagnostic (W3xx). There are two
 * reasons it is not a diagnostic:
 * 1. **It is structurally impossible**: overlap is post-layout geometry, but `layout` and `scene` have
 *    no channel to emit diagnostics (checked: 0 `Diagnostic` references), and `validate` sees only the
 *    document (`ResolvedNode` has no size).
 * 2. **It is noise**: one alignment pouring out 21 entries would make the diagnostics panel useless.
 *
 * The remedy **already exists**: `Even spacing` (#62) perpendicular to the alignment axis. Measured:
 * after left align overlaps 21 pairs, applying vertical even spacing gives **0 pairs** and tidies them
 * into one column at x=0. So `remedy` provides that axis too.
 */
export function forecastOverlap(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  op: AlignOp;
}): OverlapForecast {
  const { model, scene, targets, op } = args;
  const scope = alignScope({ model, scene, targets, op });
  if (!scope.ok) return { pairs: 0, total: 0, remedy: null };
  const { ids } = scope;

  const rects = new Map<NodeId, Rect>(ids.map((id) => [id, rectOf(scene, id)!]));
  const after = alignedRects(ids, rects, op);
  let pairs = 0;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      if (overlaps(after.get(ids[i]!)!, after.get(ids[j]!)!)) pairs += 1;
    }
  }
  // Resolve **perpendicular** to the alignment axis: horizontal alignment (left/hcenter/right)
  // collapses x, so spread vertically.
  const remedy: SpacingAxis | null = pairs === 0 ? null : isHorizontalOp(op) ? "v" : "h";
  return { pairs, total: (ids.length * (ids.length - 1)) / 2, remedy };
}

/** Does the op touch the horizontal axis? Used to pick the `remedy` axis. */
const isHorizontalOp = (op: AlignOp): boolean =>
  op === "left" || op === "hcenter" || op === "right" || op === "distributeH";

/**
 * Absolute rects after alignment: `planAlign` and `forecastOverlap` must use **the same computation**.
 *
 * With two copies, the number the tooltip forecasts and the number the banner reports would diverge,
 * which reads as "the warning lies".
 */
function alignedRects(
  ids: readonly NodeId[],
  rects: ReadonlyMap<NodeId, Rect>,
  op: AlignOp,
): Map<NodeId, Rect> {
  const all = [...rects.values()];
  const box = {
    l: Math.min(...all.map((r) => r.x)),
    t: Math.min(...all.map((r) => r.y)),
    rgt: Math.max(...all.map((r) => r.x + r.w)),
    btm: Math.max(...all.map((r) => r.y + r.h)),
  };
  const wanted =
    op === "distributeH" || op === "distributeV"
      ? distributeOrigins(ids, rects, op === "distributeH")
      : new Map(ids.map((id) => [id, targetOrigin(op, rects.get(id)!, box)]));
  return new Map(
    ids.map((id) => {
      const r = rects.get(id)!;
      const w = wanted.get(id)!;
      return [id, { x: w.x, y: w.y, w: r.w, h: r.h }];
    }),
  );
}

/** One forecast sentence, used by the tooltip. `null` if no overlap (nothing is added to the tooltip). */
export function describeForecast(f: OverlapForecast): string | null {
  if (f.pairs === 0 || f.remedy === null) return null;
  const axis = f.remedy === "v" ? "vertical" : "horizontal";
  return `⚠ Aligning this way overlaps ${f.pairs} of ${f.total} pairs; afterwards, fix it with even ${axis} spacing in \`Spacing ▾\``;
}

export function planAlign(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  op: AlignOp;
  /** Node ids the source can edit (store `writableNodes`): prevents bake from touching alias items and
   * cancelling the whole batch (#57). See the comment on `bakeTargets`. */
  writable: ReadonlySet<NodeId>;
  /** Absolute (world) coordinates → relative to the parent's content box. The store owns this (#35). */
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): AlignPlan | AlignRefusal {
  const { model, scene, targets, op, toRelativeIn, writable } = args;
  const scope = alignScope({ model, scene, targets, op });
  if (!scope.ok) return scope;
  const { ids, parentId } = scope;
  const m = model!;

  const rects = new Map<NodeId, Rect>(ids.map((id) => [id, rectOf(scene, id)!]));
  const all = [...rects.values()];
  const box = {
    l: Math.min(...all.map((r) => r.x)),
    t: Math.min(...all.map((r) => r.y)),
    rgt: Math.max(...all.map((r) => r.x + r.w)),
    btm: Math.max(...all.map((r) => r.y + r.h)),
  };

  const wanted =
    op === "distributeH" || op === "distributeV"
      ? distributeOrigins(ids, rects, op === "distributeH")
      : new Map(ids.map((id) => [id, targetOrigin(op, rects.get(id)!, box)]));

  // ── Bake first. The selection gets new positions right below, so it is excluded (no two ops per node).
  const selected = new Set(ids);
  const baked = bakeTargets(m, scene, parentId, writable).filter((id) => !selected.has(id));
  const bakeOps: DocPatchOp[] = baked.map((id) => {
    const r = bakeRectOf(scene, id)!;
    const level = m.nodes.get(id)?.parentId ?? null;
    return { op: "node.set", id, field: "position", value: toRelativeIn(level, { x: r.x, y: r.y }) };
  });

  const alignOps: DocPatchOp[] = [];
  let movedCount = 0;
  for (const id of ids) {
    const r = rects.get(id)!;
    const w = wanted.get(id)!;
    const next = toRelativeIn(parentId, w);
    const cur = toRelativeIn(parentId, { x: r.x, y: r.y });
    const unchanged = next.x === cur.x && next.y === cur.y;
    // **Bake even if it did not move**: without a position in the document, ELK re-places it on the next
    // recompute.
    if (!unchanged) movedCount += 1;
    if (!unchanged || m.nodes.get(id)?.def.position == null) {
      alignOps.push({ op: "node.set", id, field: "position", value: next });
    }
  }

  // Overlap is a **normal result** of alignment (it matches only one axis). Count it rather than block:
  // the tooltip announces it in advance (#64), the banner afterwards. **Use the same function as the
  // forecast**: two copies would make the warned and reported numbers diverge.
  const forecast = forecastOverlap({ model, scene, targets, op });

  return {
    ok: true,
    ops: [...bakeOps, ...alignOps],
    bakedCount: bakeOps.length,
    movedCount,
    overlapPairs: forecast.pairs,
    remedy: forecast.remedy,
  };
}

/** One result sentence, used by the banner. Follows the convention of assembling sentences in the UI. */
export function describeAlign(plan: AlignPlan): string {
  const parts = [`Moved ${plural(plan.movedCount, "item")}`];
  if (plan.bakedCount > 0) parts.push(`${plural(plan.bakedCount, "position")} fixed in the document`);
  // Do not stop at counting overlaps: **name the way to fix it** (#64). Same convention as #62's
  // distribution rejection message pointing to `Spacing ▾`. With only a number, the user can do nothing
  // but undo.
  if (plan.overlapPairs > 0) {
    const axis = plan.remedy === "v" ? "vertical" : "horizontal";
    parts.push(`${plural(plan.overlapPairs, "pair overlaps", "pairs overlap")}; fix it with even ${axis} spacing in \`Spacing ▾\``);
  }
  return `${parts.join(" · ")} · Mod+Z to undo`;
}

// ══════════════════════════════════════════════════════════════════
// Even spacing (§4.2 `Even spacing ▾` · backlog #62)
// ══════════════════════════════════════════════════════════════════

/**
 * ## How it differs from distribution: **the ends are not fixed**
 *
 * Distribution (`distributeH/V`) keeps the first and last in place and divides the remaining space.
 * So when **the sum of selected widths exceeds the range it is mathematically impossible** (the gap
 * goes negative and the order reverses), and `alignScope` rejects it. Even spacing **fixes only the
 * first element and pushes the rest**: the bbox grows, but it always works. That is why §4.2 keeps it
 * separate from distribution, and measurements confirm the need:
 *
 * | Group | Distribution (H/V) | Even spacing |
 * |---|---|---|
 * | 8 at the minimal root | **both rejected** (-109 / -54) | possible |
 * | 4 in `cloud` | **both rejected** (-181 / -69) | possible |
 * | 3 in `app-server` | **both rejected** (-160 / -32) | possible |
 * | 3 at the platform root | **both rejected** (-160 / -18) | possible |
 *
 * So **distribution cannot be used in any free group of the fixtures** (`svcs` and `live-captions` have
 * positive gaps but are managed layouts, rejected as `managed`). The distribution buttons of §4.2 are
 * effectively empty, and this is their only remedy.
 *
 * ## No overlap occurs
 *
 * Placement is sequential, so with `gap >= 0` two elements cannot overlap on the main axis. This is
 * the opposite of `planAlign`, which counts `overlapPairs` (alignment matches only one axis, so
 * overlap is a normal result). So this plan has no such field.
 */
export type SpacingAxis = "h" | "v";

export interface SpacingPlan {
  ok: true;
  /** Bake and moves are grouped into one undo entry (R35). */
  ops: DocPatchOp[];
  bakedCount: number;
  movedCount: number;
  /** The applied gap. */
  gap: number;
  axis: SpacingAxis;
}

/**
 * Can even spacing be applied to this selection? This is the toolbar item's enabled check itself.
 *
 * `usesExtent: true`: sequential placement reads `w`/`h`, so using a collapsed container's preset
 * size would misalign on expand. **Unlike distribution, it works from two** (no fixed ends, so no
 * middle element is needed).
 */
export function spacingScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
}): { ok: true; ids: NodeId[]; parentId: NodeId | null } | AlignRefusal {
  return coordScope({ ...args, usesExtent: true, verb: "evenly spaced" });
}

/**
 * Suggested gap for the current arrangement: the initial value of the input field (§4.2 *"equalize to
 * the current average gap"*).
 *
 * It is **the median of the positive adjacent gaps, not the mean.** #63 hit the same problem first:
 * sorting a 2D arrangement along the main axis only makes nodes of different rows into adjacent pairs,
 * with gap `-width`, which drags the mean negative (measured: minimal root H adjacent gaps
 * `[-160,-160,20,-160,-160,20,-160]` → mean -109 · positive median **20**). A negative gap passes the
 * schema and `validate` with 0 diagnostics while overlapping the children.
 *
 * If there is no positive sample at all (everything overlaps), give the engine default `24`, the value
 * in `options.ts`.
 */
export function suggestGap(args: {
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  axis: SpacingAxis;
}): number {
  const { scene, targets, axis } = args;
  const horiz = axis === "h";
  const rects = alignTargets(targets)
    .map((id) => rectOf(scene, id))
    .filter((r): r is Rect => r !== undefined)
    .sort((a, b) => (horiz ? a.x - b.x : a.y - b.y));
  const gaps: number[] = [];
  for (let i = 1; i < rects.length; i++) {
    const prev = rects[i - 1]!;
    const cur = rects[i]!;
    const g = horiz ? cur.x - (prev.x + prev.w) : cur.y - (prev.y + prev.h);
    if (g > 0) gaps.push(g);
  }
  if (gaps.length === 0) return 24;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  return Math.round(gaps.length % 2 === 1 ? gaps[mid]! : (gaps[mid - 1]! + gaps[mid]!) / 2);
}

export function planEvenSpacing(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  axis: SpacingAxis;
  /** Node ids the source can edit (store `writableNodes`): prevents bake from touching alias items and
   * cancelling the whole batch (#57). See the comment on `bakeTargets`. */
  writable: ReadonlySet<NodeId>;
  /** Gap to apply (px, ≥ 0). The UI pre-fills it with `suggestGap` and the user can change it. */
  gap: number;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): SpacingPlan | AlignRefusal {
  const { model, scene, targets, axis, gap, toRelativeIn, writable } = args;
  const scope = spacingScope({ model, scene, targets });
  if (!scope.ok) return scope;
  const { ids, parentId } = scope;
  const m = model!;
  // Negative values are not accepted: they would instruct overlap and no diagnostic fires (see the
  // `suggestGap` comment above).
  const step = Math.max(0, Math.round(gap));
  const horiz = axis === "h";

  const rects = new Map<NodeId, Rect>(ids.map((id) => [id, rectOf(scene, id)!]));
  // Ascending along the main axis: keeps the order the user sees (does not reorder).
  const sorted = [...ids].sort((a, b) =>
    horiz ? rects.get(a)!.x - rects.get(b)!.x : rects.get(a)!.y - rects.get(b)!.y,
  );

  // The first element stays; then `previous end + step`. The other axis is not touched.
  const wanted = new Map<NodeId, Vec2>();
  let cursor = horiz ? rects.get(sorted[0]!)!.x : rects.get(sorted[0]!)!.y;
  for (const id of sorted) {
    const r = rects.get(id)!;
    wanted.set(id, horiz ? { x: cursor, y: r.y } : { x: r.x, y: cursor });
    cursor += (horiz ? r.w : r.h) + step;
  }

  // Baked **for the same reason** as alignment: an edit that writes new positions changes the ELK input
  // and throws off unselected siblings (the table at the top of this file). The selection gets new
  // positions right below, so it is excluded.
  const selected = new Set(ids);
  const baked = bakeTargets(m, scene, parentId, writable).filter((id) => !selected.has(id));
  const bakeOps: DocPatchOp[] = baked.map((id) => {
    const r = bakeRectOf(scene, id)!;
    const level = m.nodes.get(id)?.parentId ?? null;
    return { op: "node.set", id, field: "position", value: toRelativeIn(level, { x: r.x, y: r.y }) };
  });

  const moveOps: DocPatchOp[] = [];
  let movedCount = 0;
  for (const id of ids) {
    const r = rects.get(id)!;
    const next = toRelativeIn(parentId, wanted.get(id)!);
    const cur = toRelativeIn(parentId, { x: r.x, y: r.y });
    const unchanged = next.x === cur.x && next.y === cur.y;
    if (!unchanged) movedCount += 1;
    // **Bake even if it did not move**: without a position in the document, ELK re-places it on the next
    // recompute (as with alignment).
    if (!unchanged || m.nodes.get(id)?.def.position == null) {
      moveOps.push({ op: "node.set", id, field: "position", value: next });
    }
  }

  return { ok: true, ops: [...bakeOps, ...moveOps], bakedCount: bakeOps.length, movedCount, gap: step, axis };
}

export function describeSpacing(plan: SpacingPlan): string {
  const parts = [`Set ${plan.axis === "h" ? "horizontal" : "vertical"} spacing to ${plan.gap} · moved ${plural(plan.movedCount, "item")}`];
  if (plan.bakedCount > 0) parts.push(`${plural(plan.bakedCount, "position")} fixed in the document`);
  return `${parts.join(" · ")} · Mod+Z to undo`;
}
