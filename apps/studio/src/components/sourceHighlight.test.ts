/**
 * 다중 하이라이트 줄 계산 — 두 함정을 박는다.
 *
 * (1) 정렬 안 하면 CodeMirror 가 던진다, (2) 컨테이너 span 이 자손을 감싸 같은 줄이 두 겹 쌓인다.
 * 둘 다 에디터 안에서는 조용하거나(2겹) 런타임 throw(1)라 유닛으로 막는 것이 유일한 방법이다
 * — 이 리포에는 React 렌더 테스트 인프라가 없다(`environment: "node"`).
 */
import { describe, expect, it } from "vitest";
import { highlightLines, scrollAnchor, type LineIndex } from "./sourceHighlight.js";

/** 줄 길이가 모두 10(개행 포함)인 가짜 문서 — 오프셋 n 은 줄 `floor(n/10)+1`. */
const doc = (lines: number): LineIndex => ({
  length: lines * 10,
  lineAt: (o) => Math.min(lines, Math.floor(Math.max(0, o) / 10) + 1),
});

describe("highlightLines", () => {
  it("여러 span 의 줄을 합치고 **오름차순**으로 준다 — 입력이 역순이어도", () => {
    // 선택 순서는 사용자가 고른 차례라 소스 순서와 무관하다.
    expect(highlightLines([{ start: 40, end: 50 }, { start: 0, end: 10 }], doc(10))).toEqual([1, 5]);
  });

  it("컨테이너가 자손을 감싸도 **줄당 하나**만 — 데코가 두 겹 쌓이지 않는다", () => {
    const container = { start: 0, end: 40 }; // 1~4줄
    const child = { start: 10, end: 30 }; // 2~3줄
    expect(highlightLines([container, child], doc(10))).toEqual([1, 2, 3, 4]);
  });

  it("`end` 는 배타 끝이라 한 글자 물린다 — 다음 형제로 번지지 않는다", () => {
    // 0~19 는 1·2줄이다. 물리지 않으면 3줄까지 칠해진다.
    expect(highlightLines([{ start: 0, end: 20 }], doc(10))).toEqual([1, 2]);
  });

  it("문서 밖 오프셋은 clamp 한다", () => {
    expect(highlightLines([{ start: -5, end: 9999 }], doc(3))).toEqual([1, 2, 3]);
  });

  it("폭 0 span 도 그 줄 하나는 칠한다", () => {
    expect(highlightLines([{ start: 25, end: 25 }], doc(10))).toEqual([3]);
  });

  it("빈 입력은 빈 배열", () => {
    expect(highlightLines([], doc(10))).toEqual([]);
  });
});

describe("scrollAnchor — §2.2 '스크롤은 첫 항목만'", () => {
  it("**소스에서 가장 앞선** span 이다 — 선택 순서가 아니라", () => {
    expect(scrollAnchor([{ start: 90, end: 95 }, { start: 10, end: 15 }])).toEqual({ start: 10, end: 15 });
  });

  it("빈 선택은 null", () => {
    expect(scrollAnchor([])).toBeNull();
  });
});
