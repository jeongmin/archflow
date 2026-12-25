/**
 * applyOps — 편집의 유일 통로 (R35). 각 op 의 inverse(undo) 를 함께 산출한다.
 * 순수: 입력 doc 을 복제해 변형하고 새 doc + inverse 를 반환(입력 불변).
 *
 * 불변식: applyOps(applyOps(doc,[op]).doc, applyOps(doc,[op]).inverse).doc ≡ doc
 * (구조 op 중 node.wrap 은 형제 연속(contiguous) 선택을 전제 — 아래 주석 참조).
 */
import type { ArchDoc, DocPatchOp, EdgeDef, NodeDef, PatchOutcome, ViewDef } from "./types.js";
import { deriveEdgeId } from "./normalize.js";

class PatchError extends Error {}

/**
 * 삽입 `index` 의 정의역 — **0 이상의 정수 또는 생략**(생략 = 끝에 추가).
 *
 * 03-ux §1.3 은 이 정의역을 **생산자 규율**로 적어 뒀다: *"반환값은 카운팅 산물이라 항상
 * `0…자식수` 정수다 … 음수에서는 갈리므로 그 정의역에 아예 들어가지 않는 것이 계약이다."*
 * 그래서 어느 층도 검증 의무를 지지 않았고, 규율이 깨지면 **조용히** 깨졌다(백로그 #11 실측):
 *
 * - **음수**: core 는 `splice(-1)` 의미로 뒤에서 세고, io 는 `index >= 0` 조건에서 떨어져 끝에
 *   붙인다 → 진단 0건으로 `doc`(캔버스·저장 해시)과 `source`(디스크 바이트)가 어긋난 채 커밋된다.
 *   두 표현을 대조하는 가드는 리포에 없다.
 * - **소수·NaN**: core 는 `splice` 가 잘라 조용히 받고, io 는 삽입점 계산에서 생 `TypeError` 를
 *   던진다(`SourcePatchError` 도 아니다).
 *
 * 규율을 **강제**로 바꾼다 — 스펙이 금지하지 않고, 조용한 분기를 큰 소리로 만드는 쪽이 언제나
 * 낫다. clamp 가 아니라 거부인 이유: (1) `apps/studio/.../reparent.ts` 가 이미 같은 정의역을
 * 거부하는 판례를 갖고 있고(그 주석이 #11 을 인용한다), (2) clamp 를 고르면 음수가 "중간 삽입"
 * 경로로 새로 들어가 앵커(#9·#39)·주석 런(#38·#52) 표면을 건드린다 — 미결 결정을 끌어온다.
 *
 * io 도 같은 술어를 쓴다(`applyOpsToSource`) — 두 해석기가 각자 규칙을 갖는 것이 결함의 원인이었다.
 */
export function isValidInsertIndex(index: unknown): boolean {
  return index === undefined || (typeof index === "number" && Number.isInteger(index) && index >= 0);
}

function assertInsertIndex(op: string, index: unknown): void {
  if (!isValidInsertIndex(index)) {
    throw new PatchError(`${op} needs an index that is an integer of 0 or more: ${String(index)}`);
  }
}

export function applyOps(doc: ArchDoc, ops: DocPatchOp[]): PatchOutcome {
  const next: ArchDoc = structuredClone(doc);
  const inverses: DocPatchOp[] = [];
  for (const op of ops) {
    inverses.unshift(...applyOne(next, op));
  }
  return { doc: next, inverse: inverses };
}

/**
 * `node.wrap` 역연산의 꼬리 — unwrap 이 자식들을 **한 덩어리로** 컨테이너 자리에 풀어 놓은 뒤, 원래
 * 형제 순서로 되돌리는 `node.move` 열(#68).
 *
 * unwrap 만으로는 부족하다. 비연속 형제 `[p,q,r,s]` 에서 p·r 을 감쌌다 풀면 `[p,r,q,s]` 가 되고,
 * ids 를 문서 순서와 다르게 준 경우(`[r,p]`)에도 순서가 뒤집힌다.
 *
 * 감쌌던 노드만 **원래 인덱스의 내림차순**으로 제자리(원래 인덱스)에 옮긴다. 덩어리는 원래 첫 자리
 * (`insertPos`)에 있으므로 아직 안 옮긴 노드는 언제나 지금 옮기는 노드의 목표 자리보다 앞에 있고,
 * 그래서 목표 뒤쪽은 매 단계 원본과 같아진다. 오름차순은 틀린다: `[X,a,b,Y,Z]` 에서 셋을 감쌌다 풀면
 * 덩어리 속 Z 가 Y 의 목표 앞에 남아 `[X,a,Y,b,Z]` 가 된다. 이동 수는 많아야 감싼 노드 수이고, 이미
 * 제자리인 노드는 건너뛴다(연속이고 ids 가 문서 순서면 빈 배열이다).
 */
function restoreOrder(
  before: readonly string[],
  ids: readonly string[],
  insertPos: number,
  parentId: string | null,
): DocPatchOp[] {
  const wrapped = new Set(ids);
  const now = before.filter((id) => !wrapped.has(id));
  now.splice(insertPos, 0, ...ids);
  const moves: DocPatchOp[] = [];
  const targets = ids.map((id) => before.indexOf(id)).sort((a, b) => b - a);
  for (const k of targets) {
    const id = before[k]!;
    const at = now.indexOf(id);
    if (at === k) continue;
    now.splice(at, 1);
    now.splice(k, 0, id);
    moves.push({ op: "node.move", id, parentId, index: k });
  }
  return moves;
}

// ── 노드 트리 탐색 ────────────────────────────────
interface NodeCtx { list: NodeDef[]; index: number; node: NodeDef; parentId: string | null }

function findNode(doc: ArchDoc, id: string): NodeCtx | null {
  const rec = (list: NodeDef[], parentId: string | null): NodeCtx | null => {
    for (let i = 0; i < list.length; i++) {
      const node = list[i]!;
      if (node.id === id) return { list, index: i, node, parentId };
      if (node.children) {
        const hit = rec(node.children, node.id);
        if (hit) return hit;
      }
    }
    return null;
  };
  return rec(doc.nodes, null);
}

function childListOf(doc: ArchDoc, parentId: string | null): NodeDef[] {
  if (parentId === null) return doc.nodes;
  const ctx = findNode(doc, parentId);
  if (!ctx) throw new PatchError(`No such parent node: ${parentId}`);
  if (!ctx.node.children) ctx.node.children = [];
  return ctx.node.children;
}

// ── edge id 파생 맵 (R26) ─────────────────────────
function edgeIds(doc: ArchDoc): string[] {
  const counter = new Map<string, number>();
  return (doc.edges ?? []).map((e) => {
    const key = `${e.from}->${e.to}`;
    const n = counter.get(key) ?? 0;
    counter.set(key, n + 1);
    return e.id ?? deriveEdgeId(e.from, e.to, n);
  });
}

/**
 * 엣지 정의를 제자리에서 반전한다 — 두 번 부르면 원래대로 돌아오는 대합(involution)이어야 한다.
 *
 * `fromSide`/`toSide` 는 **존재 여부까지** 맞바꾼다. 값만 바꾸고 키를 남기면 `fromSide` 만 적힌
 * 엣지가 반전 뒤 `toSide: auto` 를 새로 얻어 문서가 불필요하게 커진다.
 */
export function reverseEdgeDef(e: EdgeDef): void {
  [e.from, e.to] = [e.to, e.from];
  const { fromSide, toSide } = e;
  delete e.fromSide;
  delete e.toSide;
  if (toSide !== undefined) e.fromSide = toSide;
  if (fromSide !== undefined) e.toSide = fromSide;
  if (e.waypoints !== undefined) e.waypoints = [...e.waypoints].reverse();
}

// ── 단일 op 적용 → inverse[] ──────────────────────
function applyOne(doc: ArchDoc, op: DocPatchOp): DocPatchOp[] {
  switch (op.op) {
    case "node.add": {
      assertInsertIndex("node.add", op.index);
      const list = childListOf(doc, op.parentId);
      const at = op.index ?? list.length;
      list.splice(at, 0, structuredClone(op.node));
      return [{ op: "node.remove", id: op.node.id }];
    }
    case "node.remove": {
      const ctx = findNode(doc, op.id);
      if (!ctx) throw new PatchError(`No such node: ${op.id}`);
      const removed = structuredClone(ctx.node);
      ctx.list.splice(ctx.index, 1);
      return [{ op: "node.add", parentId: ctx.parentId, index: ctx.index, node: removed }];
    }
    case "node.move": {
      assertInsertIndex("node.move", op.index);
      const ctx = findNode(doc, op.id);
      if (!ctx) throw new PatchError(`No such node: ${op.id}`);
      const { parentId: oldParent, index: oldIndex } = ctx;
      const [moved] = ctx.list.splice(ctx.index, 1);
      const dest = childListOf(doc, op.parentId);
      const at = op.index ?? dest.length;
      dest.splice(at, 0, moved!);
      return [{ op: "node.move", id: op.id, parentId: oldParent, index: oldIndex }];
    }
    case "node.set": {
      const ctx = findNode(doc, op.id);
      if (!ctx) throw new PatchError(`No such node: ${op.id}`);
      const rec = ctx.node as unknown as Record<string, unknown>;
      const old = rec[op.field];
      if (op.value === undefined) delete rec[op.field];
      else rec[op.field] = structuredClone(op.value);
      return [{ op: "node.set", id: op.id, field: op.field, value: old }];
    }
    case "node.rename": {
      const ctx = findNode(doc, op.id);
      if (!ctx) throw new PatchError(`No such node: ${op.id}`);
      if (findNode(doc, op.newId)) throw new PatchError(`The id already exists: ${op.newId}`);
      ctx.node.id = op.newId;
      rewriteRefs(doc, op.id, op.newId);
      return [{ op: "node.rename", id: op.newId, newId: op.id }];
    }
    case "node.wrap": {
      // 전제: ids 는 같은 부모의 형제. 연속이 아니어도 되고, 컨테이너 안 순서는 **ids 순서**다.
      if (op.ids.length === 0) throw new PatchError("Nothing to wrap");
      // 중복을 받으면 같은 노드가 두 번 복제돼 id 가 겹치는 문서가 된다.
      if (new Set(op.ids).size !== op.ids.length) throw new PatchError("The ids to wrap contain duplicates");
      const ctxs = op.ids.map((id) => {
        const c = findNode(doc, id);
        if (!c) throw new PatchError(`No such node: ${id}`);
        return c;
      });
      const parentId = ctxs[0]!.parentId;
      if (ctxs.some((c) => c.parentId !== parentId)) throw new PatchError("The nodes to wrap must be siblings");
      if (findNode(doc, op.container.id)) throw new PatchError(`The container id already exists: ${op.container.id}`);
      const list = ctxs[0]!.list;
      const before = list.map((n) => n.id);
      const insertPos = Math.min(...ctxs.map((c) => c.index));
      // ids 순서대로 자식 수집 후 원본에서 제거
      const idSet = new Set(op.ids);
      const children = op.ids.map((id) => structuredClone(list.find((n) => n.id === id)!));
      for (let i = list.length - 1; i >= 0; i--) if (idSet.has(list[i]!.id)) list.splice(i, 1);
      const container: NodeDef = { ...structuredClone(op.container), children };
      // insertPos 앞에는 감싸지 않은 형제만 insertPos 개 있으므로 이 자리는 항상 유효하다.
      list.splice(insertPos, 0, container);
      return [{ op: "node.unwrap", id: op.container.id }, ...restoreOrder(before, op.ids, insertPos, parentId)];
    }
    case "node.unwrap": {
      const ctx = findNode(doc, op.id);
      if (!ctx) throw new PatchError(`No such node: ${op.id}`);
      const children = ctx.node.children ?? [];
      const containerSansChildren: NodeDef = { ...structuredClone(ctx.node) };
      delete containerSansChildren.children;
      const childIds = children.map((c) => c.id);
      // 컨테이너를 자식들로 치환(순서 유지)
      ctx.list.splice(ctx.index, 1, ...children.map((c) => structuredClone(c)));
      return [{ op: "node.wrap", ids: childIds, container: containerSansChildren }];
    }
    case "edge.add": {
      assertInsertIndex("edge.add", op.index);
      if (!doc.edges) doc.edges = [];
      const at = op.index ?? doc.edges.length;
      // **삽입된 항목의 실효 위치**로 역연산을 만든다. `at` 을 그대로 쓰면 `splice` 가 클램프하는
      // 정의역(`at > len`, 음수)에서 `ids[at]` 이 `undefined` 가 되고, 역연산이
      // `{op:"edge.remove", id: undefined}` 가 되어 **undo 가 영구히 실패한다**(`엣지 없음:
      // undefined`). studio 는 실패한 undo 엔트리를 스택에 되돌리므로 `Mod+Z` 가 계속 막힌다.
      const added = structuredClone(op.edge);
      doc.edges.splice(at, 0, added);
      const pos = doc.edges.indexOf(added);
      const ids = edgeIds(doc);
      return [{ op: "edge.remove", id: ids[pos]! }];
    }
    case "edge.remove": {
      const ids = edgeIds(doc);
      const idx = ids.indexOf(op.id);
      if (idx < 0) throw new PatchError(`No such edge: ${op.id}`);
      const removed = structuredClone(doc.edges![idx]!);
      doc.edges!.splice(idx, 1);
      return [{ op: "edge.add", edge: removed, index: idx }];
    }
    case "edge.set": {
      const ids = edgeIds(doc);
      const idx = ids.indexOf(op.id);
      if (idx < 0) throw new PatchError(`No such edge: ${op.id}`);
      const edge = doc.edges![idx]! as unknown as Record<string, unknown>;
      const old = edge[op.field];
      if (op.value === undefined) delete edge[op.field];
      else edge[op.field] = structuredClone(op.value);
      return [{ op: "edge.set", id: op.id, field: op.field, value: old }];
    }
    case "edge.reverse": {
      const idx = edgeIds(doc).indexOf(op.id);
      if (idx < 0) throw new PatchError(`No such edge: ${op.id}`);
      reverseEdgeDef(doc.edges![idx]!);
      // 역연산은 **반전 뒤의 id** 에 다시 반전이다. 파생 id 는 `{to}->{from}~n` 으로 바뀌고 서수도
      // 그 쌍 안에서 다시 매겨지므로(#54) 계산해서 얻는다. 명시 id 면 그대로다.
      return [{ op: "edge.reverse", id: edgeIds(doc)[idx]! }];
    }
    case "view.upsert": {
      if (!doc.views) doc.views = [];
      const idx = doc.views.findIndex((v) => v.id === op.view.id);
      if (idx >= 0) {
        const old = structuredClone(doc.views[idx]!);
        doc.views[idx] = structuredClone(op.view);
        return [{ op: "view.upsert", view: old }];
      }
      doc.views.push(structuredClone(op.view));
      return [{ op: "view.remove", id: op.view.id }];
    }
    case "view.remove": {
      const idx = (doc.views ?? []).findIndex((v) => v.id === op.id);
      if (idx < 0) throw new PatchError(`No such view: ${op.id}`);
      const removed = structuredClone(doc.views![idx]!) as ViewDef;
      doc.views!.splice(idx, 1);
      return [{ op: "view.upsert", view: removed }];
    }
  }
}

/** 노드 id 변경 시 엣지·뷰 참조 일괄 rewrite (R35). */
function rewriteRefs(doc: ArchDoc, from: string, to: string): void {
  for (const e of doc.edges ?? []) {
    if (e.from === from) e.from = to;
    if (e.to === from) e.to = to;
  }
  for (const v of doc.views ?? []) {
    if (v.collapse) v.collapse = v.collapse.map((id) => (id === from ? to : id));
    if (v.expand) v.expand = v.expand.map((id) => (id === from ? to : id));
    if (v.match?.nodes) v.match.nodes = v.match.nodes.map((id) => (id === from ? to : id));
  }
}
