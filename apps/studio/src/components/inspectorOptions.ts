/**
 * 인스펙터 드롭다운의 **닫힌 값 집합** 계산 — 순수 함수라 테스트 가능하다.
 *
 * `dispatch` 는 `validate` 를 돌리지 않으므로 잘못된 값이 **진단 하나 없이** 문서·디스크까지 간다.
 * 폭발은 다음 로드에 일어나고 그때는 회복되지 않는다([[NodeInspector]] 헤더). 자유 입력 대신 후보
 * 집합을 좁혀 애초에 만들 수 없게 하는 것이 인스펙터의 검증 전략이다.
 */
import { BUILTIN_VARIANTS, type ArchDoc, type NodeDef } from "@archflow/core";
import { iconKeys } from "@archflow/icons";

/**
 * 선택 가능한 variant 이름. 내장 4종 + 문서 정의(`doc.variants`)의 합집합, 중복 없음.
 *
 * 이 집합 밖의 값을 쓰면 그 파일을 **다음에 열 때** `validate` 가 E204(severity=error)를 내고
 * scene 이 null 이 된다 — 그래서 자유 입력을 주지 않는다.
 * (core 는 이 집합을 export 하지 않는다. `resolve` 와 `validate` 가 각자 내부에서 만든다.)
 */
export function variantOptions(doc: ArchDoc | null | undefined): string[] {
  const seen = new Set<string>(Object.keys(BUILTIN_VARIANTS));
  for (const name of Object.keys(doc?.variants ?? {})) seen.add(name);
  return [...seen];
}

/**
 * 등록된 아이콘 팩 키. 팩은 프로세스 수명 동안 불변이라 한 번만 계산하고 freeze 해 오염을 막는다
 * (렌더 경로에서 매번 `Object.keys` 를 돌 이유가 없다).
 */
export const ICON_KEYS: readonly string[] = Object.freeze(iconKeys());

/**
 * "지정" 으로 전환할 때 실효 아이콘이 없을 경우의 시드.
 *
 * 알파벳 첫 키를 쓰면 하필 벤더 로고(`anthropic`)가 박힌다 — 컨테이너와 "없음" 상태에서 **항상**
 * 걸리는 경로라 오클릭 한 번이 무관한 로고를 문서에 심는다. 중립 도형을 명시적으로 고른다.
 */
export const NEUTRAL_ICON: string = ICON_KEYS.includes("circle") ? "circle" : (ICON_KEYS[0] ?? "");

/**
 * 아이콘 select 의 후보. 팩 키 + 문서가 정의한 별칭(`icons.aliases` 키) 합집합.
 *
 * 별칭을 빼면 variant 후보가 문서 정의를 포함하는 것과 비대칭이고, 픽스처처럼 별칭으로 저작한
 * 문서에서 사용자가 자기가 쓴 이름을 고를 수 없다. 문서에 이미 쓰인 값(오타·미등록 포함)도
 * 넣어 select 가 현재 값을 잃지 않게 한다.
 */
export function iconOptions(doc: ArchDoc | null | undefined, current: string | undefined): string[] {
  const out = new Set<string>(ICON_KEYS);
  for (const alias of Object.keys(doc?.icons?.aliases ?? {})) out.add(alias);
  if (current) out.add(current);
  return [...out];
}

/** variant select 의 후보 — 집합 밖 현재값(문서 오타 등)도 넣어 select 가 값을 잃지 않게 한다. */
export function variantSelectOptions(doc: ArchDoc | null | undefined, current: string | undefined): string[] {
  const out = variantOptions(doc);
  if (current && !out.includes(current)) out.push(current);
  return out;
}

/**
 * "지정" 으로 전환할 때 커밋할 키 — **지금 보이는 아이콘**을 그대로 명시화한다.
 * 문서 값이 있으면 그것, 없으면 실효 키(팩에 있을 때만), 그래도 없으면 중립 도형.
 */
export function explicitIconSeed(docIcon: string | undefined, effective: string | undefined): string {
  if (docIcon) return docIcon;
  if (effective && ICON_KEYS.includes(effective)) return effective;
  return NEUTRAL_ICON;
}

/**
 * 노드의 `icon` 필드가 가질 수 있는 세 가지 의미. 값이 아니라 **의도**를 고른다.
 *
 * `resolve` 는 `n.icon ?? (variant.icon || undefined) ?? (autoById && isLeaf ? n.id : undefined)`
 * 로 아이콘을 확정한다. `??` 는 빈 문자열을 통과시키므로 **빈 문자열만이** variant 아이콘과
 * id 자동추론을 모두 이긴다 — 즉 "없음" 과 "자동" 은 서로 다른 조작이다.
 */
export type IconChoice = "auto" | "none" | "key";

/** 노드의 현재 `icon` 필드 값 → 어떤 의도인가. */
export function iconChoiceOf(icon: string | undefined): IconChoice {
  if (icon === undefined) return "auto";
  if (icon === "") return "none";
  return "key";
}

/** 의도 → `node.set icon` 에 실을 값. `undefined` 는 필드 삭제다. */
export function iconValueFor(choice: IconChoice, key: string): string | undefined {
  if (choice === "auto") return undefined;
  if (choice === "none") return "";
  return key;
}

/**
 * 문서에서 이미 쓰이는 태그 전부 — 태그 인풋의 제안 목록.
 *
 * tags 는 스키마상 제약 없는 문자열이라 진단이 없다(오타가 조용히 새 태그를 만든다). 뷰가
 * `match.tags` 로 노드를 고르므로(R21 §5) 오타 하나면 그 노드가 뷰에서 빠진다 — 자유 입력을
 * 막을 근거는 없지만 이미 쓰인 값을 보여줄 이유는 충분하다.
 *
 * 수집 범위: 모든 노드(자식 재귀) · 엣지 · 뷰의 `match.tags`. 뷰까지 포함하는 이유는 **뷰가
 * 참조하는데 아직 아무 노드도 달지 않은 태그**가 가장 달아야 할 태그이기 때문이다.
 */
export function documentTags(doc: ArchDoc | null | undefined): string[] {
  const out = new Set<string>();
  const eat = (tags: unknown): void => {
    if (Array.isArray(tags)) for (const t of tags) if (typeof t === "string" && t) out.add(t);
    else if (typeof tags === "string" && tags) out.add(tags); // 스칼라 표기 — validate 전 원본일 수 있다
  };
  const walk = (nodes: NodeDef[] | undefined): void => {
    for (const n of nodes ?? []) {
      eat(n.tags);
      walk(n.children);
    }
  };
  walk(doc?.nodes);
  for (const e of doc?.edges ?? []) eat(e.tags);
  for (const v of doc?.views ?? []) eat(v.match?.tags);
  return [...out].sort();
}

/**
 * 태그 입력값 정리 — 앞뒤 공백 제거. 빈 문자열이면 `undefined`(추가하지 않음).
 *
 * 공백만 다른 태그는 같은 태그로 보이지만 다른 태그다(`"a"` ≠ `"a "`) — 뷰 매칭이 정확 일치라
 * 조용히 어긋난다. 소문자 강제는 하지 않는다(스키마가 요구하지 않고, 기존 문서를 뒤집는다).
 */
export function cleanTag(raw: string): string | undefined {
  const t = raw.trim();
  return t === "" ? undefined : t;
}
