/**
 * 엣지 일괄 편집의 순수 정책 — 03-ux §8.2 (백로그 #60).
 *
 * `multiEdits.ts`(노드 쪽)의 자매 파일이다. 그쪽 머리 주석이 이 파일이 고칠 결함을 **미리 적어
 * 뒀다**: *"`EdgeInspector` 는 병합 엣지에 값을 뿌릴 때 대표 하나로 `planCommit` 을 돌리고 그 결과를
 * `sources` 전체에 적용한다 ... 커밋이 아예 안 나간다 (별건 백로그 #60)."*
 *
 * ## 결함을 실측으로 재현했다 — 그리고 **양방향으로** 틀렸다
 *
 * 병합 씬 엣지의 sources 가 `[a->out~0(top), b->out~0(auto)]` 일 때 대표는 문서 순서 첫째인
 * `a->out~0` 이다. 지금 코드가 내는 op 수:
 *
 * | 고른 값 | 지금 | 옳은 값 | 무엇이 틀렸나 |
 * |---|---|---|---|
 * | `top` | **0개** | 1개(`b`) | 대표가 이미 `top` → `planCommit` 이 `null` → **아무 일도 안 일어난다** |
 * | `bottom` | 2개 | 2개 | 우연히 맞다 |
 * | `auto` | 2개 | 1개(`a`) | 이미 `auto` 인 `b` 에도 **불필요한 op** 를 낸다 |
 *
 * 첫 줄이 백로그가 지적한 조용한 실패이고, 셋째 줄은 그 반대쪽(과잉)이다. 둘 다 원인이 하나다 —
 * **판정을 대표 하나로 한다**. 대상마다 따로 판정하면 둘이 함께 사라진다.
 *
 * ## 병합은 픽스처에서 **일어나지 않는다**
 *
 * `compileEdges` 의 병합 키는 `${visFrom} ${visTo} ${kind}` 셋 전부 일치다(실측). 픽스처의 어느
 * 뷰에서도 병합이 0건이다 — `overview`(`collapse: [llm-path, svcs]`)에서 씬 엣지가 14→12 로 줄지만
 * 그 둘은 **자기루프가 되어 버려진 것**이고(`apigw->lambda`·`lambda->bedrock` 이 둘 다 `llm-path` 로
 * 승격) 병합된 것은 없다. 그래서 이 결함의 테스트는 **합성 문서**가 필요하다 — 이 세션이 반복해
 * 만난 "픽스처가 그 조건을 한 번도 통과시키지 않아 골든이 침묵했다" 의 또 한 사례다.
 *
 * ## 대표는 결정론적이다
 *
 * `compileEdges` 가 `group[0]`(문서 순서 첫째)의 id 를 씬 엣지 id 로 쓴다. 그래서 씬 엣지 id 는
 * 언제나 model.edges 에 있고 `sources[0]` 과 같다(실측). 그 성질에 의존해도 안전하다.
 *
 * ## kind 변경은 파생 id 를 바꾸지 않는다
 *
 * R26 파생 id 는 `{from}->{to}~{n}` 이라 `kind`·`tags`·`label` 을 바꿔도 **id 가 불변**이다(실측 3/3).
 * 그래서 일괄 변경 직후에도 선택이 살아 있다. 다만 **병합 그룹은 갈릴 수 있다** — 병합 키에 kind 가
 * 들어가므로 sources 중 일부만 kind 를 바꾸면 그 씬 엣지가 둘로 쪼개진다. 이 파일은 언제나
 * **sources 전체**를 같은 값으로 바꾸므로 그 상황을 만들지 않는다.
 */
import type { DocPatchOp, EdgeField, EdgeId, ResolvedEdge, ResolvedModel, Scene } from "@archflow/core";
import { canonicalJson, plural } from "@archflow/core";
import type { Projection } from "./inspectorEdits.js";
import { DEFAULT_KIND } from "./edgeCreation.js";
import type { CommonValue } from "./multiEdits.js";
import { edgeIdsOf, type SelectionTarget } from "../selectionVisibility.js";

export type EdgeEditRefusalReason = "nomodel" | "noedge" | "same";

export interface EdgeEditRefusal {
  ok: false;
  reason: EdgeEditRefusalReason;
  /** 사용자에게 그대로 보여 줄 문장. */
  message: string;
}

const refuse = (reason: EdgeEditRefusalReason, message: string): EdgeEditRefusal => ({ ok: false, reason, message });

/**
 * 선택에서 **문서 엣지** 집합을 얻는다 — 씬 엣지 하나가 문서 엣지 N개를 병합할 수 있으므로
 * `sources` 를 펼친다.
 *
 * 왜 씬을 거쳐야 하는가: 선택이 담는 것은 **씬 엣지 id** 다(`onEdgeClick` 이 `edge.id` 를 넣는다).
 * 그것을 model.edges 에서 바로 찾으면 병합된 나머지 sources 를 놓친다 — "엣지 2개 선택" 이 실제로는
 * 문서 엣지 5개일 수 있다. 중복은 제거한다(두 씬 엣지가 같은 source 를 담을 수는 없지만, 선택이
 * 씬과 어긋난 순간(재계산 사이)에도 안전하게 둔다).
 */
export function edgeTargets(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
}): ResolvedEdge[] {
  const { model, scene, targets } = args;
  if (model === null) return [];
  const wanted = new Set(edgeIdsOf(targets));
  const ids: EdgeId[] = [];
  const seen = new Set<EdgeId>();
  for (const se of scene?.edges ?? []) {
    if (!wanted.has(se.id)) continue;
    for (const src of se.sources) {
      if (seen.has(src)) continue;
      seen.add(src);
      ids.push(src);
    }
  }
  // 씬에 없는 선택(재계산 사이의 낡은 id)은 조용히 버린다 — `pruneSelection` 이 곧 걸러낸다.
  return ids.map((id) => model.edges.find((e) => e.id === id)).filter((e): e is ResolvedEdge => e !== undefined);
}

/**
 * 선택 전체가 같은 값을 갖는가 — `multiEdits.commonValue` 의 엣지판.
 *
 * 그쪽과 시그니처를 통일하지 않은 이유: `commonValue` 는 `NodeDef[]` 에 묶여 있고(그 파일의 타입),
 * 엣지는 `ResolvedEdge` 다. 제네릭으로 합치면 두 호출자가 모두 타입 인자를 손으로 적어야 해서
 * 읽기가 나빠진다 — 12줄 중복이 그 값보다 싸다.
 */
export function commonEdgeValue<In, Out>(
  edges: readonly ResolvedEdge[],
  read: (e: ResolvedEdge) => In | undefined,
  project: Projection<In, Out>,
): CommonValue<Out> {
  if (edges.length === 0) return { kind: "same", value: undefined };
  const first = project(read(edges[0]!));
  const key = canonicalJson(first);
  for (const e of edges.slice(1)) {
    if (canonicalJson(project(read(e))) !== key) return { kind: "mixed" };
  }
  return { kind: "same", value: first };
}

/**
 * 선택 전체에 같은 값을 커밋하는 op 열 — **이미 그 값인 대상은 뺀다**.
 *
 * 이것이 #60 의 본체다. `EdgeInspector` 는 대표 하나로 판정했고, 여기서는 대상마다 판정한다.
 * 빈 배열이면 호출자가 dispatch 를 건너뛴다(빈 배너는 거짓말이다 — `multiEdits` 와 같은 관례).
 */
export function planEdgeFieldForAll<In, Out>(
  edges: readonly ResolvedEdge[],
  field: EdgeField,
  read: (e: ResolvedEdge) => In | undefined,
  project: Projection<In, Out>,
  next: In | undefined,
): DocPatchOp[] {
  const value = project(next);
  const key = canonicalJson(value);
  const ops: DocPatchOp[] = [];
  for (const e of edges) {
    if (canonicalJson(project(read(e))) === key) continue;
    ops.push({ op: "edge.set", id: e.id, field, value });
  }
  return ops;
}

/**
 * `"default"` = 필드 삭제 — `autoAsAbsent`(부착변)·`inheritAsAbsent`(라우팅)와 같은 부류다.
 *
 * 두 가지를 한다: (a) 이 리포의 **"기본값 = 필드 삭제"** 관례(§10.1 파일 최소화)를 지킨다.
 * (b) `kind` 의 **#15 함정을 우회한다** — `ResolvedEdge.kind` 는 `resolve` 가 이미 채운 실효값이라
 * "문서가 안 적었다" 와 "손으로 `: default` 를 적었다" 를 구분할 수 없다(`routing` 은 원본을 따로
 * 실어 해결했는데 kind 에는 그런 필드가 없다). 양쪽을 같은 도메인으로 접으면 **no-op 판정이 성립**해
 * `기본` 을 다시 골랐을 때 팬텀 히스토리가 생기지 않는다.
 *
 * > [!note] 처음 이 투영을 넣은 이유는 **다른 것**이었고, 그 이유는 이제 없다
 * > 원래는 `edge.set kind="default"` 가 **doc↔source 를 갈랐다** — io 가 EdgeString 을 재직렬화하며
 * > `: default` 를 **지우는데** core 는 `kind: "default"` 를 남겨 `hashValue` 가 불일치했다(진단 0건).
 * > 그 발산은 같은 커밋의 io 수정(`inPlaceEdgeFieldEdit`)이 없앴다 — 제자리 교체는 `: default` 를
 * > 그대로 쓰므로 이제 **문자열로 써도 일치한다**(실측). 그래서 이 투영은 correctness 가 아니라
 * > 관례·no-op 판정을 위한 것이다.
 */
export const defaultKindAsAbsent: Projection<string> = (v) => (v === undefined || v === DEFAULT_KIND ? undefined : v);

/**
 * kind 일괄 변경 계획(§8.2 *"다중 엣지 선택 시 인스펙터에서 kind 일괄 변경 가능"*).
 *
 * **`kind` 는 #15 함정을 갖는다** — `ResolvedEdge.kind` 는 `resolve` 가 이미 채운 실효값이라 "문서가
 * 안 적었다" 와 "손으로 `: default` 를 적었다" 를 구분할 수 없다(`routing` 은 `def.routing` 원본을
 * 따로 실어 해결했는데 kind 에는 그런 필드가 없다). 위 투영이 양쪽을 같은 도메인으로 접어
 * **판정을 성립시킨다** — 그것이 이 함정을 우회하는 값싼 방법이다(모델 확장은 R9 로 가능하지만
 * 이 기능에 필요하지 않다).
 */
export interface EdgeKindPlan {
  ok: true;
  ops: DocPatchOp[];
  kind: string;
  /** 실제로 바뀌는 문서 엣지 수. */
  changedCount: number;
  /** 대상 문서 엣지 수(이미 그 kind 인 것 포함). */
  targetCount: number;
  /** 선택된 씬 엣지 수 — 병합 때문에 `targetCount` 와 다를 수 있다. */
  selectedCount: number;
}

export function planEdgeKind(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  kind: string;
}): EdgeKindPlan | EdgeEditRefusal {
  const { model, scene, targets, kind } = args;
  if (model === null) return refuse("nomodel", "No document yet");
  const edges = edgeTargets({ model, scene, targets });
  if (edges.length === 0) return refuse("noedge", "Select at least one edge");
  // 없는 kind 는 **E203(error)** 이다(실측) — 다음 로드에서 문서를 못 읽는다. UI 가 목록 밖 값을
  // 주지 않지만, 이 함수가 유일한 통로라 여기서도 막는다(`normalizeKind` 를 쓰지 않는 이유: 조용히
  // 다른 값으로 바꾸면 사용자가 고른 것과 다른 결과가 나간다 — 거부가 정직하다).
  if (!model.kinds.has(kind)) {
    return refuse("noedge", `The document has no such kind: ${kind}. Define it in kinds first`);
  }
  const ops = planEdgeFieldForAll(edges, "kind", (e) => e.kind, defaultKindAsAbsent, kind);
  if (ops.length === 0) {
    return refuse("same", edges.length === 1 ? `Already ${kind}` : `All ${edges.length} selected edges are already ${kind}`);
  }
  return {
    ok: true,
    ops,
    kind,
    changedCount: ops.length,
    targetCount: edges.length,
    selectedCount: edgeIdsOf(targets).length,
  };
}

/** 결과 한 문장 — 배너가 쓴다(`describeAlign`·`describeSpacing` 관례). */
export function describeEdgeKind(plan: EdgeKindPlan): string {
  const parts = [`Changed ${plural(plan.changedCount, "edge")} to ${plan.kind}`];
  // 병합 때문에 "고른 개수" 와 "바뀐 개수" 가 다를 수 있다 — 그때만 밝힌다(§4.4 승격/병합).
  if (plan.targetCount !== plan.selectedCount) {
    parts.push(`${plan.selectedCount} selected, standing for ${plan.targetCount} in the document (merged)`);
  } else if (plan.changedCount !== plan.targetCount) {
    parts.push(`skipped ${plan.targetCount - plan.changedCount} that already had that value`);
  }
  return `${parts.join(" · ")} · Mod+Z to undo`;
}

/**
 * 엣지 태그의 두 톤 — `multiEdits.tagBuckets` 의 엣지판(백로그 #85, §8.2 인스펙터 tag).
 *
 * 병합 엣지(sources N개)는 태그가 갈릴 수 있다. 대표 하나의 태그를 보여 주고 그 목록을 통째로
 * 쓰면 **나머지 sources 의 태그가 조용히 덮인다**(#60 과 같은 계열의 결함). 그래서 노드 다중 선택과
 * 같은 규칙을 쓴다: 전원 보유(`all`)는 ✕ 로 전원에서 빼고, 일부 보유(`some`)는 누르면 전원에게 채운다.
 * 병합이 아닌 엣지(1개)에서는 `some` 이 언제나 비어 평범한 칩 입력이 된다.
 */
export function edgeTagBuckets(edges: readonly ResolvedEdge[]): { all: string[]; some: string[] } {
  const count = new Map<string, number>();
  for (const e of edges) for (const t of new Set(e.tags)) count.set(t, (count.get(t) ?? 0) + 1);
  const all: string[] = [];
  const some: string[] = [];
  for (const [tag, n] of count) (n === edges.length ? all : some).push(tag);
  return { all, some };
}

/** 대상 전원에게 태그를 더한다 — 이미 가진 대상은 건너뛴다(팬텀 히스토리 금지). */
export function planAddEdgeTag(edges: readonly ResolvedEdge[], tag: string): DocPatchOp[] {
  const ops: DocPatchOp[] = [];
  for (const e of edges) {
    if (e.tags.includes(tag)) continue;
    ops.push({ op: "edge.set", id: e.id, field: "tags", value: [...e.tags, tag] });
  }
  return ops;
}

/** 대상 전원에서 태그를 뺀다 — 마지막 태그면 빈 배열이 아니라 필드를 지운다("기본값 = 필드 삭제"). */
export function planRemoveEdgeTag(edges: readonly ResolvedEdge[], tag: string): DocPatchOp[] {
  const ops: DocPatchOp[] = [];
  for (const e of edges) {
    if (!e.tags.includes(tag)) continue;
    const kept = e.tags.filter((t) => t !== tag);
    ops.push({ op: "edge.set", id: e.id, field: "tags", value: kept.length === 0 ? undefined : kept });
  }
  return ops;
}

/**
 * 방향 반전 계획(03-ux §8.2, 백로그 #85) — op 열과 **반전 뒤에 선택할 id**.
 *
 * ## op 순서: 문서 뒤쪽부터
 *
 * 파생 id(R26)의 서수는 **앞선 항목들만** 보고 매겨진다. 그래서 같은 쌍의 평행 엣지 둘
 * (`a->b~0`, `a->b~1`)을 앞에서부터 반전하면 첫 op 뒤에 둘째가 `a->b~0` 으로 이름이 바뀌어 둘째 op 이
 * "엣지 없음" 으로 실패한다(#54 의 서수 함정). 뒤에서부터 반전하면 각 op 이 가리키는 항목 앞쪽은
 * 아직 그대로라 원래 id 가 유효하다.
 *
 * ## 선택이 따라갈 id
 *
 * 반전은 파생 id 를 `{to}->{from}~n` 으로 바꾸므로 선택이 끊긴다(`planRename` 이 노드에서 푸는 것과
 * 같은 문제). 씬 엣지 id 는 병합 그룹의 문서 순서 첫째 것이므로(`compileEdges`) 대표의 새 id 를
 * 계산해 돌려준다. 명시 id 는 반전해도 바뀌지 않는다 — `ResolvedEdge` 는 명시/파생을 구분하지 않아
 * "파생 규칙과 같은 모양이면 파생" 으로 본다.
 */
export function planEdgeReverse(
  model: ResolvedModel,
  sources: readonly ResolvedEdge[],
): { ops: DocPatchOp[]; selectId: EdgeId } | null {
  if (sources.length === 0) return null;
  const targets = new Set(sources.map((e) => e.id));
  const all = model.edges;
  const derivedSeen = new Map<string, number>();
  const isDerived = all.map((e) => {
    const key = `${e.from}->${e.to}`;
    const n = derivedSeen.get(key) ?? 0;
    derivedSeen.set(key, n + 1);
    return e.id === `${key}~${n}`;
  });
  const ops: DocPatchOp[] = [];
  for (let i = all.length - 1; i >= 0; i--) {
    if (targets.has(all[i]!.id)) ops.push({ op: "edge.reverse", id: all[i]!.id });
  }
  const after = new Map<string, number>();
  const rep = sources[0]!.id;
  let selectId: EdgeId = rep;
  all.forEach((e, i) => {
    const flip = targets.has(e.id);
    const key = flip ? `${e.to}->${e.from}` : `${e.from}->${e.to}`;
    const n = after.get(key) ?? 0;
    after.set(key, n + 1);
    if (e.id === rep) selectId = isDerived[i] ? `${key}~${n}` : e.id;
  });
  return { ops, selectId };
}
