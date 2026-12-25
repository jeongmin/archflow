/**
 * 삭제 정책 플래너 — "이것을 지운다" 를 **op 열로** 계산한다(백로그 #54).
 *
 * `planReparent`·`planNodeCreation`·`planEdgeCreation` 과 같은 층이고 같은 이유로 순수하다:
 * 정책을 App 에 두면 회귀 테스트가 정책을 통과하지 않고 손으로 op 를 재구성하면서 정책이 막으려는
 * 동작을 고정한다(#42 의 교훈). 같은 정책을 요구할 소비자가 셋 더 있다 — 다중 선택 삭제 ·
 * 아웃라인 행 컨텍스트 메뉴 · MCP `remove_node`(05-ai-bridge §6.1).
 *
 * ## 연쇄가 필수인 이유는 "캔버스가 멈춘다" 가 아니다
 *
 * 처음 설계는 *"부수 엣지를 안 지우면 E201 로 문서가 error 가 되어 03-ux §2.1 이 캔버스를 마지막
 * 유효 상태에 멈춘다"* 고 적었다. **틀렸다**(실측). `dispatch` 는 문서를 재검증하지 않았고 §2.1 은
 * 소스 패널 파이프라인 규칙이다. 실제로 일어나던 일은 훨씬 조용하고 나빴다:
 *
 * 1. 진단 0건 — 패널·상태바가 깨끗하다.
 * 2. `compile` 이 끊긴 엣지를 조용히 버려 **화면상 잘 지워진 것처럼 보인다**.
 * 3. `save()` 에 유효성 가드가 없어 **무효 문서가 디스크에 쓰이고 dirty 가 풀린다**.
 * 4. 그 뒤 소스 패널 편집이 영구 거부된다(`checkSource` 의 기준선 강등은 **문법** 오류에만 있다).
 * 5. 다음 열기에서 비로소 E201 이 뜨고 그때 `scene: null` 이 된다.
 *
 * 그래서 (a) 이 플래너는 **완전해야 하고**, (b) 그것을 지키는 것은 테스트뿐이며(수용 기준은
 * 스토어 진단이 아니라 **소스를 다시 validate 해서** error 0 을 보는 것이다), (c) 그 조용함 자체를
 * 없애려고 스토어가 dispatch 뒤 재검증을 하게 바꿨다(editorStore 의 `revalidate` 주석 참조).
 *
 * ## 엣지 op 는 문서 인덱스 **내림차순**이어야 한다
 *
 * 엣지 id 는 파생값(`{from}->{to}~{n}`)이고 `n` 은 **그 쌍의 등장 순번**인데 core·io 가 op 마다
 * 다시 센다. 같은 쌍이 여러 개일 때 오름차순으로 지우면 앞의 것을 지운 순간 뒤의 서수가 당겨져
 * **조용히 엉뚱한 엣지가 지워진다**(실측: `[a->b~0, a->b~1]` → 첫째와 **셋째**가 사라진다.
 * 진단 0건). 내림차순이면 아직 안 만진 앞쪽 항목들의 서수가 바뀌지 않는다.
 */
import { plural } from "@archflow/core";
import { subtreeOf } from "./insertionIndex.js";
import type { DocPatchOp, EdgeId, NodeId, ResolvedModel, Scene, ViewDef } from "@archflow/core";

export type DeletionRefusalReason = "missing" | "nomodel";

export interface DeletionPlan {
  ok: true;
  /** **한 배열**로 내보낸다 — 스토어가 배열을 undo 1건으로 처리한다. */
  ops: DocPatchOp[];
  /** 지워지는 노드(대상 + 모든 자손). 엣지 삭제면 빈 배열. */
  removedNodes: readonly NodeId[];
  /** 지워지는 **문서** 엣지 전부(지목분 + 부수분). */
  removedEdges: readonly EdgeId[];
  /**
   * 그중 사용자가 **직접 지목한** 것 — 병합 그룹을 펼친 결과다(화면의 선 하나가 문서 엣지 N개).
   *
   * UI 가 "함께 지워지는 것" 을 셀 때 이만큼을 빼야 한다. 안 빼면 선 하나를 고르고 삭제할 때
   * `삭제 (엣지 1개 함께)` 가 되어 **지운 그 선을 곁다리로** 부른다.
   */
  explicitEdges: readonly EdgeId[];
  /**
   * 그중 **화면에 없던** 것 — 사용자가 사라짐을 눈으로 확인할 수 없는 부분이다.
   * (`scene` 이 없으면 판정하지 않고 빈 배열을 준다 — 모른다고 말하는 것이 없다고 말하는 것보다 낫다.)
   */
  invisibleEdges: readonly EdgeId[];
  /**
   * `view.upsert` 로 다시 쓰는 뷰 — 그 항목의 **내부 주석·인라인 표기가 사라지고 undo 로도
   * 돌아오지 않는다**(#11 이 고정한 한계). UI 가 이 사실을 사용자에게 알려야 한다.
   */
  rewrittenViews: readonly string[];
}

export interface DeletionRefusal {
  ok: false;
  reason: DeletionRefusalReason;
  /** 사용자에게 그대로 보여 줄 문장. */
  message: string;
}

const refuse = (reason: DeletionRefusalReason, message: string): DeletionRefusal => ({ ok: false, reason, message });

/** 씬이 실제로 그리고 있는 **문서** 엣지 id 집합. 승격·병합·hide 로 탈락한 것은 여기 없다. */
function visibleEdgeIds(scene: Scene | null): Set<EdgeId> | null {
  if (scene === null) return null;
  const out = new Set<EdgeId>();
  for (const e of scene.edges) {
    if (e.hidden) continue;
    for (const s of e.sources) out.add(s);
  }
  return out;
}

/**
 * 삭제 서브트리를 가리키는 엣지를 **문서 인덱스 내림차순**으로. 내부 엣지(양끝이 다 삭제 대상)도
 * 포함해야 한다 — 남기면 E201 이 from·to 두 건 난다.
 */
function edgeOpsFor(model: ResolvedModel, doomed: ReadonlySet<NodeId>): { ops: DocPatchOp[]; ids: EdgeId[] } {
  const hits = model.edges
    .map((e, i) => ({ i, id: e.id, hit: doomed.has(e.from) || doomed.has(e.to) }))
    .filter((x) => x.hit)
    .sort((a, b) => b.i - a.i);
  return { ops: hits.map((h) => ({ op: "edge.remove", id: h.id })), ids: hits.map((h) => h.id) };
}

/**
 * 죽은 노드 참조를 뷰에서 걷어낸다.
 *
 * - `collapse`·`expand`·`match.nodes` 의 **정확 일치**만 뺀다.
 * - **글롭은 건드리지 않는다** — `svc*` 는 매치 0건이어도 W310(warning) 이고, 사람이 적어 둔
 *   선택자를 삭제가 재작성하면 안 된다.
 * - `expand` 는 validate 가 검사하지 않지만(진단 없음) `node.rename` 은 세 곳을 다 rewrite 한다 —
 *   rename 은 챙기고 remove 는 안 챙기는 비대칭을 만들지 않는다. 어차피 뷰를 다시 쓰는 중이라 공짜다.
 * - `match.tags`·`kinds`·`variants` 는 노드 id 를 담지 않으므로 무관하다(태그는 validate 가 아예
 *   검사하지 않는다).
 */
function viewOpsFor(model: ResolvedModel, doomed: ReadonlySet<NodeId>): { ops: DocPatchOp[]; ids: string[] } {
  const ops: DocPatchOp[] = [];
  const ids: string[] = [];
  for (const v of model.views) {
    const next = structuredClone(v) as ViewDef & Record<string, unknown>;
    let changed = false;

    for (const key of ["collapse", "expand"] as const) {
      const cur = v[key];
      if (cur === undefined) continue;
      const kept = cur.filter((id) => !doomed.has(id));
      if (kept.length === cur.length) continue;
      changed = true;
      // 빈 배열로 남기지 않고 필드를 지운다 — 이 리포의 "기본값 = 필드 삭제" 관례.
      if (kept.length === 0) delete next[key];
      else next[key] = kept;
    }

    const sels = v.match?.nodes;
    if (sels !== undefined) {
      // 글롭(`svc*`)은 **자동으로 살아남는다** — `doomed` 는 노드 id 집합이고 id 패턴(R3)에 `*` 가
      // 없어서 글롭 문자열은 그 집합에 절대 없다. 처음엔 `sel.includes("*") ||` 를 앞에 뒀는데
      // mutant 스윕이 그것을 **도달 불가**로 드러냈다(빼도 결과가 같다). 의도는 여기 남긴다:
      // 매치 0건 글롭은 W310(warning) 이므로 사람이 적어 둔 선택자를 삭제가 건드리면 안 된다.
      const kept = sels.filter((sel) => !doomed.has(sel));
      if (kept.length !== sels.length) {
        changed = true;
        const match = { ...next.match } as Record<string, unknown>;
        if (kept.length === 0) delete match.nodes;
        else match.nodes = kept;
        next.match = match as ViewDef["match"];
      }
    }

    if (changed) {
      ops.push({ op: "view.upsert", view: next });
      ids.push(v.id);
    }
  }
  return { ops, ids };
}

/**
 * **다중 선택 삭제 — 합집합을 한 번에 계획한다.**
 *
 * 플래너를 대상마다 부르고 op 를 이어 붙이면 안 된다. 실측된 실패가 셋인데 **셋째가 위험하다**:
 *
 * | 입력 | 개별 호출을 이어 붙이면 |
 * |---|---|
 * | `["rds", "crm"]` | 둘 사이 엣지를 **두 번** 지운다 → `E999 엣지 없음: crm->rds~0` (원자 거부) |
 * | `["svcs", "blog"]`(조상+자손) | 자손이 이미 사라졌다 → `E999 노드 없음: blog` (원자 거부) |
 * | `["llm-path", "svcs"]` | **`view.upsert` 는 조용히 통과한다** — 두 플랜이 같은 뷰를 각자 재작성해서 **나중 것이 앞 것이 지운 id 를 되살린다**. `applied: true` 인데 문서에 E205 가 남는다 |
 *
 * 앞의 둘은 시끄럽게 실패하지만 셋째는 **성공한 얼굴로 무효 문서를 만든다** — #54 가 없앤 바로 그
 * 침묵의 부류다. 그래서 뷰 op 는 doomed **합집합에 대해 정확히 한 번** 계산해야 한다.
 *
 * 엣지도 같은 이유로 합집합 1회다(내림차순 서수 규칙은 합집합 안에서만 성립한다 — 두 번 나눠 세면
 * 두 번째 정렬이 첫 번째가 지운 뒤의 서수를 모른다).
 */
export function planDeletion(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  nodeIds: readonly NodeId[];
  edgeIds: readonly EdgeId[];
}): DeletionPlan | DeletionRefusal {
  const { model, scene, nodeIds, edgeIds } = args;
  if (model === null) return refuse("nomodel", "No document yet");
  if (nodeIds.length === 0 && edgeIds.length === 0) return refuse("missing", "Nothing is selected");

  const missing = nodeIds.find((id) => !model.nodes.has(id));
  if (missing !== undefined) return refuse("missing", `No such node: ${missing}`);

  // ① 노드 서브트리 합집합
  const doomed = new Set<NodeId>();
  for (const id of nodeIds) for (const d of subtreeOf(model, id)) doomed.add(d);

  // ② `node.remove` 는 **조상이 doomed 에 없는 최상위만**. 자손까지 내면 두 번째 op 가
  //    "노드 없음" 으로 배치 전체를 떨어뜨린다.
  const roots = nodeIds.filter((id) => {
    for (const other of nodeIds) {
      if (other === id) continue;
      if (subtreeOf(model, other).has(id) && other !== id) return false;
    }
    return true;
  });
  // 중복 지정(같은 id 두 번)도 걷는다.
  const uniqueRoots = [...new Set(roots)];

  // ③ 명시 선택된 엣지 — 병합 그룹을 **먼저 펼친다**(화면의 선 하나가 문서 엣지 N개).
  const explicit = new Set<EdgeId>();
  for (const id of edgeIds) {
    const group = scene?.edges.find((e) => e.id === id || e.sources.includes(id));
    for (const s of group ? group.sources : [id]) explicit.add(s);
  }
  const unknownEdge = [...explicit].find((id) => !model.edges.some((e) => e.id === id));
  if (unknownEdge !== undefined) return refuse("missing", `No such edge: ${unknownEdge}`);

  // ④ 부수 엣지(합집합 1회) ⑤ 명시 엣지 중 ④가 이미 걷은 것은 뺀다
  const cascade = edgeOpsFor(model, doomed);
  const already = new Set(cascade.ids);
  const extra = model.edges
    .map((e, i) => ({ i, id: e.id }))
    .filter((x) => explicit.has(x.id) && !already.has(x.id))
    .sort((a, b) => b.i - a.i);

  // ⑥ 뷰도 합집합 1회 — 이것이 이 함수가 존재하는 주된 이유다.
  const views = viewOpsFor(model, doomed);
  const visible = visibleEdgeIds(scene);
  const removedEdges = [...cascade.ids, ...extra.map((x) => x.id)];

  return {
    ok: true,
    ops: [
      ...cascade.ops,
      ...extra.map((x): DocPatchOp => ({ op: "edge.remove", id: x.id })),
      ...views.ops,
      ...uniqueRoots.map((id): DocPatchOp => ({ op: "node.remove", id })),
    ],
    removedNodes: [...doomed],
    removedEdges,
    // 지목분은 `explicit` 그대로가 아니라 **실제로 지워지는 것과의 교집합**이다 — ④ 부수 엣지가
    // 이미 걷은 id 는 `extra` 에서 빠지지만 지목된 사실은 변하지 않는다.
    explicitEdges: removedEdges.filter((id) => explicit.has(id)),
    invisibleEdges: visible === null ? [] : removedEdges.filter((id) => !visible.has(id)),
    rewrittenViews: views.ids,
  };
}

/** 노드(+자손) 삭제 — 부수 엣지와 뷰 참조를 같은 op 열에서 정리한다. */
export function planNodeDeletion(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  nodeId: NodeId;
}): DeletionPlan | DeletionRefusal {
  return planDeletion({ ...args, nodeIds: [args.nodeId], edgeIds: [] });
}

/**
 * 엣지 삭제.
 *
 * **화면의 선 하나가 문서 엣지 N개일 수 있다** — 엔드포인트가 접힌 컨테이너로 승격되면 여러 엣지가
 * 하나로 병합되고(`SceneEdge.sources`·`mergedCount`) 선택 id 는 그 대표다. 대표만 지우면 선이
 * 안 사라지고 `×N` 뱃지만 줄어든다. `EdgeInspector` 가 이미 편집을 `sources` 전체에 전파하는
 * 선례를 갖고 있으므로(한 히스토리 엔트리) 삭제도 같게 한다.
 *
 * 씬에 없는 id(아웃라인의 문서 엣지 행 등)는 그것 하나만 지운다.
 */
export function planEdgeDeletion(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  edgeId: EdgeId;
}): DeletionPlan | DeletionRefusal {
  return planDeletion({ ...args, nodeIds: [], edgeIds: [args.edgeId] });
}

/** 삭제 결과를 한 문장으로 — 배너가 쓴다. 문장 조립을 UI 층에 두는 관례를 따른다. */
export function describeDeletion(plan: DeletionPlan): string {
  const parts: string[] = [];
  if (plan.removedNodes.length > 0) parts.push(`${plural(plan.removedNodes.length, "node")}`);
  if (plan.removedEdges.length > 0) {
    const invisible = plan.invisibleEdges.length;
    parts.push(`${plural(plan.removedEdges.length, "edge")}${invisible > 0 ? ` (${invisible} not on screen)` : ""}`);
  }
  const head = parts.length === 0 ? "Deleted" : `Deleted ${parts.join(" · ")}`;
  if (plan.rewrittenViews.length === 0) return `${head} · Mod+Z to undo`;
  return (
    `${head} · rewrote ${plural(plan.rewrittenViews.length, "view")} (${plan.rewrittenViews.join(", ")}); ` +
    "undo does not restore comments and formatting in those views"
  );
}
