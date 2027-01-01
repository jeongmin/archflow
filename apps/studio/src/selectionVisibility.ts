/**
 * The definition the source caret points to → **the selection the canvas can actually show** (03-ux
 * §2.2 source → canvas).
 *
 * The canvas click path can only pick what is visible, so "the selection is on screen" holds for free.
 * The source path does not: you can put the caret on the definition of a descendant of a collapsed
 * container or of a node hidden in the view, and selecting it as is gives a ghost state where only the
 * status bar says "1 node selected" with no ring, inspector or resize handles (measured).
 *
 * So narrow it to **that definition's current stand-in on the canvas**:
 * - Node: itself if visible, otherwise the nearest visible ancestor (collapsing lifts descendants to
 *   the container, so that container now represents the node).
 * - Edge: itself if visible, otherwise the visible edge that merged and holds its original id
 *   (`SceneEdge.sources` from R8 §4.4 lifting and merging).
 * - With no stand-in (hidden entirely in the view), deselect.
 */
import type { ArchDoc, NodeDef, NodeId, Scene } from "@archflow/core";

export interface SelectionTarget {
  kind: "node" | "edge";
  id: string;
}

/** Ancestor chain of `id`, from the nearest parent up to the root. Empty array if not found. */
export function ancestorChain(nodes: readonly NodeDef[] | undefined, id: NodeId): NodeId[] {
  const chain: NodeId[] = [];
  const walk = (list: readonly NodeDef[] | undefined): boolean => {
    for (const n of list ?? []) {
      if (n.id === id) return true;
      if (walk(n.children)) {
        chain.push(n.id);
        return true;
      }
    }
    return false;
  };
  walk(nodes);
  return chain;
}

/**
 * **For lifting at input time only.** Do not `map` it over a set as is: that collapses N→1.
 *
 * Measured (platform fixture `overview` view, `collapse: [live-captions, svcs]`): passing each of the 4
 * children of `svcs` through it gives stand-ins `[svcs, svcs, svcs, svcs]`, **1 unique**. Mapped over
 * a multiple selection, the user picks four and sees "1 selected". Cleaning up a held selection must
 * be a **filter**, not a lift, and that is `pruneSelection` below.
 */
export function visibleTarget(
  doc: ArchDoc | null,
  scene: Scene | null,
  target: SelectionTarget | null,
): SelectionTarget | null {
  if (target === null || scene === null) return null;

  if (target.kind === "edge") {
    if (scene.edges.some((e) => e.id === target.id && !e.hidden)) return target;
    const merged = scene.edges.find((e) => !e.hidden && e.sources.includes(target.id));
    return merged ? { kind: "edge", id: merged.id } : null;
  }

  const shown = (id: string): boolean => scene.nodes.some((n) => n.id === id && !n.hidden);
  if (shown(target.id)) return target;
  for (const ancestor of ancestorChain(doc?.nodes, target.id)) {
    if (shown(ancestor)) return { kind: "node", id: ancestor };
  }
  return null;
}

/**
 * **Cleanup at holding time: a filter (no lifting).** Removes from the selection what is not on screen
 * now.
 *
 * It goes the opposite direction from `visibleTarget`. That one **swaps** the definition the source
 * points to for its on-screen stand-in; this one **drops** what is not on screen from what is already
 * selected. Merged into one, a selection of the four children of a collapsed container squashes into
 * one container (measured, see the comment above).
 *
 * The selection **keeps its order**: the order the user picked in is the listing order in the
 * inspector and status bar, and a separate sort key would make "where did the one I just picked go"
 * unanswerable. The same target passed twice is blocked (if the toggle path calls it wrongly, the count
 * silently inflates).
 *
 * This function is the **single source of truth for every consumer**. Previously App guarded only
 * nodes (edges unguarded) and passed the **unguarded original** to the status bar, so when a selected
 * node was collapsed the status bar said "1 node selected" while the inspector said "nothing selected"
 * (measured). Multiple selection multiplies that mismatch by N.
 */
export function pruneSelection(
  scene: Scene | null,
  targets: readonly SelectionTarget[],
): SelectionTarget[] {
  if (scene === null) return [];
  const nodes = new Set(scene.nodes.filter((n) => !n.hidden).map((n) => n.id));
  const edges = new Set(scene.edges.filter((e) => !e.hidden).map((e) => e.id));
  const seen = new Set<string>();
  const out: SelectionTarget[] = [];
  for (const t of targets) {
    const key = `${t.kind}:${t.id}`;
    if (seen.has(key)) continue;
    if (!(t.kind === "node" ? nodes : edges).has(t.id)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/** Only the node ids in the selection. Order preserved. */
export const nodeIdsOf = (targets: readonly SelectionTarget[]): string[] =>
  targets.filter((t) => t.kind === "node").map((t) => t.id);

/** Only the edge ids in the selection. Order preserved. */
export const edgeIdsOf = (targets: readonly SelectionTarget[]): string[] =>
  targets.filter((t) => t.kind === "edge").map((t) => t.id);

/**
 * How one click changes the selection (03-ux §3.1).
 *
 * `Shift` **toggles**: remove if present, add if absent. The spec says "toggle (add/remove)", not
 * "add", which lets a wrong pick be taken back with the same gesture.
 *
 * **`target: null` = click on empty canvas → clear the selection.** With this branch only at the call
 * site (a React callback), clicking empty canvas read `null.kind` and blanked the app (measured in a
 * real browser). The pure layer has to own it for a test to guard it: this repo has no render test
 * infrastructure.
 */
export function applyClick(
  current: readonly SelectionTarget[],
  target: SelectionTarget | null,
  additive: boolean,
): SelectionTarget[] {
  if (target === null) return [];
  if (!additive) return [target];
  const at = current.findIndex((t) => t.kind === target.kind && t.id === target.id);
  if (at < 0) return [...current, target];
  return [...current.slice(0, at), ...current.slice(at + 1)];
}
