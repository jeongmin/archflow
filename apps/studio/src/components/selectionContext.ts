/**
 * Selection context stack: 03-ux §3.1 click rules, §3.3 enter/exit, §1.4 breadcrumb (backlog #61).
 *
 * **The context is just one thing, "what am I inside now".** The spec calls it a "stack", but no stack
 * is needed: all three paths that change the context (entering by double click/Enter, clicking outside
 * the context, clicking a breadcrumb segment) **name the target container directly**, and exit is one
 * parent up. The ancestor chain is the stack, so it can be derived from `contextId`. A separate array
 * would need separate handling of states where it disagrees with the document (a deleted middle node,
 * a collapsed ancestor); when derived, that state cannot exist.
 *
 * **The source of truth is the `Scene`** (not the document). Context is a screen concept, and the
 * scene already reflects collapse and view hiding: children of a collapsed container are `hidden` in
 * the scene, so asking for "direct children" drops them automatically. The one exception is
 * `pruneContext`: a **deleted** node is not in the scene at all, so the ancestor chain must be read
 * from the document (`visibleTarget` takes doc too for the same reason).
 *
 * ## The §3.1 click rule is why this file exists
 *
 * Spec: *"click = select the **topmost among the direct children of the current selection context**
 * (the Figma frame rule)"*. Until now this repo selected the hit as is (`applyClick` does not touch
 * the target): the click row of §3.1 **was unimplemented**, and could not be implemented without a
 * context. So #61 is not about adding a gesture but about **changing what a click means**.
 *
 * 02-boxmodel §5-2 recorded the opposite order (*"leaf > header/border of the deepest container >
 * canvas"*) and the conflict had no ruling: **R41** records adopting ux (that paragraph was written
 * assuming "there is no context"). Picking something deep directly is handled by `Alt+click` (R42) and
 * entering (R24).
 */
import { plural } from "@archflow/core";
import type { ArchDoc, NodeId, Scene, SceneNode } from "@archflow/core";
import { ancestorChain, type SelectionTarget } from "../selectionVisibility.js";

/** `null` = root context (top-level nodes are the direct children). */
export type ContextId = NodeId | null;

const visible = (scene: Scene): SceneNode[] => scene.nodes.filter((n) => !n.hidden);

const nodeIn = (scene: Scene, id: NodeId): SceneNode | undefined =>
  scene.nodes.find((n) => n.id === id && !n.hidden);

/**
 * The **direct children** of the context: visible ones only, in **scene order**.
 *
 * The scene is a parent-first topological order and keeps document order within a parent (§7 adapter
 * contract). §3.1's `Tab` requires *"document order"*, so it depends on this order, pinned by the
 * fixture.
 */
export function directChildren(scene: Scene | null, contextId: ContextId): SceneNode[] {
  if (scene === null) return [];
  return visible(scene).filter((n) => n.parentId === (contextId ?? null));
}

/**
 * The ancestor chain of the context: **outside in**, the context itself last. The root is not included
 * (the breadcrumb draws the `Root` segment itself: §1.4's `Root > App server (EC2) > Services`).
 */
export function contextChain(scene: Scene | null, contextId: ContextId): NodeId[] {
  if (scene === null || contextId === null) return [];
  const out: NodeId[] = [];
  let cur: NodeId | null = contextId;
  const guard = new Set<NodeId>(); // Cycle guard: no infinite loop even if the scene is broken
  while (cur !== null && !guard.has(cur)) {
    guard.add(cur);
    const n = nodeIn(scene, cur);
    if (n === undefined) break;
    out.push(n.id);
    cur = n.parentId;
  }
  return out.reverse();
}

/** Is `id` a **descendant** of the context? Root holds everything visible. Self is not one. */
export function isInContext(scene: Scene | null, contextId: ContextId, id: NodeId): boolean {
  if (scene === null) return false;
  if (contextId === null) return nodeIn(scene, id) !== undefined;
  let cur = nodeIn(scene, id)?.parentId ?? null;
  const guard = new Set<NodeId>();
  while (cur !== null && !guard.has(cur)) {
    if (cur === contextId) return true;
    guard.add(cur);
    cur = nodeIn(scene, cur)?.parentId ?? null;
  }
  return false;
}

/**
 * The core of the §3.1 click rule: lifts `id` up to a **direct child of the context**.
 * `null` if `id` is not a descendant of the context (= a click outside, handled by `resolveClick`).
 */
export function hoistToContext(scene: Scene | null, contextId: ContextId, id: NodeId): NodeId | null {
  if (scene === null) return null;
  let cur = nodeIn(scene, id);
  const guard = new Set<NodeId>();
  while (cur !== undefined && !guard.has(cur.id)) {
    if ((cur.parentId ?? null) === (contextId ?? null)) return cur.id;
    guard.add(cur.id);
    cur = cur.parentId === null ? undefined : nodeIn(scene, cur.parentId);
  }
  return null;
}

export interface ClickResolution {
  /** The context after this click: the same as the input if unchanged. */
  contextId: ContextId;
  /** The target that actually gets selected. */
  target: SelectionTarget;
  /** Did the context change (to decide on banner and breadcrumb updates). */
  contextChanged: boolean;
}

/**
 * **Context resolution** for one click. What gets selected and where the context goes are decided in
 * one place.
 *
 * - `deep` (`Alt+click`, R42): **ignores the context** and returns the hit as is. The context does not
 *   change: §3.1 only says *"ignore the context"*, and moving the scope just to pick one deep item
 *   would make the next click pick something unexpected.
 * - Hit is a descendant of the context: lift to the direct child (§3.1).
 * - Otherwise (sibling, ancestor, the context itself): §3.3 *"on click, the context switches
 *   automatically to that element's parent"*: move the context to the hit's parent and select the hit
 *   as is. Seen from the moved context the hit is a direct child, so the rule stays consistent.
 *   **Clicking the context itself takes this branch too**: it is not its own descendant, so clicking
 *   the container you were in goes out one level (same as Figma).
 *
 * An edge click does not touch the context: the edge row of §3.1 says nothing about scope, and an edge
 * joins nodes from different contexts, so "the parent of an edge" is undefined.
 */
export function resolveClick(args: {
  scene: Scene | null;
  contextId: ContextId;
  hit: SelectionTarget;
  deep?: boolean;
}): ClickResolution {
  const { scene, contextId, hit, deep = false } = args;
  const same = { contextId, target: hit, contextChanged: false };
  if (hit.kind === "edge" || scene === null || deep) return same;

  const hoisted = hoistToContext(scene, contextId, hit.id);
  if (hoisted !== null) return { contextId, target: { kind: "node", id: hoisted }, contextChanged: false };

  const node = nodeIn(scene, hit.id);
  if (node === undefined) return same; // Something invisible cannot be clicked in the first place: defense only
  const next = node.parentId ?? null;
  return { contextId: next, target: hit, contextChanged: next !== contextId };
}

export type EnterRefusal = { ok: false; reason: "notfound" | "leaf" | "collapsed" | "empty" | "same"; message: string };
export type EnterOk = { ok: true; contextId: NodeId };

/**
 * §3.3 entering a context (double click / `Enter` on a selected container): R24 assigned a plain
 * double click here.
 *
 * There are four rejection reasons. All are cases where **entering gives an empty scope**, and then the
 * 6% scrim presses down the whole screen while leaving nothing to pick.
 * - `leaf`: §3.1 assigns double click on a leaf to **inline label editing** (backlog #66, not
 *   implemented). If this swallowed it, it would silently block #66 when it arrives, so it has its own
 *   reason and the caller can choose the branch.
 * - `collapsed`: children of a collapsed container are not on screen. It does **not** expand instead:
 *   R24 assigned collapse toggling to `Alt+double click`, chevron and `Mod+.`, and if a plain double
 *   click touched collapse too, that assignment would be pointless. The message points to `Mod+.`.
 */
export function enterContext(scene: Scene | null, id: NodeId, current: ContextId): EnterOk | EnterRefusal {
  const node = scene === null ? undefined : nodeIn(scene, id);
  if (node === undefined) return { ok: false, reason: "notfound", message: "That item is not on screen" };
  if (id === current) return { ok: false, reason: "same", message: "Already inside it" };
  if (!node.isContainer) {
    return { ok: false, reason: "leaf", message: "You cannot go inside a leaf; edit its label with double-click, Enter, or F2 (03-ux §3.1)" };
  }
  if (node.collapsed) {
    return { ok: false, reason: "collapsed", message: `"${node.label}" is collapsed; expand it with Mod+. first` };
  }
  if (directChildren(scene, id).length === 0) {
    return { ok: false, reason: "empty", message: `"${node.label}" has no visible children` };
  }
  return { ok: true, contextId: id };
}

export interface EntryPlan {
  ok: true;
  contextId: NodeId;
  /** What to select on entry: §3.1 "select the child under the cursor inside". Else deselect. */
  select: SelectionTarget | null;
}

/**
 * The **entry plan** for one double click, implementing the whole double click row of §3.1:
 * *"if a container, **enter the context** (3.3), then select the child under the cursor inside"*.
 *
 * **It goes down only one level at a time.** Even with `magazine` under the cursor, from the root you
 * enter `aws-prod`: the entry target is **the direct child of the current context** that contains what
 * the cursor points at. Three reasons:
 * - It is symmetric with `Esc` coming out only one level (§3.3 ④). Otherwise you would enter three
 *   levels at once and need three presses to get out.
 * - The breadcrumb showing a **path** presupposes this gradual descent (§1.4).
 * - Only then does the latter part of the spec sentence mean anything: picking the *"child under the
 *   cursor"* where you entered makes it the next entry target, so repeating the double click goes down
 *   one level. Jumping straight to the bottom would make that phrase always mean the element under the
 *   cursor itself, which is meaningless.
 *
 * A trap confirmed by measurement: RF's `onNodeDoubleClick` gives **the deepest node under the
 * cursor** (the container body absorbs clicks, so where there is no child it gives the container). So
 * entering on the raw hit made double clicking `svcs` at the root jump the breadcrumb straight to
 * `Root › AWS production › App server (EC2) › Services`.
 */
export function planContextEntry(args: {
  scene: Scene | null;
  contextId: ContextId;
  hitId: NodeId;
}): EntryPlan | EnterRefusal {
  const { scene, contextId, hitId } = args;
  // If double clicked outside the context, the click rule first moves the scope (§3.3): count again in
  // that scope.
  const base = isInContext(scene, contextId, hitId)
    ? contextId
    : (resolveClick({ scene, contextId, hit: { kind: "node", id: hitId } }).contextId);
  const step = hoistToContext(scene, base, hitId);
  if (step === null) {
    // The hit itself was the container of that scope (= double clicked the context itself). Enter it.
    const r = enterContext(scene, hitId, contextId);
    return r.ok ? { ok: true, contextId: r.contextId, select: null } : r;
  }
  const r = enterContext(scene, step, contextId);
  if (!r.ok) return r;
  // The child under the cursor in the entered scope: exists only if the hit is a descendant of it.
  const child = hoistToContext(scene, step, hitId);
  return { ok: true, contextId: r.contextId, select: child === null ? null : { kind: "node", id: child } };
}

/** §3.3 ESC ④ / breadcrumb: one level out of the context. At the root it stays `null`. */
export function exitContext(scene: Scene | null, contextId: ContextId): ContextId {
  if (contextId === null || scene === null) return null;
  return nodeIn(scene, contextId)?.parentId ?? null;
}

/**
 * Checks that the context is **still alive** and lowers it to the nearest valid ancestor: the same kind
 * as `pruneHidden`, `pruneSelection` and `pruneActiveView` (#75).
 *
 * The context is session state that passes right through document edits. Deleting the container you are
 * in, or collapsing an ancestor, leaves a dead id; then the breadcrumb draws a missing name and
 * `Mod+A` and the rubber band select **nothing** (0 direct children), with no reason on screen.
 *
 * **The scene alone is not enough.** A deleted node is not in the scene, so its parent cannot be asked;
 * the ancestor chain is read from the document (same reason and tool as `visibleTarget`). It lowers to
 * a visible **container** among the ancestors, else the root: lowering to a leaf would give a context
 * that cannot be entered and break the rule.
 */
export function pruneContext(doc: ArchDoc | null, scene: Scene | null, contextId: ContextId): ContextId {
  if (contextId === null || scene === null) return null;
  const live = nodeIn(scene, contextId);
  if (live !== undefined && live.isContainer && !live.collapsed) return contextId;
  for (const ancestor of ancestorChain(doc?.nodes, contextId)) {
    const n = nodeIn(scene, ancestor);
    if (n !== undefined && n.isContainer && !n.collapsed) return ancestor;
  }
  return null;
}

/**
 * §3.1 `Tab` / `Shift+Tab`: cycles siblings within the current context (document order), wrapping.
 *
 * The anchor is **one direct child in the selection**. If the selection is empty or outside the context,
 * it gives the first (or last) sibling: a starting point is needed so the first `Tab` is not a no-op.
 */
export function cycleSibling(
  scene: Scene | null,
  contextId: ContextId,
  selected: readonly SelectionTarget[],
  dir: 1 | -1,
): NodeId | null {
  const sibs = directChildren(scene, contextId);
  if (sibs.length === 0) return null;
  const ids = sibs.map((n) => n.id);
  const from = selected.filter((t) => t.kind === "node").map((t) => t.id).find((id) => ids.includes(id));
  if (from === undefined) return dir === 1 ? ids[0]! : ids[ids.length - 1]!;
  const at = ids.indexOf(from);
  return ids[(at + dir + ids.length) % ids.length]!;
}

/** §3.1 `Mod+A`: all direct children of the current context. */
export function selectAllInContext(scene: Scene | null, contextId: ContextId): SelectionTarget[] {
  return directChildren(scene, contextId).map((n) => ({ kind: "node", id: n.id }) as SelectionTarget);
}

/**
 * §3.1 rubber band: **filters** the id set RF gives to the **direct children of the current context**
 * (no lifting).
 *
 * Lifting would not work: grazing one container would squash all four of its children into it, turning
 * "4 selected" into "1", the same N→1 collapse trap the `pruneSelection` comment records. Edges are
 * left as is (§3.1 allows mixed edge selection, and edges have no context).
 */
export function filterToContext(
  scene: Scene | null,
  contextId: ContextId,
  targets: readonly SelectionTarget[],
): SelectionTarget[] {
  const ids = new Set(directChildren(scene, contextId).map((n) => n.id));
  return targets.filter((t) => t.kind === "edge" || ids.has(t.id));
}

/**
 * **The one for roving tabindex** (backlog #78): **the single tab stop** the canvas has.
 *
 * #61 turned off RF's `nodesFocusable` (RF changed its own internal selection from `Esc`/`Enter` on a
 * focused node, diverging from our bookkeeping). Before that, **all** 18 fixture nodes were tab stops,
 * so you had to press `Tab` 18 times to pass the canvas, and the selection never changed: only
 * pretending to be accessible.
 *
 * Roving rule: **only one direct child of the current context has `tabIndex=0`**, the other direct
 * children `-1` (focusable programmatically, not in tab order), and nodes outside the scope are not tab
 * targets at all. That one is **the same** as what `cycleSibling` uses as its anchor: the selected
 * direct child, else the first sibling. If the two rules diverge, pressing `Tab` sends focus and
 * selection to different places.
 */
export function rovingTabIndex(
  scene: Scene | null,
  contextId: ContextId,
  selected: readonly SelectionTarget[],
): NodeId | null {
  const sibs = directChildren(scene, contextId);
  if (sibs.length === 0) return null;
  const ids = sibs.map((n) => n.id);
  const chosen = selected.filter((t) => t.kind === "node").map((t) => t.id).find((id) => ids.includes(id));
  return chosen ?? ids[0]!;
}

/** Banner text: confirms enter/exit in words (same style as the other tools' `describe*`). */
export function describeContext(scene: Scene | null, contextId: ContextId): string {
  if (contextId === null) return "Root context: selecting top-level items";
  const label = (scene === null ? undefined : nodeIn(scene, contextId))?.label ?? contextId;
  const n = directChildren(scene, contextId).length;
  return `Inside "${label}": selecting its ${plural(n, "direct child", "direct children")} · Esc to go out`;
}
