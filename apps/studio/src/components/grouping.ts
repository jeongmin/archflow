/**
 * Planner for grouping and ungrouping: 03-ux §4.2 (backlog #59).
 *
 * Same layer and same return shape as `planDeletion`, `planAlign` and `planReparent`.
 *
 * ## Grouping with a single `node.wrap` (#67)
 *
 * ```
 * node.wrap(selection → {id: gid, label})                          ← in document order
 * node.set(gid, position) · node.set(child, position) × n          ← positions as **separate ops**
 * ```
 *
 * At first (#59) io threw on `node.wrap`, so it was composed from `node.add` (a container with a
 * placeholder child), `node.move` × n and `node.remove` (the placeholder). That composition left two
 * traces: a `gid-tmp` node that lives only mid-batch, and, because a move leaves comments at the
 * origin (#52 (a)), **a comment above a grouped item was pushed below the group block and seemed to
 * describe the next sibling**. Once io gained `node.wrap`, which carries the source text (#67), both
 * went away. Comments follow their item into the group, and undo of a contiguous selection restores
 * the bytes.
 *
 * The container goes where the first selected item was (in document order): that is the `node.wrap`
 * contract of core, and the group staying in place keeps the document diff small.
 *
 * ### Positions go in a separate `node.set`, not in the `node.wrap` payload
 *
 * Inside the payload they are written in **block notation** (`position:\n  x: -16\n  y: -44`). As a
 * separate op they are inline.
 *
 * ## The guards are still the substance of this file
 *
 * `node.wrap` in core and io now rejects non-siblings and id clashes, but that is **failure after the
 * click**. The user needs the reason as a sentence before clicking (the convention in the header
 * comment of `renameNode`), and in the composed days all of the following **passed silently**:
 *
 * - Grouping an ancestor with its descendant turns the ancestor into `children: []` and promotes the
 *   descendant to a sibling (0 diagnostics)
 * - Mixing different parents pulls nodes out of someone else's container (0 diagnostics)
 * - A selection order different from document order reorders siblings and **breaks round-trip bytes**
 *
 * So the five guards below are **not decoration but the substance of this file**.
 */
import type { ArchDoc, DocPatchOp, NodeDef, NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { applyOps, resolve, plural } from "@archflow/core";
import { bakeRectOf, bakeTargets } from "./bake.js";
import { planDeletion } from "./deletion.js";
import { uniqueNodeId } from "./nodeCreation.js";
import { isAutoParent, planReparent } from "./reparent.js";
import { nodeIdsOf, type SelectionTarget } from "../selectionVisibility.js";

export type GroupRefusalReason = "few" | "mixed-parent" | "ancestor" | "managed" | "nomodel" | "notcontainer";

export interface GroupRefusal {
  ok: false;
  reason: GroupRefusalReason;
  message: string;
}

export interface GroupPlan {
  ok: true;
  ops: DocPatchOp[];
  /** New container id: the UI selects it after creating and opens the inspector (no focus, see App). */
  containerId: NodeId;
  /** Number of grouped nodes. */
  memberCount: number;
  /** Number of positions baked for the same reason as in alignment (excluding the selection). */
  bakedCount: number;
}

export interface UngroupPlan {
  ok: true;
  ops: DocPatchOp[];
  /** Number of children lifted to the grandparent. */
  promotedCount: number;
  /** **Edges deleted along with it**: those that used the container as an endpoint. Leaving them is E201. */
  removedEdges: readonly string[];
  rewrittenViews: readonly string[];
}

const refuse = (reason: GroupRefusalReason, message: string): GroupRefusal => ({ ok: false, reason, message });

const rectOf = (scene: Scene | null, id: NodeId): Rect | undefined =>
  scene?.nodes.find((n) => n.id === id && !n.hidden)?.rect;

/** Is `maybe` in the ancestor chain of `id`? */
function isAncestorOf(model: ResolvedModel, maybe: NodeId, id: NodeId): boolean {
  for (let cur = model.nodes.get(id)?.parentId ?? null; cur !== null; cur = model.nodes.get(cur)?.parentId ?? null) {
    if (cur === maybe) return true;
  }
  return false;
}

/**
 * Can these be grouped? Decides whether the toolbar button is enabled.
 *
 * Four of the five guards are here (the fifth, "sort into document order", is done by `planGroup`).
 * All were measured to **pass silently**, so this is the only line of defence.
 */
export function groupScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
}): { ok: true; ids: NodeId[]; parentId: NodeId | null } | GroupRefusal {
  const { model, scene, targets } = args;
  if (model === null) return refuse("nomodel", "No document yet");

  const ids = nodeIdsOf(targets).filter((id) => rectOf(scene, id) !== undefined);
  if (ids.length < 2) return refuse("few", "Select two or more");

  const parents = new Set(ids.map((id) => model.nodes.get(id)?.parentId ?? null));
  if (parents.size > 1) return refuse("mixed-parent", "Only items in the same container can be grouped");
  const parentId = [...parents][0] ?? null;

  // Grouping an ancestor with its descendant makes the ancestor lose it and become `children: []`
  // (0 diagnostics, measured). With the same parent they cannot be ancestor↔descendant, so it is
  // effectively unreachable, but it is the kind that breaks silently if the guard is removed, so it
  // stays (you only get here after passing `mixed-parent` above).
  for (const a of ids) {
    for (const b of ids) {
      if (a !== b && isAncestorOf(model, a, b)) {
        return refuse("ancestor", "An ancestor and its descendant cannot be grouped together");
      }
    }
  }

  // Inside a row/column/grid parent, **keeping absolute positions is impossible in principle**: a
  // given position is ignored (W303), and without one the children shift by the container's
  // contentOffset. The invariant the spec requires ("children keep absolute positions") cannot be
  // kept, so it is rejected (backlog #72).
  if (isAutoParent(model, parentId)) {
    const mode = model.nodes.get(parentId)?.def.layout?.mode ?? "auto";
    return refuse("managed", `Items inside a ${mode} layout cannot be grouped, because child positions are ignored`);
  }

  return { ok: true, ids, parentId };
}

/**
 * The selection in **document order**. Without it, siblings are reordered and round-trip bytes break
 * (measured).
 *
 * Why `export`: that `planGroup` inserts children in this order is a **contract**, and the layout
 * conversion of #63 has to put the §4.3 position order on top of it (`layoutMode.ts`). That side
 * needs to know "the child order right after grouping" to build the reorder op: without it, left and
 * right get swapped (measured in a real browser).
 */
export function inDocOrder(model: ResolvedModel, ids: readonly NodeId[]): NodeId[] {
  return [...ids].sort(
    (a, b) => (model.nodes.get(a)?.orderIndex ?? 0) - (model.nodes.get(b)?.orderIndex ?? 0),
  );
}

export function planGroup(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  /** Node ids the source can edit (store `writableNodes`): prevents bake from touching alias items and
   * cancelling the whole batch (#57). See the comment on `bakeTargets`. */
  writable: ReadonlySet<NodeId>;
  /** Label of the new container (spec: so it can be changed right after creation). */
  label?: string;
  /** Absolute → relative to the parent content box. Owned by the store (#35). */
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
  /**
   * Container definition → offset of its content-box origin. **Injected**: hard-coding `16` here would
   * be off by (24,24) in a document with `defaults.layout.padding: 40` (the very defect #35 fixed).
   */
  contentOffsetOf(def: Readonly<NodeDef>): Vec2;
}): GroupPlan | GroupRefusal {
  const { model, scene, targets, label = "Group", toRelativeIn, contentOffsetOf, writable } = args;
  const scope = groupScope({ model, scene, targets });
  if (!scope.ok) return scope;
  const m = model!;
  const { parentId } = scope;
  const ids = inDocOrder(m, scope.ids);

  const gid = uniqueNodeId("group", m.nodes);
  const gDef: NodeDef = { id: gid, label } as NodeDef;

  const rects = ids.map((id) => rectOf(scene, id)!);
  const bbox = {
    x: Math.min(...rects.map((r) => r.x)),
    y: Math.min(...rects.map((r) => r.y)),
  };
  // The container origin is **pulled back from the bbox by the content-box offset**: then a child's
  // relative position is the pure subtraction `childAbs − bbox` (the offset cancels out) and absolute
  // positions are kept.
  const gPos = toRelativeIn(parentId, {
    x: bbox.x - contentOffsetOf(gDef).x,
    y: bbox.y - contentOffsetOf(gDef).y,
  });

  // Baked for the same reason as alignment: an edit that writes new positions changes the ELK input
  // graph and sends unselected siblings flying (see the table at the top of `alignment.ts`).
  const selected = new Set(ids);
  const baked = bakeTargets(m, scene, parentId, writable).filter((id) => !selected.has(id));
  const bakeOps: DocPatchOp[] = baked.map((id) => {
    const r = bakeRectOf(scene, id)!;
    const level = m.nodes.get(id)?.parentId ?? null;
    return { op: "node.set", id, field: "position", value: toRelativeIn(level, { x: r.x, y: r.y }) };
  });

  return {
    ok: true,
    containerId: gid,
    memberCount: ids.length,
    bakedCount: bakeOps.length,
    ops: [
      ...bakeOps,
      // Child order = order of ids = document order. Core places the container where the first one was.
      { op: "node.wrap", ids, container: gDef },
      { op: "node.set", id: gid, field: "position", value: gPos },
      ...ids.map((id, i): DocPatchOp => ({
        op: "node.set",
        id,
        field: "position",
        value: { x: rects[i]!.x - bbox.x, y: rects[i]!.y - bbox.y },
      })),
    ],
  };
}

/**
 * Ungroup: lifts the children to the grandparent and deletes the container.
 *
 * **The first planner that takes `doc`.** To hand the container deletion cascade (edges, views) to
 * `planDeletion`, it needs a model *with the children already gone*: called with the original model,
 * descendants join doomed and **edges pointing to the children are deleted too** (measured: the stock
 * fixture passes by coincidence, and in a variant with one more edge on a child,
 * `project-w->rds~0` silently disappears).
 */
export function planUngroup(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  doc: ArchDoc | null;
  containerId: NodeId;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): UngroupPlan | GroupRefusal {
  const { model, scene, doc, containerId, toRelativeIn } = args;
  if (model === null || doc === null) return refuse("nomodel", "No document yet");
  const node = model.nodes.get(containerId);
  if (node === undefined) return refuse("nomodel", `No such node: ${containerId}`);
  if (!node.isContainer || node.childIds.length === 0) {
    return refuse("notcontainer", "Only a container with children can be ungrouped");
  }

  const grandParent = node.parentId;
  const at = node.orderIndex;
  const children = inDocOrder(model, node.childIds);

  // `planReparent` per child: position conversion and position removal under auto parents live there.
  const moveOps: DocPatchOp[] = [];
  children.forEach((id, i) => {
    const r = rectOf(scene, id);
    const p = planReparent({
      model,
      nodeId: id,
      parentId: grandParent,
      index: at + i,
      anchor: r ? { x: r.x, y: r.y } : null,
      toRelativeIn,
    });
    if (p.ok) moveOps.push(...p.ops);
  });

  // **Shadow model**: the cascade is computed on the document after the children have left.
  const shadowDoc = applyOps(doc, moveOps).doc;
  const shadow = resolve(shadowDoc);
  const removal = planDeletion({ model: shadow, scene: null, nodeIds: [containerId], edgeIds: [] });
  if (!removal.ok) return refuse("nomodel", removal.message);

  return {
    ok: true,
    // One ordering constraint: `node.remove(container)` must come **after** every `node.move`.
    ops: [...moveOps, ...removal.ops],
    promotedCount: children.length,
    removedEdges: removal.removedEdges,
    rewrittenViews: removal.rewrittenViews,
  };
}

/** Ungroup button label: reveals the cascade before the click (the #54 convention). */
export function describeUngroupLabel(plan: UngroupPlan | GroupRefusal): string {
  if (!plan.ok) return "Ungroup";
  const extra: string[] = [`${plural(plan.promotedCount, "child", "children")} moved up`];
  if (plan.removedEdges.length > 0) extra.push(`${plural(plan.removedEdges.length, "edge")} deleted`);
  if (plan.rewrittenViews.length > 0) extra.push(`${plural(plan.rewrittenViews.length, "view")} rewritten`);
  return `Ungroup (${extra.join(" · ")})`;
}

export function describeGroup(plan: GroupPlan): string {
  const parts = [`Grouped ${plural(plan.memberCount, "item")}`];
  if (plan.bakedCount > 0) parts.push(`${plural(plan.bakedCount, "position")} fixed in the document`);
  return `${parts.join(" · ")} · edit the label in the inspector · Mod+Z to undo`;
}

export function describeUngroup(plan: UngroupPlan): string {
  const parts = [`Moved ${plural(plan.promotedCount, "child", "children")} up`];
  if (plan.removedEdges.length > 0) parts.push(`${plural(plan.removedEdges.length, "edge")} deleted`);
  const head = parts.join(" · ");
  if (plan.rewrittenViews.length === 0) return `${head} · Mod+Z to undo`;
  return `${head} · rewrote ${plural(plan.rewrittenViews.length, "view")}; undo does not restore comments in those views`;
}
