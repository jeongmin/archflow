/**
 * 인스펙터 커밋 계획 — "값 동일이면 커밋하지 않는다" 규칙의 유일한 구현.
 *
 * 인스펙터는 **기본값을 필드 삭제로 표현한다**(`value: undefined`) — 파일을 최소 상태로 유지하기
 * 위해서다. 그래서 컨트롤이 만드는 값의 도메인(`undefined | 실제값`)과 문서에 이미 쓰인 값의
 * 도메인(`undefined | 실제값 | 기본값을 명시한 값`)이 어긋난다. 비교를 **투영 전에** 하거나
 * **한쪽만 투영해서** 하면 값이 같은데도 커밋이 나가고, 그러면 의미 없는 히스토리 엔트리(undo
 * 1회가 씹힌다)와 소스 재작성이 생긴다. `node.set`/`edge.set` 은 값이 같아도 inverse 를
 * 돌려주므로 스토어가 걸러주지 않는다.
 *
 * 이 파일이 존재하는 이유가 그것이다 — 투영을 컨트롤마다 손으로 쓰면 빠뜨린다(실제로 두 번
 * 빠뜨렸다: 부착변 `자동` 재선택과 `label: ""` 문서의 빈 입력 커밋).
 */
import { canonicalJson, normalizeSize, type SideHint, type Size } from "@archflow/core";

/** 커밋할 값. `null` 은 커밋하지 않음(값 동일). */
export type CommitPlan = { value: unknown } | null;

/**
 * 계획을 op 로 커밋한다 — `null` 이면 아무 일도 하지 않는다.
 *
 * 인스펙터의 **유일한 dispatch 지점**이다. 섹션 컴포넌트는 값을 직접 보내지 않고 `planCommit` 이
 * 만든 계획을 넘긴다 — 그래야 위의 투영 규칙을 우회할 수 없다.
 */
export type FieldCommitter<F extends string> = (field: F, plan: CommitPlan) => void;

/**
 * UI 값 ↔ 문서 값을 같은 도메인으로 맞추는 투영. 양쪽에 **똑같이** 적용된다.
 *
 * `Out` 이 따로 있는 이유는 문서 표기가 UI 값보다 넓은 필드가 있기 때문이다 — `size` 는 문서에
 * `"auto"` · `{w,h}` · `[w,h]` 세 표기로 적힐 수 있는데(스키마 §6.1) UI 는 `{w,h}` 하나만 다룬다.
 */
export type Projection<In, Out = In> = (v: In | undefined) => Out | undefined;

/**
 * `next`(컨트롤이 만든 값)와 `current`(문서에 쓰인 값)를 같은 도메인으로 투영해 비교한다.
 * 같으면 `null`, 다르면 투영된 값을 커밋 계획으로 돌려준다.
 *
 * 비교는 **구조 비교**다(`canonicalJson` — 키 정렬 + undefined 제거). `===` 로는 `{w:120,h:80}`
 * 두 개가 항상 달라 보여서 객체·배열 필드(size·tags·layout·badges)가 매번 커밋된다. core 의
 * `docHash` 와 같은 함수를 쓰므로 "인스펙터가 보는 값 동일" 과 "스토어가 보는 문서 동일"(ELK 캐시
 * 키·dirty 판정)이 어긋나지 않는다.
 */
export function planCommit<In, Out>(
  project: Projection<In, Out>,
  // 도메인은 **투영에서만** 추론하고(`NoInfer`) 두 값은 그것에 맞춰 검사한다. 값 쪽에서 추론하면
  // TS 가 둘을 합쳐 유니온을 만들어(`string | number`) 타입이 다른 값끼리의 비교가 컴파일된다 —
  // 문자열 필드에 숫자를 커밋하는 코드가 통과한다. 값 하나만 막으면 리터럴 인자에서 도메인이
  // 그 리터럴로 좁혀져 반대쪽이 거부된다.
  current: NoInfer<In> | undefined,
  next: NoInfer<In> | undefined,
): CommitPlan {
  const value = project(next);
  return canonicalJson(value) === canonicalJson(project(current)) ? null : { value };
}

/** 빈 문자열 = 필드 삭제 — label·sublabel·endpoint. */
export const blankAsAbsent: Projection<string> = (v) => (v === "" ? undefined : v);

/** `"auto"` = 필드 삭제 — 엣지 부착변(R26 기본값). */
export const autoAsAbsent: Projection<SideHint> = (v) => (v === "auto" ? undefined : v);

/**
 * `"inherit"` = 필드 삭제 — 엣지 `routing`(백로그 #15).
 *
 * 부착변의 `"auto"` 와 **다르다**: `auto` 는 스키마에 있는 실제 값이라 문서에 적어도 유효하고(그래서
 * 투영이 "적지 않는 편이 낫다" 를 표현한다), `routing` 에는 그런 값이 없다 — 부재만이 "kind 에 맡김"
 * 이다. 그래서 세그먼트에만 존재하는 센티널을 쓰고 문서에는 절대 나가지 않는다.
 */
export const inheritAsAbsent = <V,>(v: V | "inherit" | undefined): V | undefined =>
  v === "inherit" || v === undefined ? undefined : v;

/**
 * 빈 배열 = 필드 삭제 — tags·badges.
 *
 * 소비 측이 전부 `?? []` 로 읽으므로(`projection.ts` 의 `node.def.tags ?? []`) 빈 배열과 필드 부재는
 * 같은 뜻이다. 마지막 태그를 지웠을 때 `tags: []` 를 남기지 않는다.
 */
export const emptyAsAbsent = <V,>(v: readonly V[] | undefined): readonly V[] | undefined =>
  v === undefined || v.length === 0 ? undefined : v;

/** `"default"` = 필드 삭제 — variant(내장 기본 variant). */
export const defaultAsAbsent: Projection<string> = (v) => (v === "default" ? undefined : v);

/**
 * `false` = 필드 삭제 — collapsed(기본 펼침).
 *
 * 픽스처가 `collapsed: false` 를 **사람이 손으로** 적어 뒀다 — 체크를 껐을 때 그 줄을 지우면 안
 * 되므로 양쪽을 같은 투영으로 접는다(그러면 no-op 이 된다). 같은 문제를 `size: auto` 에서도 풀었다.
 */
export const falseAsAbsent: Projection<boolean> = (v) => (v === false ? undefined : v);

/**
 * 투영 없음 — 아이콘·라우팅.
 *
 * 아이콘은 빈 문자열이 `없음`(아이콘 억제)이라는 **의미를 갖는** 유일한 필드다([[01-schema]] §6.3):
 * `resolve` 의 `??` 가 빈 문자열을 통과시켜 `icon: ""` 만이 variant 아이콘과 id 자동추론을 이긴다.
 * 여기에 `blankAsAbsent` 를 쓰면 `없음` 이 `자동` 으로 붕괴한다.
 *
 * 도메인을 **호출부에서 명시**해야 한다(`asWritten<RoutingMode>`) — 투영이 도메인을 정하는 것이
 * `planCommit` 의 계약이라, 항등 투영만 예외로 두면 타입이 다른 값끼리의 비교가 통과한다.
 */
export function asWritten<V>(v: V | undefined): V | undefined {
  return v;
}

/**
 * size 표기 정규화 — `"auto"` = 필드 삭제, `[w,h]` = `{w,h}`.
 *
 * `"auto"` 와 필드 부재는 `resolve`·`layout` 에서 완전히 같은 뜻이라(`normalizeSize` 가 둘 다
 * `undefined` 로 만든다) `자동` 을 다시 골라도 문서를 건드리지 않는다 — `size: auto` 라고 적어 둔
 * 문서를 지우지 않는다.
 *
 * 배열 표기(`[w,h]`, 스키마 §defs.size)는 `validate` 의 `normalizeNode` 가 이미 `{w,h}` 로 접어
 * 스토어에 넣으므로 이 경로로는 오지 않는다 — 그래도 `normalizeSize` 를 쓰는 이유는 `layout` 이
 * size 를 읽는 것과 **같은 리더**를 쓰기 위해서다(둘이 갈라지면 UI 가 거짓을 말한다).
 */
export const sizeAsAbsent: Projection<NonNullable<Parameters<typeof normalizeSize>[0]>, Size> = normalizeSize;

/**
 * 객체 필드의 **부분 갱신**. `node.set` 은 최상위 키를 통째 교체하므로 컨트롤 하나가 자기 키만
 * 보내면 형제 키가 사라진다 — 실측: `layout` 에 `{mode:"row"}` 를 쓰면 기존 `gap`·`padding` 이
 * 소실된다. 그래서 기존 객체와 병합해서 넘긴다.
 *
 * `undefined` 값은 **키 삭제**를 뜻한다(`{gap: undefined}` = gap 을 지운다) — 스프레드로는
 * 표현할 수 없어(키가 undefined 로 남는다) 직접 지운다. 병합 결과가 빈 객체면 필드 자체를
 * 삭제한다(`layout: {}` 는 남길 이유가 없다).
 *
 * 값 동일 판정은 호출부가 `planCommit(asWritten<T>, current, mergeInto(current, patch))` 로
 * 얻는다 — 병합 결과가 기존과 구조적으로 같으면 커밋되지 않는다.
 */
export function mergeInto<T extends object>(current: T | undefined, patch: Partial<T>): T | undefined {
  const next: Record<string, unknown> = { ...(current ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  return Object.keys(next).length === 0 ? undefined : (next as T);
}
