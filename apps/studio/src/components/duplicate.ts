/**
 * Duplication: 03-ux §9.1 `Mod+D`, R25 `Alt+drag`.
 *
 * ## Copies the original `def`, not the resolved model
 *
 * `ResolvedNode.def` is **exactly what is written in the file** (measured: the def of `nginx` has no
 * `variant` and that of `magazine` has no `label`; both are values filled in by inheritance). Using
 * the resolved side would write all defaults and `extends` results into the file, violating P5 (do
 * not write defaults). `def.children` is also the original subtree, so **one deep copy brings all
 * descendants**.
 *
 * ## Edges are not duplicated
 *
 * It is ambiguous where the copy's edges should connect: to the original's counterparts, or between
 * copies? draw.io and Figma also do not create connectors when duplicating a single node. Edges in the
 * selection are **silently skipped** (not rejected: doing nothing when nodes were selected too would
 * be more surprising).
 *
 * ## Only the ancestor is duplicated when a descendant is selected too
 *
 * The whole subtree is copied, so duplicating the descendant again would create the same thing twice.
 * `planDeletion` does the same cleanup for the same reason.
 */
import { plural } from "@archflow/core";
import type { DocPatchOp, NodeDef, NodeId, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { uniqueNodeId } from "./nodeCreation.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { sizeToPin } from "../store/pinnedSize.js";

/**
 * How far the copy is offset from the original (flow px).
 *
 * If they overlapped exactly, you could not tell on screen that a copy was made. It is a multiple of
 * 8 so that the copy stays on the grid of the 8px snap in §4.1 (no misalignment once that snap is
 * implemented).
 */
export const DUPLICATE_OFFSET = 16;

export interface DuplicatePlan {
  ops: readonly DocPatchOp[];
  /** The newly created top-level copies: the caller moves the selection to these. */
  ids: readonly NodeId[];
  /** The number of skipped edges, used in the notice text. */
  skippedEdges: number;
  /**
   * The level the copies went into: the unit for bake and overlap prediction (only siblings are
   * measured).
   *
   * **The caller cannot derive this from a copy's id**: that node is not in the document yet, so
   * `model.nodes.get` returns `undefined`. The first wiring fell into exactly that trap and the level
   * was always the root (`null`). With several copies, the first one decides.
   */
  level: NodeId | null;
}

/** Removes nodes that are **descendants of another selected item**. */
function topmost(model: ResolvedModel, ids: readonly NodeId[]): NodeId[] {
  const set = new Set(ids);
  return ids.filter((id) => {
    for (let p = model.nodes.get(id)?.parentId ?? null; p !== null; p = model.nodes.get(p)?.parentId ?? null) {
      if (set.has(p)) return false;
    }
    return true;
  });
}

/**
 * Deep-copies `def` while **assigning every id anew**. `taken` accumulates.
 *
 * > `taken.add(id)` survived the mutant sweep. On inspection it is not observable **with the current
 * > call pattern**: `taken` is seeded with all ids of the document and the duplication targets are
 * > always among them, so results always take the suffixed form (`a-2`), and suffixes of different
 * > bases never collide.
 * >
 * > Still, it **was not removed**. This function is correct not by local logic but because it relies
 * > on the premise that *the caller seeds broadly*. Narrowing that later to "sibling ids only" would
 * > break it at once (measured: seeding with `{a}` and duplicating `a` and `a-2` together turns both
 * > into `a-2`, hence E202). Accumulating is the very reason this accumulator exists.
 * > (The dead guards removed earlier were unreachable by local logic alone: a different category.)
 */
function cloneDef(def: Readonly<NodeDef>, taken: Set<NodeId>): NodeDef {
  const id = uniqueNodeId(def.id, taken);
  taken.add(id);
  const out: NodeDef = { ...structuredClone(def), id };
  const kids = def.children;
  if (kids !== undefined) out.children = kids.map((k) => cloneDef(k, taken));
  return out;
}

export function planDuplicate(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  /** Absolute position for the copy. `Alt+drag` provides the drop point. Default: original + offset. */
  at?: Vec2 | null;
  /** The parent the copy goes into. Defaults to the original's parent. */
  parentId?: NodeId | null;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): DuplicatePlan {
  const { model, scene, targets, at = null, toRelativeIn } = args;
  const empty: DuplicatePlan = { ops: [], ids: [], skippedEdges: 0, level: null };
  if (model === null) return empty;
  const skippedEdges = targets.filter((t) => t.kind === "edge").length;
  const picked = topmost(
    model,
    targets.filter((t) => t.kind === "node").map((t) => t.id),
  ).filter((id) => model.nodes.has(id));
  if (picked.length === 0) return { ...empty, skippedEdges };

  const taken = new Set<NodeId>(model.nodes.keys());
  const ops: DocPatchOp[] = [];
  const ids: NodeId[] = [];
  let level: NodeId | null = null;
  let levelSet = false;
  for (const id of picked) {
    const src = model.nodes.get(id)!;
    const parentId = args.parentId !== undefined ? args.parentId : src.parentId;
    if (!levelSet) {
      level = parentId;
      levelSet = true;
    }
    const node = cloneDef(src.def, taken);
    /**
     * **No position is written under an auto parent** (#42, W303). `index` decides the place, and **right
     * after** the original is the natural spot: if something you just made jumped to the end of the list,
     * you would have to hunt for it.
     */
    const auto = parentId === null ? false : isAutoLayout(model, parentId);
    if (auto) {
      /**
       * **Removes the carried-over `position`.** Duplication copies `def` as is, so if the original had a
       * position under a free parent, it follows into the copy, where under an auto parent it is an ignored
       * dead field (W303). A test showed that merely not *adding* a position on this branch is not enough
       * (duplicating `user` into `svcs` left `position: [40, 470]`).
       *
       * `size` is not removed: row/column respects child sizes. W303 refers only to positions.
       */
      delete node.position;
      // If the parent changes (drag-duplication), the original sibling order is moot, so append at the end.
      const same = parentId === src.parentId;
      const idx = same ? src.orderIndex + 1 : undefined;
      ops.push(idx === undefined ? { op: "node.add", parentId, node } : { op: "node.add", parentId, node, index: idx });
    } else {
      const base = at ?? offsetOf(scene, id);
      const position = base === null ? undefined : toRelativeIn(parentId, base);
      // The copy gets a position, which switches label widening off: keep the width of the original.
      const size = sizeToPin(src);
      ops.push({
        op: "node.add",
        parentId,
        node: position === undefined ? node : { ...node, position, ...(size === undefined ? {} : { size }) },
      });
    }
    ids.push(node.id);
  }
  return { ops, ids, skippedEdges, level };
}

/** Original rect + offset (absolute). `null` if not in the scene: create without one, leave it to ELK. */
function offsetOf(scene: Scene | null, id: NodeId): Vec2 | null {
  const r = scene?.nodes.find((n) => n.id === id)?.rect;
  return r === undefined ? null : { x: r.x + DUPLICATE_OFFSET, y: r.y + DUPLICATE_OFFSET };
}

function isAutoLayout(model: ResolvedModel, parentId: NodeId): boolean {
  const mode = model.nodes.get(parentId)?.def.layout?.mode;
  return mode === "row" || mode === "column" || mode === "grid";
}

/** The text of the after-the-fact banner. `null` if nothing happened. */
export function describeDuplicate(plan: DuplicatePlan): string | null {
  if (plan.ids.length === 0) {
    return plan.skippedEdges > 0 ? "Edges cannot be duplicated; select a node" : null;
  }
  const head = plan.ids.length === 1 ? `Duplicated: ${plan.ids[0]}` : `Duplicated ${plural(plan.ids.length, "node")}`;
  return plan.skippedEdges > 0 ? `${head} (skipped ${plural(plan.skippedEdges, "edge")})` : head;
}
