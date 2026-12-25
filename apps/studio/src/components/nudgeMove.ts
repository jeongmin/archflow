/**
 * Nudge planner: §4.4. [[nudge]] decides the keys; this decides **how to change the document**.
 *
 * ## The parent's layout mode picks the branch
 *
 * A free parent changes `position`; an auto parent (row/column/grid) changes **order**. Writing
 * positions to auto children is ignored (W303) and leaves only dead fields in the file. The drag
 * commit takes the same branch for the same reason (the `isAuto` branch in `handleNodeDragStop`,
 * S6-A "rubber band node").
 *
 * | Parent | ←/→ | ↑/↓ |
 * |---|---|---|
 * | free | `position.x` ± step | `position.y` ± step |
 * | row | order ∓1 | — (cross axis) |
 * | column | — | order ∓1 |
 * | grid | order ∓1 | order ∓`cols`: one line up or down matches what is seen |
 *
 * That ↑ does nothing in `row` is **intentional**. Placement is not free on that axis, and forcing an
 * order change would make the result disagree with the visible direction.
 *
 * ## Writing positions bakes the siblings
 *
 * Even a 1px move changes the ELK input and rearranges siblings (#81). So the caller prepends
 * `planCreationBake` (same-level bake) to this planner's ops: the contract in the [[bake]] header
 * comment.
 *
 * ## Multi-selection
 *
 * Nodes under a free parent move **all together** (like alignment). Order moves under an auto parent
 * are **single selection only**: pushing several one slot each would step on each other's indices and
 * make the result depend on input order. The skipped count is reported in the message.
 */
import type { DocPatchOp, NodeId, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { deltaOf, type NudgeDir } from "../nudge.js";
import type { SelectionTarget } from "../selectionVisibility.js";

/**
 * Why nothing could be done. **Do not guess**: at first `describeNudge` lumped it as "cross axis or
 * end of list", and that sentence also appeared when multi-selection blocked it (a test caught it).
 * Like this repo's other planners (`planDeletion`, `planRename`, `planReparent`), it carries the
 * reason.
 */
export type NudgeBlock = "no-node" | "unwritable" | "cross-axis" | "list-end" | "multi-auto";

export interface NudgePlan {
  ops: readonly DocPatchOp[];
  /** Whether any node had a position written: the caller decides whether to add bake. */
  wrotePosition: boolean;
  /** Number of nodes whose order moved. */
  reordered: number;
  /** Nodes skipped by a rule (cross axis arrow, auto children in a multi-selection, unwritable). */
  skipped: number;
  /** The reason when `ops` is empty. `null` if anything was done. */
  block: NudgeBlock | null;
}

const EMPTY: NudgePlan = { ops: [], wrotePosition: false, reordered: 0, skipped: 0, block: null };

type Mode = "free" | "row" | "column" | "grid";

function modeOf(model: ResolvedModel, parentId: NodeId | null): Mode {
  if (parentId === null) return "free";
  const m = model.nodes.get(parentId)?.def.layout?.mode;
  return m === "row" || m === "column" || m === "grid" ? m : "free";
}

/** Index step this direction moves under an auto parent. `null` = no movement on that axis. */
function orderStep(mode: Exclude<Mode, "free">, dir: NudgeDir, cols: number): number | null {
  const horizontal = dir === "left" || dir === "right";
  const sign = dir === "left" || dir === "up" ? -1 : 1;
  if (mode === "row") return horizontal ? sign : null;
  if (mode === "column") return horizontal ? null : sign;
  return horizontal ? sign : sign * cols; // grid: ↑/↓ is one line
}

export function planNudge(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  dir: NudgeDir;
  step: number;
  writable: ReadonlySet<NodeId>;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
  /**
   * Number of merged inputs (default 1), given when [[editQueue]] merges not-yet-started repeats.
   * **Multiplied only into the order steps of auto parents**: for free parents the merged distance is
   * already in `step`, and each input is one slot of order, so the input count is the step count
   * regardless of `Shift` (10px).
   */
  times?: number;
}): NudgePlan {
  const { model, scene, targets, dir, step, writable, toRelativeIn } = args;
  const times = Math.max(1, Math.floor(args.times ?? 1));
  if (model === null || scene === null) return EMPTY;
  const nodes = targets.filter((t) => t.kind === "node").map((t) => t.id).filter((id) => model.nodes.has(id));
  if (nodes.length === 0) return { ...EMPTY, skipped: targets.length, block: targets.length === 0 ? null : "no-node" };

  const { dx, dy } = deltaOf(dir, step);
  const ops: DocPatchOp[] = [];
  let wrotePosition = false;
  let reordered = 0;
  let skipped = targets.length - nodes.length; // Edges etc.
  const blocks: NudgeBlock[] = skipped > 0 ? ["no-node"] : [];

  for (const id of nodes) {
    const n = model.nodes.get(id)!;
    // Nodes not in the source (alias items etc.) cannot take positions: #81 put the same guard on bake.
    if (!writable.has(id)) {
      skipped++;
      blocks.push("unwritable");
      continue;
    }
    const mode = modeOf(model, n.parentId);
    if (mode === "free") {
      const r = scene.nodes.find((s) => s.id === id)?.rect;
      if (r === undefined) {
        skipped++;
        blocks.push("unwritable");
        continue;
      }
      const at = toRelativeIn(n.parentId, { x: r.x + dx, y: r.y + dy });
      ops.push({ op: "node.set", id, field: "position", value: at });
      wrotePosition = true;
      continue;
    }
    // ── auto parent: order move ──
    if (nodes.length > 1) {
      skipped++;
      blocks.push("multi-auto");
      continue;
    }
    const cols = model.nodes.get(n.parentId!)?.def.layout?.cols ?? 1;
    const walk = orderStep(mode, dir, Math.max(cols, 1));
    if (walk === null) {
      skipped++;
      blocks.push("cross-axis");
      continue;
    }
    const siblings = model.nodes.get(n.parentId!)?.childIds ?? [];
    /**
     * Steps are reduced **only in whole steps**; do not just clamp at the end index. In a grid one ↑/↓
     * step is `cols` slots, so clamping would turn "up" into a move left in the same row (the result
     * disagrees with the direction: the same principle as the cross axis no-op). Go only as many whole
     * steps as fit.
     */
    const room = walk > 0 ? siblings.length - 1 - n.orderIndex : n.orderIndex;
    const steps = Math.min(times, Math.floor(room / Math.abs(walk)));
    // If not even one step fits, do nothing: no ops with nothing to undo, so the undo stack stays clean.
    if (steps <= 0) {
      skipped++;
      blocks.push("list-end");
      continue;
    }
    const next = n.orderIndex + walk * steps;
    ops.push({ op: "node.move", id, parentId: n.parentId, index: next });
    reordered++;
  }
  return { ops, wrotePosition, reordered, skipped, block: ops.length === 0 ? (blocks[0] ?? null) : null };
}

const BLOCK_TEXT: Record<NudgeBlock, string> = {
  "no-node": "Edges cannot be moved with the arrow keys; select a node",
  unwritable: "This node cannot store a position; an item written entirely as an alias cannot be located in the source",
  "cross-axis": "There is no order in this direction; it is the cross axis of an auto layout container",
  "list-end": "This is the end of the list",
  "multi-auto": "Items in an auto layout container can only be reordered one at a time",
};

/** Post-action banner: speaks only when something was skipped (the screen already shows success). */
export function describeNudge(plan: NudgePlan): string | null {
  if (plan.block !== null) return BLOCK_TEXT[plan.block];
  if (plan.skipped === 0) return null;
  return `skipped ${plan.skipped}`;
}
