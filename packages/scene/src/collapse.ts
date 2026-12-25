/**
 * Computing the collapse sets: R20 priority, R15 reduction, §4.4 hidden descendants.
 */
import type { ResolvedModel, ViewDef, ViewState, NodeId } from "@archflow/core";

/**
 * The set of collapsed containers.
 * Priority (R20): session (`ViewState.sessionCollapsed`) > view (`view.collapse`/`view.expand`) >
 * document default (`def.collapsed`).
 * Leaf nodes are not collapse targets (containers only).
 */
export function computeCollapsed(
  model: ResolvedModel,
  viewDef: ViewDef | null,
  view: ViewState,
): Set<NodeId> {
  const collapsed = new Set<NodeId>();
  for (const node of model.nodes.values()) {
    if (!node.isContainer) continue;
    let state = node.def.collapsed === true; // 1) document default
    if (viewDef) {
      // 2) view override (collapse applies first, then expand can revert it)
      if (viewDef.collapse?.includes(node.id)) state = true;
      if (viewDef.expand?.includes(node.id)) state = false;
    }
    const session = view.sessionCollapsed.get(node.id); // 3) session has top priority
    if (session !== undefined) state = session;
    if (state) collapsed.add(node.id);
  }
  return collapsed;
}

/**
 * **All descendants** of the named roots (plus, optionally, the roots themselves).
 *
 * `model.nodes` is in DFS (parent-first) order [I10], so one pass completes it: when a descendant is
 * reached, its parent's membership is already settled.
 */
function descendantsOf(
  model: ResolvedModel,
  roots: ReadonlySet<NodeId>,
  includeRoots: boolean,
): Set<NodeId> {
  const out = new Set<NodeId>(includeRoots ? roots : []);
  for (const node of model.nodes.values()) {
    if (node.parentId === null) continue;
    if (out.has(node.parentId) || roots.has(node.parentId)) out.add(node.id);
  }
  return out;
}

/**
 * All descendants of collapsed containers = hidden. **The container itself is left out**: collapsing
 * hides the *inside*, and the container stays visible as a leaf card (§5.2).
 */
export function computeCollapseHidden(
  model: ResolvedModel,
  collapsed: ReadonlySet<NodeId>,
): Set<NodeId> {
  return descendantsOf(model, collapsed, false);
}

/**
 * The effective set of manual hiding (§5.6): **the named nodes themselves + all their descendants**.
 *
 * The key is that roots are treated the opposite way from collapse: collapse hides the inside and
 * keeps the shell, but hiding removes the node, so the shell must not remain, and keeping the
 * descendants would leave cards floating without a parent box (child rects are absolute, so they are
 * drawn in place even when the parent is gone).
 */
export function computeManualHidden(
  model: ResolvedModel,
  manual: ReadonlySet<NodeId> | undefined,
): Set<NodeId> {
  if (manual === undefined || manual.size === 0) return new Set();
  return descendantsOf(model, manual, true);
}
