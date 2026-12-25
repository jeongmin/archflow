/**
 * Selection expansion: the three commands of the 03-ux §6 selection group: `Select all with the same
 * variant`, `Select all with the same tag` and `Select all connected nodes (1-hop expansion)`.
 *
 * All three pick **only nodes visible on screen**. `pruneSelection` is the single source of truth for
 * selection, so anything invisible drops out on the next render, and then after announcing "12
 * selected" only 8 would remain on screen.
 *
 * A rejection is returned with a message, which the palette uses as the row's disabled reason (the same
 * rule as `alignScope` for alignment: the enabled check and the execution guard are one function).
 */
import type { NodeId, ResolvedModel, Scene } from "@archflow/core";
import { edgeIdsOf, nodeIdsOf, type SelectionTarget } from "../selectionVisibility.js";

export type ExpandResult = { ok: true; targets: SelectionTarget[] } | { ok: false; message: string };

const asNodes = (ids: Iterable<NodeId>): SelectionTarget[] => [...ids].map((id) => ({ kind: "node", id }));

/** Visible node ids, in document (= scene) order. */
function visibleIds(scene: Scene): NodeId[] {
  return scene.nodes.filter((n) => !n.hidden).map((n) => n.id);
}

/**
 * All visible nodes sharing at least one `variant` with the selected nodes.
 *
 * A variant received **implicitly** through `defaults.node.variant` is ignored: only values written in
 * the document count. Counting implicit values would mean that running this on a node with no written
 * variant selects "every node with nothing written", which is not the same kind but a bundle of "not
 * yet classified".
 */
export function sameVariantTargets(model: ResolvedModel | null, scene: Scene | null, selection: readonly SelectionTarget[]): ExpandResult {
  if (model === null || scene === null) return { ok: false, message: "No document yet" };
  const ids = nodeIdsOf(selection);
  if (ids.length === 0) return { ok: false, message: "Select a node first" };
  const wanted = new Set(ids.map((id) => model.nodes.get(id)?.def.variant).filter((v): v is string => v !== undefined));
  if (wanted.size === 0) return { ok: false, message: "The selected nodes have no variant" };
  const out = visibleIds(scene).filter((id) => {
    const v = model.nodes.get(id)?.def.variant;
    return v !== undefined && wanted.has(v);
  });
  return { ok: true, targets: asNodes(out) };
}

/** All visible nodes with any of the selected nodes' tags (§5.5: OR between tags). */
export function sameTagTargets(model: ResolvedModel | null, scene: Scene | null, selection: readonly SelectionTarget[]): ExpandResult {
  if (model === null || scene === null) return { ok: false, message: "No document yet" };
  const ids = nodeIdsOf(selection);
  if (ids.length === 0) return { ok: false, message: "Select a node first" };
  const wanted = new Set(ids.flatMap((id) => model.nodes.get(id)?.def.tags ?? []));
  if (wanted.size === 0) return { ok: false, message: "The selected nodes have no tags" };
  const out = visibleIds(scene).filter((id) => (model.nodes.get(id)?.def.tags ?? []).some((t) => wanted.has(t)));
  return { ok: true, targets: asNodes(out) };
}

/**
 * The selection + nodes linked to it by **on-screen edges** (1-hop). A selected edge adds both ends.
 *
 * It looks at **scene edges**, not document edges. A line into a collapsed container is drawn lifted to
 * that container (§5.2), and the neighbor the user sees is the container. Going by document edges, an
 * invisible child would match and then drop out.
 *
 * Result order: the original selection first, then neighbors in document order. Selection order is the
 * inspector listing order.
 */
export function connectedTargets(scene: Scene | null, selection: readonly SelectionTarget[]): ExpandResult {
  if (scene === null) return { ok: false, message: "No document yet" };
  const seeds = new Set(nodeIdsOf(selection));
  const edgeIds = new Set(edgeIdsOf(selection));
  if (seeds.size === 0 && edgeIds.size === 0) return { ok: false, message: "Select a node or edge first" };
  const reach = new Set<NodeId>();
  for (const e of scene.edges) {
    if (e.hidden) continue;
    if (edgeIds.has(e.id)) {
      reach.add(e.from);
      reach.add(e.to);
    }
    if (seeds.has(e.from)) reach.add(e.to);
    if (seeds.has(e.to)) reach.add(e.from);
  }
  const visible = visibleIds(scene);
  const shown = new Set(visible);
  const first = [...seeds].filter((id) => shown.has(id));
  const rest = visible.filter((id) => reach.has(id) && !seeds.has(id));
  if (rest.length === 0 && edgeIds.size === 0) return { ok: false, message: "No nodes are connected by an edge" };
  return { ok: true, targets: asNodes([...first, ...rest]) };
}
