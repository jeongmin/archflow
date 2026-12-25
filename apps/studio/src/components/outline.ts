/**
 * **Outline tree model**: the pure calculations of 03-ux §1.3 tab B. Row list, drop resolution, edge
 * list.
 *
 * Tree DnD **shares no geometry** with canvas DnD. Every export of `insertionIndex.ts` carries
 * `Rect`/`point` in its contract (midpoint comparison, row band reconstruction, insertion line
 * segments), so none of it is usable here. The tree does not have that problem at all: **row order is
 * document order**, so counting indices is enough. The only things shared are two pure model checks
 * (`subtreeOf` for cycle blocking, `declaresChildren` for drop acceptance), and private functions of
 * `insertionIndex.ts` were exported for those two.
 *
 * **Tree collapse belongs to the tree alone** (§5.2: *"independent of collapse in the outline
 * tree"*). Mixing it with canvas collapse (`sessionCollapsed`) would collapse the diagram just
 * because the tree was collapsed. So the expansion state is an input of this module (`expanded`) and
 * does not go into the store.
 */
import type { NodeId, ResolvedEdge, ResolvedModel, Scene } from "@archflow/core";
import { declaresChildren, subtreeOf } from "./insertionIndex.js";

/** One row to draw. `depth` is for indentation; the row UI uses the rest as is. */
export interface OutlineRow {
  id: NodeId;
  depth: number;
  label: string;
  /** Did the document **declare** a container? Decides both the collapse triangle and drop-into. */
  container: boolean;
  childCount: number;
  /** Whether it is expanded in the tree. Meaningless if `container === false`. */
  expanded: boolean;
  /** Resolved icon key (`SceneNode.icon`). `undefined` if none. */
  icon?: string;
  /**
   * Whether it is invisible in the scene: manual hide, view hide, collapsed ancestor, **and not being
   * in the scene at all**. The row is drawn dimmed (§5.6).
   *
   * The last case was once missed: layout creates no rect for descendants of a container with document
   * `collapsed: true`, so `compileNodes` omits the `SceneNode` itself. Asking with
   * `sn?.hidden ?? false` answers "visible", so **nodes not on the canvas were drawn exactly like nodes
   * that are**. Not in the scene = not drawn.
   */
  hidden: boolean;
  /** Did the user hide it **directly**? The eye icon on/off is this, not `hidden`. */
  manuallyHidden: boolean;
}

/**
 * Flattens the document hierarchy in screen order (DFS, parent first). Descendants of collapsed nodes
 * are omitted.
 *
 * The insertion order of `model.nodes` is already document DFS, but instead of using it this walks
 * `rootIds` → `childIds` directly: collapsed subtrees must be **skipped**, and only the parent can
 * decide that.
 */
export function outlineRows(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  /** Nodes expanded in the tree. If a container is not here, its descendants are not drawn. */
  expanded: ReadonlySet<NodeId>;
  /** Manual hide set (`viewState.hidden`). */
  manualHidden?: ReadonlySet<NodeId>;
}): OutlineRow[] {
  const { model, scene, expanded, manualHidden } = args;
  if (model === null) return [];
  // The scene is an array, so id lookup is linear: `.find()` per row would cost rows × nodes.
  const sceneById = new Map(scene?.nodes.map((n) => [n.id, n]) ?? []);
  const out: OutlineRow[] = [];

  const walk = (ids: readonly NodeId[], depth: number): void => {
    for (const id of ids) {
      const rn = model.nodes.get(id);
      if (rn === undefined) continue;
      const container = declaresChildren(model, id);
      const isExpanded = expanded.has(id);
      const sn = sceneById.get(id);
      const row: OutlineRow = {
        id,
        depth,
        label: rn.def.label ?? id,
        container,
        childCount: rn.childIds.length,
        expanded: isExpanded,
        // Not in the scene (no rect = document-collapsed subtree) means **absent**: do not default to
        // "visible".
        hidden: sn === undefined || sn.hidden,
        manuallyHidden: manualHidden?.has(id) === true,
      };
      // Use the icon the scene resolved: the rule (node.icon → variant → autoById) lives in core, and
      // recomputing it here would make two copies.
      if (sn?.icon !== undefined && sn.icon !== "") row.icon = sn.icon;
      out.push(row);
      if (container && isExpanded) walk(rn.childIds, depth + 1);
    }
  };
  walk(model.rootIds, 0);
  return out;
}

/** Where on the row it was dropped: top/bottom bands insert a sibling, the middle goes inside. */
export type DropZone = "before" | "into" | "after";

/**
 * Pointer position relative to row height (0~1) → zone.
 *
 * - Without a container there is no "inside", so the middle folds into the top and bottom halves.
 * - **The bottom band of an expanded container is absorbed into `into`** (`suppressAfter`). That gap
 *   reads on screen as *before the first child*, but committing it as `after` makes it *the next
 *   sibling of the container*, so preview and result diverge. For that result use the `before` of the
 *   next sibling, so no capability is lost.
 */
export function zoneAt(ratio: number, opts: { canAcceptInto: boolean; suppressAfter: boolean }): DropZone {
  if (!opts.canAcceptInto) return ratio < 0.5 ? "before" : "after";
  if (ratio < 0.25) return "before";
  if (ratio > 0.75) return opts.suppressAfter ? "into" : "after";
  return "into";
}

export interface DropTarget {
  parentId: NodeId | null;
  /** Insertion position relative to the list after removal: can go straight into `planReparent`. */
  index: number;
}

/**
 * Row + zone → the actual parent and insertion position.
 *
 * **The index is counted with the dragged node removed from the siblings**: the `node.move` index is
 * relative to the list after removal, so this avoids inserting one slot early when moving down within
 * the same parent (the same reason as the `exclude` of `insertionAt`, where this was learned).
 *
 * `null` = cannot be dropped (cycle, or the target row is not in the model).
 *
 * > Callers must not create `after` on an expanded container: that gap reads as **before the first
 * > child** but commits as "the next sibling of the container", so preview and result diverge. On top
 * > of `zoneAt`, the UI absorbs that zone into `into` (`suppressAfter`). For the same result use the
 * > `before` of the next sibling: no capability is lost.
 */
export function resolveDrop(args: {
  model: ResolvedModel | null;
  /** The node being dragged. */
  dragId: NodeId;
  /** Node of the target row. `null` = empty area below the tree (top-level end). */
  rowId: NodeId | null;
  zone: DropZone;
}): DropTarget | null {
  const { model, dragId, rowId, zone } = args;
  if (model === null) return null;
  const forbidden = subtreeOf(model, dragId);

  // Empty area below the tree = top-level end. The top level cannot be in its own subtree, so there is
  // no cycle check.
  if (rowId === null) {
    return { parentId: null, index: model.rootIds.filter((c) => c !== dragId).length };
  }
  const row = model.nodes.get(rowId);
  if (row === undefined) return null;

  if (zone === "into") {
    // Cannot go into itself or a descendant. `subtreeOf` includes the root, so one check catches both.
    if (forbidden.has(rowId)) return null;
    const siblings = row.childIds.filter((c) => c !== dragId);
    return { parentId: rowId, index: siblings.length };
  }

  // before/after: becomes a **sibling** of the target row. Legal even if the target is a descendant, as
  // long as the parent is outside; a parent inside its own subtree is a cycle.
  const parentId = row.parentId;
  if (parentId !== null && forbidden.has(parentId)) return null;
  const siblings = (parentId === null ? model.rootIds : (model.nodes.get(parentId)?.childIds ?? [])).filter(
    (c) => c !== dragId,
  );
  const at = siblings.indexOf(rowId);
  // The target is the dragged node itself (top or bottom band of its own row): a gesture that changes
  // nothing. Treating it as append at end would be an **unintended reorder**, so answer "cannot drop".
  if (at < 0) return null;
  return { parentId, index: zone === "before" ? at : at + 1 };
}

/** Edge list row: §1.3 "flat list: `from → to · kind`". */
export interface EdgeRow {
  /** Id of the document edge (derived ones included). Used for the React key and selection requests. */
  id: string;
  from: NodeId;
  to: NodeId;
  kind: string;
  label?: string;
  color: string;
  /**
   * Whether this edge survives in the scene **as itself**. If false, merge, lift or hide gives it a
   * different representative or removes it: the row is dimmed and selection goes to the proxy narrowed
   * by `visibleTarget`.
   */
  visible: boolean;
}

/**
 * **All** document edges as rows. Uses `model.edges`: building from the scene would **remove edges in
 * the document from the list** through merging (same from/to/kind become one), collapse lifting and
 * view hide.
 *
 * Selection, however, must be narrowed to the scene id space (`visibleTarget`); otherwise it becomes a
 * ghost selection where only the status bar says "1 edge selected", the inspector is blank and the
 * canvas has no selection ring. So `visible` is provided too.
 */
export function edgeRows(model: ResolvedModel | null, scene: Scene | null): EdgeRow[] {
  if (model === null) return [];
  const live = new Set(scene?.edges.filter((e) => !e.hidden).map((e) => e.id) ?? []);
  return model.edges.map((e: ResolvedEdge) => {
    const row: EdgeRow = {
      id: e.id,
      from: e.from,
      to: e.to,
      kind: e.kind,
      color: e.style.color,
      visible: live.has(e.id),
    };
    if (e.label !== undefined) row.label = e.label;
    return row;
  });
}

/**
 * The set with all ancestors expanded so the selected nodes are visible. When a selection comes in
 * from the canvas and the row does not exist at all, there is nothing to highlight or scroll to.
 */
export function withAncestorsExpanded(
  model: ResolvedModel | null,
  expanded: ReadonlySet<NodeId>,
  nodeId: NodeId,
): ReadonlySet<NodeId> {
  if (model === null) return expanded;
  const missing: NodeId[] = [];
  for (let p = model.nodes.get(nodeId)?.parentId ?? null; p !== null; p = model.nodes.get(p)?.parentId ?? null) {
    if (!expanded.has(p)) missing.push(p);
  }
  if (missing.length === 0) return expanded; // Keep the reference: do not create needless re-renders
  const next = new Set(expanded);
  for (const id of missing) next.add(id);
  return next;
}

/** Initial state with all containers expanded: a tree for navigation is useless if it starts closed. */
export function allContainers(model: ResolvedModel | null): ReadonlySet<NodeId> {
  const out = new Set<NodeId>();
  if (model === null) return out;
  for (const rn of model.nodes.values()) {
    if (declaresChildren(model, rn.id)) out.add(rn.id);
  }
  return out;
}
