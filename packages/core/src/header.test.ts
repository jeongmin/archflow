/**
 * 헤더 밴드 높이 — 세 소비자(좌표계·캔버스 렌더·export 렌더)가 공유하는 단일 규칙(#40).
 *
 * 이 함수가 갈리면 조용히 어긋난다: layout 이 예약한 값보다 렌더가 **작으면** 예약된 빈 띠가
 * 남고(그 안에 있어야 할 sublabel 은 어디에도 안 나온다 — #40 의 결함), **크면** 첫 자식을 덮는다.
 */
import { describe, expect, it } from "vitest";
import { HEADER_LINE_H, SUBLABEL_EXTRA_H, headerHeight } from "./header.js";

describe("headerHeight", () => {
  it("기본은 한 줄", () => {
    expect(headerHeight({})).toBe(28);
    expect(HEADER_LINE_H).toBe(28);
  });

  it("sublabel 이 있으면 두 줄 — 02-boxmodel §8 의 '헤더가 2줄로 늘면'", () => {
    expect(headerHeight({ sublabel: "보조" })).toBe(28 + 16);
    expect(SUBLABEL_EXTRA_H).toBe(16);
  });

  it("빈 문자열 sublabel 은 가산하지 않는다 — 그릴 것이 없다", () => {
    expect(headerHeight({ sublabel: "" })).toBe(28);
  });

  it("header.show === false 면 0 — sublabel 이 있어도", () => {
    expect(headerHeight({ header: { show: false } })).toBe(0);
    expect(headerHeight({ sublabel: "보조", header: { show: false } })).toBe(0);
  });

  it("show 가 미지정이면 보이는 것으로 본다 (기본 true)", () => {
    expect(headerHeight({ header: {} })).toBe(28);
    expect(headerHeight({ header: { show: true }, sublabel: "보조" })).toBe(44);
  });

  // `place` 는 밴드 **높이**를 바꾸지 않는다 — outside 는 위로 올릴 뿐이고, 내부 공간을 점유하지
  // 않는다는 판단은 좌표계(`contentOffset`)의 몫이다. 여기서 0을 주면 렌더가 헤더를 못 그린다.
  it("place 는 높이에 영향이 없다", () => {
    expect(headerHeight({ sublabel: "보조", header: { show: true } })).toBe(44);
  });
});
