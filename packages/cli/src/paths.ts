/**
 * 진단 경로 계산기 — Scene 의 노드·엣지 id 를 문서 JSON 포인터 경로로 바꾼다(`lintScene` 의 `LintContext`).
 *
 * 경로는 **원문 배열 기준 인덱스**다(AGENTS.md §0). validate 가 내는 경로와 같은 규약이라 에이전트가
 * 두 종류의 진단을 같은 방법으로 원문에 대응시킬 수 있다.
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

  // resolve 는 doc.edges 를 순서 그대로 map 하므로 model.edges 의 인덱스가 곧 원문 인덱스다.
  const edges = new Map<EdgeId, DocPath>();
  model.edges.forEach((e, i) => edges.set(e.id, ["edges", i]));

  return {
    nodePath: (id) => nodes.get(id) ?? [],
    edgePath: (id) => edges.get(id) ?? [],
  };
}
