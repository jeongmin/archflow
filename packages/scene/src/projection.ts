/**
 * View projection (R18): computes the focus set from the active view's match (01-schema §5 normative
 * pseudocode).
 */
import type { ResolvedModel, ViewDef, Matcher, NodeId, EdgeId } from "@archflow/core";
import { globMatch } from "@archflow/core";

export interface Projection {
  /** Nodes not subject to dim/hide (stay visible): coreNodes + ancestor containers. */
  keptNodes: ReadonlySet<NodeId>;
  /** Directly focused nodes: the highlight targets. */
  coreNodes: ReadonlySet<NodeId>;
  /** Set of focused edge ids. */
  focusEdges: ReadonlySet<EdgeId>;
}

function matcherEmpty(m: Matcher | undefined): boolean {
  if (!m) return true;
  return !(
    (m.kinds?.length ?? 0) ||
    (m.tags?.length ?? 0) ||
    (m.nodes?.length ?? 0) ||
    (m.variants?.length ?? 0)
  );
}

/**
 * Computes the focus set. With no active view or an empty match (everything focused) → null (no
 * projection).
 *
 * ```
 * N_sel = { n | n.id ∈ glob(nodes) ∨ n.tags ∩ tags ≠ ∅ ∨ n.variant ∈ variants }
 * E_f   = { e | e.kind ∈ kinds ∨ e.tags ∩ tags ≠ ∅ }        # mode=any
 * E_f  ∪= { e | e.from ∈ N_sel ∧ e.to ∈ N_sel }
 * N_f   = N_sel ∪ endpoints(E_f)                            # coreNodes
 * N_f  ∪= ancestors(N_f)                                    # keptNodes
 * ```
 */
export function computeProjection(model: ResolvedModel, viewDef: ViewDef | null): Projection | null {
  if (!viewDef || matcherEmpty(viewDef.match)) return null;
  const m = viewDef.match as Matcher;
  const mode = m.mode ?? "any";
  const tags = m.tags ?? [];
  const kinds = m.kinds ?? [];
  const nodeGlobs = m.nodes ?? [];
  const variants = m.variants ?? [];

  const combine = (present: boolean[]): boolean => {
    if (present.length === 0) return false;
    return mode === "all" ? present.every(Boolean) : present.some(Boolean);
  };

  const nodeMatch = (id: NodeId): boolean => {
    const node = model.nodes.get(id);
    if (!node) return false;
    const present: boolean[] = [];
    if (nodeGlobs.length) present.push(nodeGlobs.some((g) => globMatch(g, id)));
    if (tags.length) {
      const ntags = node.def.tags ?? [];
      present.push(ntags.some((t) => tags.includes(t)));
    }
    if (variants.length) present.push(variants.includes(node.def.variant ?? "default"));
    return combine(present);
  };

  const edgeMatch = (kind: string, etags: readonly string[]): boolean => {
    const present: boolean[] = [];
    if (kinds.length) present.push(kinds.includes(kind));
    if (tags.length) present.push(etags.some((t) => tags.includes(t)));
    return combine(present);
  };

  const nSel = new Set<NodeId>();
  for (const node of model.nodes.values()) if (nodeMatch(node.id)) nSel.add(node.id);

  const focusEdges = new Set<EdgeId>();
  for (const e of model.edges) {
    if (edgeMatch(e.kind, e.tags)) focusEdges.add(e.id);
    else if (nSel.has(e.from) && nSel.has(e.to)) focusEdges.add(e.id);
  }

  const coreNodes = new Set<NodeId>(nSel);
  for (const e of model.edges) {
    if (!focusEdges.has(e.id)) continue;
    coreNodes.add(e.from);
    coreNodes.add(e.to);
  }

  const keptNodes = new Set<NodeId>(coreNodes);
  for (const id of coreNodes) {
    let cur = model.nodes.get(id)?.parentId ?? null;
    while (cur !== null) {
      keptNodes.add(cur);
      cur = model.nodes.get(cur)?.parentId ?? null;
    }
  }

  return { keptNodes, coreNodes, focusEdges };
}
