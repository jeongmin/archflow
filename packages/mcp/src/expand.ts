/**
 * `diagram_patch` 의 op 전개 (spec ai-feedback-loop §6 "`diagram_patch` 의 op 전개").
 *
 * AI 가 보낸 `DocPatchOp` 열을 io 에 넘기기 전에 세 가지를 한다.
 *
 * 1. **좌표 쓰기 거부** — `node.set`·`node.add`·`node.wrap` 이 `position`/`size` 를 쓰려 하면 가드
 *    이전에 거부한다(AGENTS.md §1). 가드도 같은 것을 잡지만, op 단계에서 거부하면 어느 op 가 잘못인지
 *    정확히 말할 수 있다.
 * 2. **부모가 바뀌는 op 뒤 position 제거** — `node.move`(그리고 같은 성질의 `node.wrap`·`node.unwrap`)
 *    가 노드의 부모를 바꾸면 그 노드의 `position` 을 지우는 `node.set` 을 뒤에 붙인다. position 은 부모
 *    기준 상대값이라 부모가 바뀌면 다른 자리를 뜻한다(AGENTS.md §3 "계층 변경").
 * 3. **`node.remove` cascade(항상)** — 그 노드와 모든 자손을 참조하는 엣지마다 `edge.remove` 를 앞에,
 *    뷰의 `match.nodes`·`collapse`·`expand` 에서 그 id 들을 뺀 `view.upsert` 를 뒤에 붙인다(#54 결정:
 *    cascade 를 안 하면 결과가 항상 E201/E205 로 거부되므로 플래그를 둘 의미가 없다).
 *
 * 전개는 **op 마다 그 시점의 문서 상태**에 대해 한다. 앞 op 가 노드를 옮기거나 엣지를 지웠으면 뒤 op 의
 * cascade 가 그것을 알아야 하기 때문이다. 그래서 각 op 의 전개 결과를 io 로 임시 적용해 다음 상태를
 * 얻는다. 문자열 조작은 하지 않는다 — 텍스트 적용은 전부 io 몫이다. 정책은 스튜디오의 삭제
 * 플래너(`apps/studio/src/components/deletion.ts`)와 같다(내림차순 엣지 · 정확 일치만 · 글롭 보존).
 */
import { parse } from "yaml";
import type { DocPatchOp, NodeDef, ViewDef } from "@archflow/core";
import { applyOpsToSource } from "@archflow/io";
import { edgeRefs, isObj, type EdgeRef } from "./edges.js";

export type ExpandResult =
  | {
      ok: true;
      /** io 에 넘길 전개된 op 열(cascade·position 제거 포함). */
      ops: DocPatchOp[];
      /** 이 배치의 `node.rename` 합성 결과(옛 id → 최종 id). 좌표 가드가 노드를 맞출 때 쓴다. */
      renames: Map<string, string>;
    }
  | { ok: false; errors: string[] };

const COORD_FIELDS = new Set(["position", "size"]);

export function expandOps(source: string, ops: readonly DocPatchOp[]): ExpandResult {
  const refused = ops.flatMap((op, i) => coordinateWrites(op).map((m) => `op #${i} (${op.op}): ${m}`));
  if (refused.length > 0) return { ok: false, errors: refused };

  const out: DocPatchOp[] = [];
  const renames = new Map<string, string>();
  let state = source;
  for (const [i, op] of ops.entries()) {
    const expanded = expandOne(state, op);
    try {
      state = applyOpsToSource(state, expanded);
    } catch (e) {
      return { ok: false, errors: [`op #${i} (${op.op}): ${(e as Error).message}`] };
    }
    out.push(...expanded);
    if (op.op === "node.rename") recordRename(renames, op.id, op.newId);
  }
  return { ok: true, ops: out, renames };
}

/** 이 op 가 좌표를 쓰는가 — 쓰면 사유 목록. */
function coordinateWrites(op: DocPatchOp): string[] {
  switch (op.op) {
    case "node.set":
      return COORD_FIELDS.has(op.field)
        ? [`${op.field} of "${op.id}" cannot be written; coordinates are placed by people in the UI (AGENTS.md §1)`]
        : [];
    case "node.add":
      return coordsInTree(op.node).map((p) => `${p} cannot be set on a new node; leave coordinates out and auto layout places it`);
    case "node.wrap":
      return coordsInTree(op.container).map((p) => `${p} cannot be set on a new container; leave coordinates out and auto layout places it`);
    default:
      return [];
  }
}

/** 노드 정의(자식 포함)에 있는 좌표 필드의 경로들(`api.position`). */
function coordsInTree(node: NodeDef | undefined): string[] {
  if (node === null || typeof node !== "object") return [];
  const raw = node as unknown as Record<string, unknown>;
  const here = [...COORD_FIELDS].filter((f) => raw[f] !== undefined).map((f) => `${String(raw.id ?? "?")}.${f}`);
  const kids = Array.isArray(raw.children) ? (raw.children as NodeDef[]).flatMap(coordsInTree) : [];
  return [...here, ...kids];
}

function recordRename(renames: Map<string, string>, from: string, to: string): void {
  // a→b 뒤 b→c 는 a→c 로 접는다(가드는 원본 id 로 옛 노드를 찾는다).
  for (const [orig, cur] of renames) {
    if (cur === from) {
      renames.set(orig, to);
      return;
    }
  }
  renames.set(from, to);
}

// ── 문서 상태 읽기 ───────────────────────────────────────────────────

interface TreeNode {
  parentId: string | null;
  childIds: string[];
  hasPosition: boolean;
}

interface DocState {
  tree: Map<string, TreeNode>;
  edges: EdgeRef[];
  views: Record<string, unknown>[];
}

function readState(source: string): DocState {
  const tree = new Map<string, TreeNode>();
  const views: Record<string, unknown>[] = [];
  let data: Record<string, unknown> = {};
  try {
    const d = parse(source) as unknown;
    if (d !== null && typeof d === "object" && !Array.isArray(d)) data = d as Record<string, unknown>;
  } catch {
    return { tree, edges: [], views };
  }

  const walk = (list: unknown, parentId: string | null): void => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      if (!isObj(raw) || typeof raw.id !== "string") continue;
      const id = raw.id;
      if (!tree.has(id)) tree.set(id, { parentId, childIds: [], hasPosition: raw.position != null });
      if (parentId !== null) tree.get(parentId)?.childIds.push(id);
      walk(raw.children, id);
    }
  };
  walk(data.nodes, null);

  if (Array.isArray(data.views)) for (const v of data.views) if (isObj(v) && typeof v.id === "string") views.push(v);
  return { tree, edges: edgeRefs(data.edges), views };
}

function subtree(tree: Map<string, TreeNode>, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    stack.push(...(tree.get(cur)?.childIds ?? []));
  }
  return out;
}

// ── op 하나 전개 ─────────────────────────────────────────────────────

const clearPosition = (id: string): DocPatchOp => ({ op: "node.set", id, field: "position", value: undefined });

function expandOne(source: string, op: DocPatchOp): DocPatchOp[] {
  if (op.op !== "node.remove" && op.op !== "node.move" && op.op !== "node.wrap" && op.op !== "node.unwrap") {
    return [op];
  }
  const state = readState(source);
  switch (op.op) {
    case "node.remove": {
      // 없는 노드는 그대로 넘긴다 — io 가 "노드 없음" 으로 거부하고 그 문장이 AI 에게 간다.
      if (!state.tree.has(op.id)) return [op];
      const doomed = subtree(state.tree, op.id);
      return [...edgeRemovals(state.edges, doomed), op, ...viewRewrites(state.views, doomed)];
    }
    case "node.move": {
      const cur = state.tree.get(op.id);
      const parentChanged = cur !== undefined && cur.parentId !== (op.parentId ?? null);
      return parentChanged && cur.hasPosition ? [op, clearPosition(op.id)] : [op];
    }
    case "node.wrap": {
      // 묶인 노드는 새 컨테이너가 부모가 된다 — node.move 와 같은 이유로 position 을 뗀다.
      const positioned = op.ids.filter((id) => state.tree.get(id)?.hasPosition === true);
      return [op, ...positioned.map(clearPosition)];
    }
    case "node.unwrap": {
      // 자식은 조부모로 승격된다 — 역시 부모가 바뀐다.
      const kids = state.tree.get(op.id)?.childIds ?? [];
      const positioned = kids.filter((id) => state.tree.get(id)?.hasPosition === true);
      return [op, ...positioned.map(clearPosition)];
    }
  }
}

/**
 * 삭제 서브트리를 가리키는 엣지를 **문서 인덱스 내림차순**으로 지운다. 파생 id 의 서수 `~n` 은 op 마다
 * 다시 세므로 오름차순으로 지우면 앞의 것을 지운 순간 뒤의 서수가 당겨져 엉뚱한 엣지가 지워진다.
 */
function edgeRemovals(edges: readonly EdgeRef[], doomed: ReadonlySet<string>): DocPatchOp[] {
  return edges
    .filter((e) => doomed.has(e.from) || doomed.has(e.to))
    .sort((a, b) => b.index - a.index)
    .map((e) => ({ op: "edge.remove", id: e.id }));
}

/**
 * 뷰의 `collapse`·`expand`·`match.nodes` 에서 지워지는 id 를 **정확 일치로만** 뺀다. 글롭(`svc-*`)은
 * id 패턴에 `*` 가 없어 doomed 에 들 수 없으므로 자동으로 살아남는다 — 사람이 적은 선택자를 삭제가
 * 다시 쓰지 않는다. 빈 배열이 되면 필드를 지운다("기본값 = 필드 삭제" 관례).
 */
function viewRewrites(views: readonly Record<string, unknown>[], doomed: ReadonlySet<string>): DocPatchOp[] {
  const ops: DocPatchOp[] = [];
  for (const v of views) {
    const next: Record<string, unknown> = structuredClone(v);
    let changed = false;
    for (const key of ["collapse", "expand"] as const) {
      const cur = v[key];
      if (!Array.isArray(cur)) continue;
      const kept = cur.filter((id) => !(typeof id === "string" && doomed.has(id)));
      if (kept.length === cur.length) continue;
      changed = true;
      if (kept.length === 0) delete next[key];
      else next[key] = kept;
    }
    const match = v.match;
    if (isObj(match) && Array.isArray(match.nodes)) {
      const sels = match.nodes;
      const kept = sels.filter((s) => !(typeof s === "string" && doomed.has(s)));
      if (kept.length !== sels.length) {
        changed = true;
        const m: Record<string, unknown> = { ...(next.match as Record<string, unknown>) };
        if (kept.length === 0) delete m.nodes;
        else m.nodes = kept;
        next.match = m;
      }
    }
    if (changed) ops.push({ op: "view.upsert", view: next as unknown as ViewDef });
  }
  return ops;
}
