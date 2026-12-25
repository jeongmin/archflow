/**
 * 다중 선택 일괄 편집의 순수 정책 — 03-ux §1.5 다중 행.
 *
 * 스펙이 요구하는 것은 두 가지다: (a) **공통 값 표시** — 값이 서로 다르면 `혼합` 플레이스홀더,
 * (b) 그 값을 고치면 **선택 전체에 적용**.
 *
 * ## `EdgeInspector` 의 선례를 베끼지 않는다
 *
 * 그쪽은 병합 엣지에 값을 뿌릴 때 **대표 하나로** `planCommit` 을 돌리고 그 결과를 `sources`
 * 전체에 적용한다. 값이 갈린 그룹에서는 대표가 이미 그 값이면 `planCommit` 이 `null` 을 내고
 * **커밋이 아예 안 나간다** — 나머지가 안 바뀌었는데 사용자는 무시된 걸 모른다(별건 백로그 #60).
 *
 * 여기서는 **대상마다 따로 판정한다**: 이미 그 값인 노드는 조용히 건너뛰고 나머지만 op 를 낸다.
 * 그래야 "N개 중 3개만 달랐다" 가 정확히 3개의 op 로 나가고, 히스토리도 한 엔트리로 묶인다.
 */
import type { DocPatchOp, NodeDef, NodeField, NodeId } from "@archflow/core";
import { canonicalJson } from "@archflow/core";
import type { Projection } from "./inspectorEdits.js";

/** 선택 전체가 같은 값을 갖는가. 갈리면 `mixed`. */
export type CommonValue<T> = { kind: "same"; value: T | undefined } | { kind: "mixed" };

/**
 * 투영한 값이 전부 같으면 그 값, 하나라도 다르면 `mixed`.
 *
 * 비교는 `planCommit` 과 **같은 구조 비교**여야 한다 — `===` 로 보면 `{w:120,h:80}` 두 개가 늘
 * 달라 보여서 객체 필드(size·tags·layout)가 언제나 `혼합` 으로 뜬다.
 */
export function commonValue<In, Out>(
  defs: readonly NodeDef[],
  read: (def: NodeDef) => In | undefined,
  project: Projection<In, Out>,
): CommonValue<Out> {
  if (defs.length === 0) return { kind: "same", value: undefined };
  const first = project(read(defs[0]!));
  const key = canonicalJson(first);
  for (const d of defs.slice(1)) {
    if (canonicalJson(project(read(d))) !== key) return { kind: "mixed" };
  }
  return { kind: "same", value: first };
}

/**
 * 선택 전체에 같은 값을 커밋하는 op 열 — **이미 그 값인 대상은 뺀다**.
 *
 * 빈 배열이면 호출자가 dispatch 를 건너뛰어야 한다(빈 op 열은 `dispatch` 가 `false` 를 돌려주고
 * 히스토리에 아무것도 안 쌓지만, 배너까지 뜨면 거짓말이 된다).
 */
export function planFieldForAll<In, Out>(
  defs: readonly NodeDef[],
  field: NodeField,
  read: (def: NodeDef) => In | undefined,
  project: Projection<In, Out>,
  next: In | undefined,
): DocPatchOp[] {
  const value = project(next);
  const key = canonicalJson(value);
  const ops: DocPatchOp[] = [];
  for (const d of defs) {
    if (canonicalJson(project(read(d))) === key) continue;
    ops.push({ op: "node.set", id: d.id as NodeId, field, value });
  }
  return ops;
}

/**
 * 태그는 값 하나가 아니라 **집합**이라 `혼합` 이 아니라 두 톤으로 나눈다.
 *
 * - `all`: 선택 전원이 가진 태그 — 여기서 ✕ 를 누르면 전원에서 빠진다.
 * - `some`: 일부만 가진 태그 — 화면에서 흐리게 그리고, 누르면 **전원에게 채운다**(제거가 아니라
 *   추가가 기본이다. 일부만 가진 것을 지우는 것은 되돌리기 어려운 쪽이라 기본 동작으로 두지 않는다).
 */
export function tagBuckets(defs: readonly NodeDef[]): { all: string[]; some: string[] } {
  const count = new Map<string, number>();
  for (const d of defs) for (const t of new Set(d.tags ?? [])) count.set(t, (count.get(t) ?? 0) + 1);
  const all: string[] = [];
  const some: string[] = [];
  for (const [tag, n] of count) (n === defs.length ? all : some).push(tag);
  all.sort();
  some.sort();
  return { all, some };
}

/** 선택 전원에게 태그를 더한다 — 이미 가진 대상은 건너뛴다. */
export function planAddTag(defs: readonly NodeDef[], tag: string): DocPatchOp[] {
  const ops: DocPatchOp[] = [];
  for (const d of defs) {
    const cur = d.tags ?? [];
    if (cur.includes(tag)) continue;
    ops.push({ op: "node.set", id: d.id as NodeId, field: "tags", value: [...cur, tag] });
  }
  return ops;
}

/** 선택 전원에서 태그를 뺀다 — 없던 대상은 건너뛰고, 마지막 태그면 필드를 지운다. */
export function planRemoveTag(defs: readonly NodeDef[], tag: string): DocPatchOp[] {
  const ops: DocPatchOp[] = [];
  for (const d of defs) {
    const cur = d.tags ?? [];
    if (!cur.includes(tag)) continue;
    const kept = cur.filter((t) => t !== tag);
    ops.push({
      op: "node.set",
      id: d.id as NodeId,
      field: "tags",
      // 빈 배열로 남기지 않고 필드를 지운다 — 이 리포의 "기본값 = 필드 삭제" 관례.
      value: kept.length === 0 ? undefined : kept,
    });
  }
  return ops;
}
