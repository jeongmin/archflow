import { describe, it, expect } from "vitest";
import { pointerEventsFor, hitTestContainer } from "./hitModel.js";

describe("pointerEventsFor — spike-rf-hit.md 채택안", () => {
  it("fill => none (내부 채움은 투과)", () => {
    expect(pointerEventsFor("fill")).toBe("none");
  });
  it("border => auto (보더 프레임은 그립)", () => {
    expect(pointerEventsFor("border")).toBe("auto");
  });
  it("header => auto (헤더 스트립은 그립)", () => {
    expect(pointerEventsFor("header")).toBe("auto");
  });
});

describe("hitTestContainer", () => {
  const rect = { x: 0, y: 0, w: 200, h: 120 };

  it("헤더 스트립 내부 포인트 => header", () => {
    expect(hitTestContainer({ rect, point: { x: 100, y: 5 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "header",
    );
  });

  it("보더 링 내부(헤더 아래) 포인트 => border", () => {
    expect(hitTestContainer({ rect, point: { x: 2, y: 80 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "border",
    );
    // 우측 보더
    expect(hitTestContainer({ rect, point: { x: 198, y: 80 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "border",
    );
    // 하단 보더
    expect(hitTestContainer({ rect, point: { x: 100, y: 118 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "border",
    );
  });

  it("내부 빈 영역 포인트 => fill (투과 대상)", () => {
    expect(hitTestContainer({ rect, point: { x: 100, y: 80 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "fill",
    );
  });

  it("사각형 밖 포인트 => outside", () => {
    expect(hitTestContainer({ rect, point: { x: -5, y: 50 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "outside",
    );
    expect(hitTestContainer({ rect, point: { x: 100, y: 200 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "outside",
    );
  });

  it("headerHeight 생략(0) — collapsed 카드처럼 헤더 없는 경우 상단도 border 판정", () => {
    expect(hitTestContainer({ rect, point: { x: 100, y: 2 }, borderWidth: 8 })).toBe("border");
  });
});
