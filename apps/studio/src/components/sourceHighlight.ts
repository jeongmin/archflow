/**
 * 다중 선택 → 소스 하이라이트 줄 목록(03-ux §2.2 "다중선택은 모두 하이라이트").
 *
 * 순수 함수로 뺀 이유가 둘 있고 **둘 다 실측된 함정**이다:
 *
 * 1. **CodeMirror 는 정렬을 강제한다.** `RangeSetBuilder.add` 를 역순으로 부르면 던진다 —
 *    *"Ranges must be added sorted by 'from' position and 'startSide'"*. 선택 순서는 사용자가
 *    고른 차례라 소스 순서와 무관하므로, 그냥 map 하면 클릭 순서에 따라 **에디터가 죽는다**.
 * 2. **span 이 서로 포함한다.** 컨테이너 span 이 자손 span 을 통째로 감싼다(픽스처 노드 span 18개
 *    중 **포함 쌍 30쌍**). 같은 줄에 두 번 add 하는 것은 던지지는 않지만 데코레이션이 조용히 두 겹
 *    쌓인다 — 배경이 진해지고 지울 때 한 겹이 남는다.
 *
 * 그래서 "줄 번호 집합으로 평탄화 → 정렬 → 중복 제거" 를 여기서 한 번에 하고, 에디터는 그 결과를
 * 순서대로 소비만 한다.
 */
import type { SourceSpan } from "@archflow/io";

/** CodeMirror `Text` 가 이미 만족하는 최소 계약 — 테스트에서 손으로 만들 수 있게 좁게 둔다. */
export interface LineIndex {
  /** 문서 길이(문자 수). span clamp 에 쓴다. */
  length: number;
  /** 오프셋 → 그 오프셋이 속한 줄 번호(1-based). */
  lineAt(offset: number): number;
}

/**
 * 하이라이트할 **줄 번호**들 — 오름차순·중복 없음.
 *
 * `span.end` 는 **배타** 끝이고 블록 노드의 끝은 줄바꿈 **뒤**를 가리킨다. 그대로 쓰면 다음 줄이
 * 잡혀 하이라이트가 **다음 형제로 번진다**(실측: `svcs` 를 고르면 형제 `sso` 까지 칠해졌다).
 * 한 글자 물려서 마지막 줄을 구한다.
 */
export function highlightLines(spans: readonly SourceSpan[], doc: LineIndex): number[] {
  const out = new Set<number>();
  for (const span of spans) {
    const from = Math.max(0, Math.min(span.start, doc.length));
    const to = Math.max(from, Math.min(span.end, doc.length));
    const first = doc.lineAt(from);
    const last = doc.lineAt(Math.max(from, to - 1));
    for (let n = first; n <= last; n++) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * 스크롤 대상 — **소스에서 가장 앞선** span(§2.2 "스크롤은 첫 항목만").
 *
 * "첫 항목" 을 선택 순서로 읽으면 나중에 Shift 로 더한 것이 화면 밖에 있을 때 엉뚱한 데로 튄다.
 * 소스 순서가 사용자가 기대하는 "위쪽" 이다.
 */
export function scrollAnchor(spans: readonly SourceSpan[]): SourceSpan | null {
  let best: SourceSpan | null = null;
  for (const s of spans) if (best === null || s.start < best.start) best = s;
  return best;
}
