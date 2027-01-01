/**
 * **bake: before writing positions, pin the siblings that would be shaken where they are now.**
 * Backlog #58 · #81.
 *
 * ## Why it is needed
 *
 * A free container passes only its **unpositioned** children to ELK (`layout.ts` `placeFree`) and
 * seeds positioned siblings as obstacles. So writing `position` to one sibling changes the ELK input
 * graph and **rearranges all the rest**. Measured (`platform`): dragging `app-server` by **20px**
 * shakes 11 nodes and moves the `live-captions` subtree **902px**. Even an alignment that changes no
 * coordinate by 1px breaks the picture.
 *
 * So **every gesture that writes positions comes with a bake**. This is the draw.io and Figma model:
 * the engine computes once when asked, hands over the positions and steps back. The text path (YAML
 * authoring, agents, source panel) never bakes, keeping the benefit of auto layout.
 *
 * > Contract: **a planner that writes `position` into a free scope must come with `planBake`.** It is a
 * > contract, not a list of sites: with a list, the same defect recurs with every new gesture (drag,
 * > resize, creation and reparenting were actually all missing it that way).
 *
 * ## The scope is the easiest part of this file to get wrong
 *
 * One parent level is not enough: auto size propagates upward and changes the ELK input of ancestor
 * levels (measured: raising a child height 400→1200 moves a grandparent's sibling `(0,104)`→`(360,0)`).
 * Measured per scope:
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
 * Bake turns that level and its ancestor chain into **permanent pins**, losing the AABB auto-avoidance
 * of `placeFree`. In a level where everything is pinned, a growing auto-size parent **can cover the
 * frozen siblings with 0 diagnostics**. It has the same nature as §4.3 *"reverse conversion (row→free):
 * freeze the currently rendered positions as free positions"*, and the only alternative is not shipping
 * the gesture, so it is accepted. The UI announces it in a banner and forecasts overlaps instead (#64).
 */
import { plural } from "@archflow/core";
import type { DocPatchOp, NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { isAutoParent } from "./reparent.js";

/** Parent chain from the nearest parent to the root (`null`). The last item is always `null` (root level). */
function levelsUpFrom(model: ResolvedModel, parentId: NodeId | null): (NodeId | null)[] {
  const out: (NodeId | null)[] = [];
  for (let cur = parentId; cur !== null; cur = model.nodes.get(cur)?.parentId ?? null) out.push(cur);
  out.push(null);
  return out;
}

const siblingsAt = (model: ResolvedModel, level: NodeId | null): readonly NodeId[] =>
  level === null ? model.rootIds : (model.nodes.get(level)?.childIds ?? []);

/**
 * **rect lookup for bake only: ignores `hidden`.**
 *
 * The lookup for UI target decisions (`alignment.rectOf`) filters hidden nodes. Bake is the opposite:
 * hidden siblings still enter the ELK input, so without baking they are **rearranged off screen**
 * (measured: dragging with manual hide §5.6 moves hidden siblings more than 500px, and the user only
 * finds out after unhiding).
 *
 * This does not leak session state into the document: layout does not take `viewState` as input (the
 * cache key is `docHash`), so a hidden node's rect **equals the position seen in the full view**.
 * Nodes with no rect at all, such as descendants of a document-level collapse, are still filtered.
 */
export const bakeRectOf = (scene: Scene | null, id: NodeId): Rect | undefined =>
  scene?.nodes.find((n) => n.id === id)?.rect;

/**
 * Nodes that must be baked: **every unpositioned sibling at each level from the given level up to the
 * root**.
 *
 * Decided by the intersection of a document predicate (`def.position == null`) and "has a scene rect".
 * It is the same set as `LayoutResult.autoPositioned`, but **needs no store exposure**, and naturally
 * filters nodes that are in `autoPositioned` but **have no scene rect**, such as descendants of a
 * document-level `collapsed: true` container.
 *
 * `writable` is the **nodes the source can edit** (the store's `writableNodes`). It must not be left
 * out: writing a position to an alias item node the spec allows (`nodes: [*tpl]`, #57) makes io throw
 * and dispatch **cancels the whole array**. One sibling the user never touched would kill the gesture,
 * and since the same set is rebuilt every time, retries keep failing. Let that one node be shaken and
 * save the gesture (`skipped` reports how many could not be baked).
 */
export function bakeTargets(
  model: ResolvedModel,
  scene: Scene | null,
  parentId: NodeId | null,
  writable: ReadonlySet<NodeId>,
): NodeId[] {
  return bakeScan(model, scene, parentId, writable).targets;
}

/** Returns both what to bake and **what could not be**: the banner must mention the latter. */
export function bakeScan(
  model: ResolvedModel,
  scene: Scene | null,
  parentId: NodeId | null,
  writable: ReadonlySet<NodeId>,
): { targets: NodeId[]; skipped: NodeId[] } {
  const targets: NodeId[] = [];
  const skipped: NodeId[] = [];
  for (const level of levelsUpFrom(model, parentId)) {
    // If the level itself is managed as row/column/grid, baking is ignored: only dead fields remain.
    if (isAutoParent(model, level)) continue;
    for (const id of siblingsAt(model, level)) {
      if (model.nodes.get(id)?.def.position != null) continue;
      if (bakeRectOf(scene, id) === undefined) continue;
      if (!writable.has(id)) {
        skipped.push(id);
        continue;
      }
      targets.push(id);
    }
  }
  return { targets, skipped };
}

export interface BakePlan {
  /** `position` pin ops. Must be placed **before** the main op (same array = one undo entry). */
  ops: DocPatchOp[];
  /** Number of newly pinned nodes. If 0, all were already pinned: no banner. */
  bakedCount: number;
  /** Nodes that **could not be baked** because the source cannot edit them. These are still shaken. */
  skipped: NodeId[];
}

/**
 * Bakes several levels at once: dedupe + exclusion set.
 *
 * `levels` is an array because of **reparenting**: the parent chain left and the chain entered are
 * **both** shaken, and the two overlap from the common ancestor, so merging without dedupe sends two
 * ops to the same node.
 *
 * `exclude` is **"every node this commit writes `position` to"**, not "the dragged node". In a resize
 * the cursor is not the source of truth for position, so excluding itself leaves it the only auto node
 * of that level and **it jumps** (measured 192px). Future gestures such as multi-drag and duplication
 * fit this definition as is.
 */
export function planBake(args: {
  model: ResolvedModel;
  scene: Scene | null;
  writable: ReadonlySet<NodeId>;
  /** Starting levels (parent ids) of the chains to bake. Duplicates are filtered automatically. */
  levels: readonly (NodeId | null)[];
  /** Nodes this commit writes `position` to: two ops must not go to one node. */
  exclude: ReadonlySet<NodeId>;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): BakePlan {
  const { model, scene, writable, levels, exclude, toRelativeIn } = args;
  const seen = new Set<NodeId>();
  const skippedSeen = new Set<NodeId>();
  const ops: DocPatchOp[] = [];
  const skipped: NodeId[] = [];
  for (const level of levels) {
    const scan = bakeScan(model, scene, level, writable);
    for (const id of scan.skipped) {
      if (exclude.has(id) || skippedSeen.has(id)) continue;
      skippedSeen.add(id);
      skipped.push(id);
    }
    for (const id of scan.targets) {
      if (exclude.has(id) || seen.has(id)) continue;
      seen.add(id);
      const r = bakeRectOf(scene, id);
      if (r === undefined) continue;
      const parentId = model.nodes.get(id)?.parentId ?? null;
      ops.push({ op: "node.set", id, field: "position", value: toRelativeIn(parentId, { x: r.x, y: r.y }) });
    }
  }
  return { ops, bakedCount: ops.length, skipped };
}

/**
 * One banner sentence: spoken **only when something was baked or could not be**.
 *
 * The wording follows the precedents of waypoints (#65) and alignment (#58): what was done and why +
 * how to undo. It mentions only the part the user did not ask for (pinning sibling positions), not the
 * part they did (moving that node), since that is visible on screen.
 */
export function describeBake(plan: BakePlan): string | null {
  const parts: string[] = [];
  if (plan.bakedCount > 0) parts.push(`Fixed ${plural(plan.bakedCount, "position")} in the document so that nearby nodes stay in place`);
  if (plan.skipped.length > 0) {
    parts.push(`${plural(plan.skipped.length, "node is", "nodes are")} written as an alias and could not be fixed, so they may move`);
  }
  if (parts.length === 0) return null;
  return `${parts.join(" · ")} · Mod+Z to undo`;
}

// ── The cost of bake: a frozen level loses overlap avoidance (#64 extension · #81-D) ──────────

const boxesOverlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Number of **mutually overlapping sibling pairs** in one level.
 *
 * ELK pushes auto-placed nodes by AABB to avoid overlap (R36), and once bake pins a whole level that
 * mechanism is gone: after that, growing a parent or dragging a node covers siblings with **0
 * diagnostics**. So this number is measured before and after the commit and reported **only when it
 * grew** (if not, the overlap was there before).
 *
 * A collapsed container's rect is the shrunken card, so it is excluded from comparison: judging overlap
 * with a size that changes on expand raises false alarms (`coordScope` rejects collapse for the same
 * reason).
 */
export function countSiblingOverlaps(
  model: ResolvedModel | null,
  scene: Scene | null,
  parentId: NodeId | null,
): number {
  if (model === null || scene === null) return 0;
  const ids = parentId === null ? model.rootIds : (model.nodes.get(parentId)?.childIds ?? []);
  const boxes: Rect[] = [];
  for (const id of ids) {
    const n = scene.nodes.find((s) => s.id === id);
    if (n === undefined || n.hidden || n.collapsed) continue;
    boxes.push(n.rect);
  }
  let pairs = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) if (boxesOverlap(boxes[i]!, boxes[j]!)) pairs += 1;
  }
  return pairs;
}

/** Speaks **only when overlap increased**. Pre-existing overlap is not a result of this gesture. */
export function describeNewOverlap(before: number, after: number): string | null {
  if (after <= before) return null;
  return `⚠ ${plural(after - before, "more pair of nodes overlaps", "more pairs of nodes overlap")}; nothing avoids overlaps automatically here (spread them with \`Spacing ▾\` in the toolbar, or press Mod+Z)`;
}
