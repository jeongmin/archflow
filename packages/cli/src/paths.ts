/**
 * Diagnostic path calculator: turns Scene node and edge ids into JSON pointer paths in the document
 * (the `LintContext` of `lintScene`).
 *
 * Paths use **indexes into the arrays of the source text** (AGENTS.md §0). This is the same
 * convention as the paths validate produces, so an agent can map both kinds of diagnostics back to
 * the source in the same way.
 */
import type { ArchDoc, EdgeId, NodeDef, NodeId, ResolvedModel } from "@archflow/core";

export type DocPath = (string | number)[];

export interface PathIndex {
  nodePath(id: NodeId): DocPath;
  edgePath(id: EdgeId): DocPath;
}

export function buildPathIndex(doc: ArchDoc, model: ResolvedModel): PathIndex {
  const nodes = new Map<NodeId, DocPath>();
  const walk = (list: readonly NodeDef[], base: DocPath) => {
    list.forEach((n, i) => {
      const p = [...base, i];
      nodes.set(n.id, p);
      if (n.children) walk(n.children, [...p, "children"]);
    });
  };
  walk(doc.nodes, ["nodes"]);

  // resolve maps doc.edges in order, so an index into model.edges is the source index.
  const edges = new Map<EdgeId, DocPath>();
  model.edges.forEach((e, i) => edges.set(e.id, ["edges", i]));

  return {
    nodePath: (id) => nodes.get(id) ?? [],
    edgePath: (id) => edges.get(id) ?? [],
  };
}
